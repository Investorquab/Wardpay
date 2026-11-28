import { DatabaseSync } from 'node:sqlite';
import {
  type Route,
  serializeSignedTerms,
  type Terms,
  type TermsDomain,
  termsTypedData,
  type VendorRecord,
} from '@wardpay/core';
import { MockHspClient, PaymentMismatchError } from '@wardpay/hsp';
import { getAddress, isAddressEqual } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WardpayConfig } from '../src/server/config';
import { MIGRATIONS, migrate, openDb } from '../src/server/db';
import { type ChainAccess, UserError, Wardpay } from '../src/server/services';

const USDC = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
const owner = privateKeyToAccount(generatePrivateKey());
const agent = privateKeyToAccount(generatePrivateKey());
const payer = privateKeyToAccount(generatePrivateKey());
const PAYOUT = privateKeyToAccount(generatePrivateKey()).address;
const ATTACKER = privateKeyToAccount(generatePrivateKey()).address;
const DOMAIN: TermsDomain = {
  chainId: 133,
  verifyingContract: getAddress('0x00000000000000000000000000000000000000aa'),
};

const cfg: WardpayConfig = {
  registryChainId: 133,
  registryAddress: DOMAIN.verifyingContract,
  rpcUrl: '',
  explorerUrl: '',
  payChainId: 133,
  payToken: USDC,
  payTokenMeta: { decimals: 6, name: 'USD Coin', version: '2' },
  payRpcUrl: '',
  payExplorerUrl: '',
  hspMode: 'mock',
  hspUrl: '',
  merchantName: 'Wardpay',
  payerId: 'acme-studio',
  payerName: 'Acme Studio',
  payerOpen: true,
  payerWallets: [],
  maxFeeCents: 50n,
  dataDir: '',
  demoAttackerKey: null,
  publicUrl: 'https://wardpay.test',
};

class FakeChain implements ChainAccess {
  vendor: VendorRecord | null = {
    owner: owner.address,
    name: 'Studio Hosting',
    agent: agent.address,
    routes: [{ chainId: 133, token: USDC, payTo: PAYOUT }],
    pending: null,
    routesChangedAt: 0,
  };
  payableOverride: boolean | null = null;
  async readVendor() {
    return this.vendor;
  }
  async isPayable(_o: unknown, route: Route) {
    if (this.payableOverride !== null) return this.payableOverride;
    return Boolean(
      this.vendor?.routes.some((r) => isAddressEqual(r.payTo, route.payTo) && r.chainId === route.chainId),
    );
  }
  async verifyTransfer() {
    return true;
  }
}

let nowMs = Date.now();
let chain: FakeChain;
let hsp: MockHspClient;
let wp: Wardpay;

function terms(over: Partial<Terms> = {}): Terms {
  const s = Math.floor(nowMs / 1000);
  return {
    vendor: owner.address,
    invoiceId: `INV-${Math.random().toString(36).slice(2, 8)}`,
    payer: 'acme-studio',
    amountCents: 10n,
    chainId: 133,
    token: USDC,
    payTo: PAYOUT,
    issuedAt: s - 10,
    expiresAt: s + 86_400,
    memo: 'November hosting',
    ...over,
  };
}
async function body(t: Terms, by = agent) {
  return JSON.parse(
    JSON.stringify(
      serializeSignedTerms({ terms: t, signature: await by.signTypedData(termsTypedData(DOMAIN, t)) }),
    ),
  );
}

async function signStart(start: { signable: unknown }) {
  const s = start.signable as { domain: unknown; types: unknown; message: Record<string, string> };
  return payer.signTypedData({
    domain: s.domain,
    types: s.types,
    primaryType: 'TransferWithAuthorization',
    message: {
      ...s.message,
      value: BigInt(s.message.value ?? 0),
      validAfter: BigInt(s.message.validAfter ?? 0),
      validBefore: BigInt(s.message.validBefore ?? 0),
    },
  } as unknown as Parameters<typeof payer.signTypedData>[0]);
}

async function payInFull(invoiceId: string, actor: `0x${string}` | null = null) {
  const start = await wp.startPayment(invoiceId, payer.address, actor);
  const s = start.signable as { domain: unknown; types: unknown; message: Record<string, string> };
  const typed = {
    domain: s.domain,
    types: s.types,
    primaryType: 'TransferWithAuthorization',
    message: {
      ...s.message,
      value: BigInt(s.message.value ?? 0),
      validAfter: BigInt(s.message.validAfter ?? 0),
      validBefore: BigInt(s.message.validBefore ?? 0),
    },
  } as unknown as Parameters<typeof payer.signTypedData>[0];
  const signature = await payer.signTypedData(typed);
  return { start, finished: await wp.finishPayment(start.paymentId, signature, actor), signature };
}

beforeEach(() => {
  nowMs = Date.now();
  chain = new FakeChain();
  hsp = new MockHspClient({
    now: () => nowMs,
    timeline: { processing: 10, included: 20, safe: 30, finalized: 1000 },
  });
  const db = new DatabaseSync(':memory:');
  migrate(db);
  wp = new Wardpay({ db, cfg, chain, hsp, domain: DOMAIN, now: () => nowMs });
  wp.payers.approveVendor('acme-studio', owner.address, 'Studio Hosting', 500_00n);
});

describe('intake', () => {
  it('files a genuine invoice as ready, with the registry route', async () => {
    const inv = await wp.intake(await body(terms()));
    expect(inv.ok).toBe(true);
    expect(inv.status).toBe('ready');
    expect(inv.vendorName).toBe('Studio Hosting');
    expect(inv.route?.payTo).toBe(PAYOUT);
  });

  it('files a swapped-address invoice as refused (R1) and keeps it as evidence', async () => {
    const inv = await wp.intake(await body(terms({ payTo: ATTACKER })));
    expect(inv.status).toBe('refused');
    expect(inv.refusal?.rule).toBe('R1');
    expect(wp.invoices('acme-studio')).toHaveLength(1);
  });

  it('refuses the second copy of an invoice (R5) but not the first', async () => {
    const t = terms();
    const first = await wp.intake(await body(t));
    const second = await wp.intake(await body(t));
    expect(first.status).toBe('ready');
    expect(second.status).toBe('refused');
    expect(second.refusal?.rule).toBe('R5');
  });

  it('rejects malformed input with a 400 and stores nothing', async () => {
    await expect(wp.intake({ terms: {}, signature: '0x00' })).rejects.toBeInstanceOf(UserError);
    expect(wp.invoices('acme-studio')).toHaveLength(0);
  });
});

describe('paying', () => {
  it('pays end to end through HSP and marks the invoice paid', async () => {
    const inv = await wp.intake(await body(terms()));
    const { start } = await payInFull(inv.id);
    expect(start.payTo).toBe(PAYOUT);
    expect(start.hspMode).toBe('mock');
    nowMs += 50;
    const p = await wp.refreshPayment(start.paymentId);
    expect(p.status).toBe('payment-safe');
    expect(p.attributionVerified).toBe(true);
    expect(wp.invoice(inv.id).status).toBe('paid');
    const stats = wp.stats();
    expect(stats.paid).toBe(1);
    expect(stats.simulatedPayments).toBe(1);
    expect(stats.livePayments).toBe(0);
    expect(wp.ledgerCsv('acme-studio')).toContain(inv.invoiceId);
  });

  it('cannot pay a refused invoice', async () => {
    const inv = await wp.intake(await body(terms({ payTo: ATTACKER })));
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/refused/);
  });

  it('re-checks the registry at payment time: a route changed since intake is refused', async () => {
    const inv = await wp.intake(await body(terms()));
    chain.vendor = {
      ...(chain.vendor as VendorRecord),
      routes: [{ chainId: 133, token: USDC, payTo: ATTACKER }],
    };
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/fresh check/);
    expect(wp.invoice(inv.id).status).toBe('refused');
  });

  it('refuses when the registry’s isPayable disagrees', async () => {
    const inv = await wp.intake(await body(terms()));
    chain.payableOverride = false;
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/does not confirm/);
  });

  it('refuses before signing when the gateway swaps the payee (R9), and the invoice stays payable', async () => {
    const inv = await wp.intake(await body(terms()));
    hsp.tamper = { payTo: ATTACKER };
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toBeInstanceOf(PaymentMismatchError);
    hsp.tamper = null;
    expect(wp.invoice(inv.id).status).toBe('ready');
    await expect(payInFull(inv.id)).resolves.toBeTruthy();
  });

  it('a payment cannot be submitted twice', async () => {
    const inv = await wp.intake(await body(terms()));
    const { start, signature } = await payInFull(inv.id);
    await expect(wp.finishPayment(start.paymentId, signature)).rejects.toThrow(/already/);
  });

  it('an invoice in payment cannot be started again', async () => {
    const inv = await wp.intake(await body(terms()));
    await payInFull(inv.id);
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/already/);
  });

  it('expired terms are refused at payment time even if they were fine at intake', async () => {
    const inv = await wp.intake(await body(terms({ expiresAt: Math.floor(nowMs / 1000) + 60 })));
    nowMs += 120_000;
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/expired/);
  });
});

describe('database', () => {
  it('migrations are idempotent', () => {
    const db = openDb(':memory:');
    expect(migrate(db)).toBe(2);
    expect(migrate(db)).toBe(2);
  });
});

async function signIn(account = payer) {
  const message = wp.payers.challenge(account.address);
  const signature = await account.signMessage({ message });
  return wp.payers.signIn(message, signature);
}

describe('sign-in with a wallet', () => {
  it('issues a session for a valid signature and only stores its hash', async () => {
    const s = await signIn();
    expect(s.wallet).toBe(payer.address);
    expect(wp.payers.sessionWallet(s.token)).toBe(payer.address);
    expect(wp.payers.sessionWallet(`${s.token}x`)).toBeNull();
  });

  it('refuses a reused nonce', async () => {
    const message = wp.payers.challenge(payer.address);
    const signature = await payer.signMessage({ message });
    await wp.payers.signIn(message, signature);
    await expect(wp.payers.signIn(message, signature)).rejects.toThrow(/Sign-in failed/);
  });

  it('refuses a signature from a different wallet', async () => {
    const message = wp.payers.challenge(payer.address);
    const signature = await agent.signMessage({ message });
    await expect(wp.payers.signIn(message, signature)).rejects.toThrow(/Sign-in failed/);
  });

  it('refuses a message made for another site', async () => {
    const message = wp.payers.challenge(payer.address).replace('wardpay.test', 'evil.test');
    const signature = await payer.signMessage({ message });
    await expect(wp.payers.signIn(message, signature)).rejects.toThrow(/Sign-in failed/);
  });

  it('refuses an expired challenge and expires sessions', async () => {
    const message = wp.payers.challenge(payer.address);
    const signature = await payer.signMessage({ message });
    nowMs += 11 * 60_000;
    await expect(wp.payers.signIn(message, signature)).rejects.toThrow(/Sign-in failed/);
    const s = await signIn();
    nowMs += 13 * 3_600_000;
    expect(wp.payers.sessionWallet(s.token)).toBeNull();
  });

  it('ends the session on sign-out', async () => {
    const s = await signIn();
    wp.payers.signOut(s.token);
    expect(wp.payers.sessionWallet(s.token)).toBeNull();
  });
});

describe('companies', () => {
  it('keeps a private company’s invoices to its own team', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    expect(co.id).toMatch(/^night-owl-bakery-[0-9a-f]{6}$/);
    wp.payers.approveVendor(co.id, owner.address, 'Studio Hosting', 100_00n);
    const inv = await wp.intake(await body(terms({ payer: co.id })));
    expect(inv.status).toBe('ready');
    expect(() => wp.payers.assertCanUse(co.id, null)).toThrow(/Sign in/);
    expect(() => wp.payers.assertCanUse(co.id, agent.address)).toThrow(/not on this company/);
    expect(() => wp.payers.assertCanUse(co.id, payer.address)).not.toThrow();
    expect(wp.invoices(co.id)).toHaveLength(1);
    expect(wp.invoices('acme-studio')).toHaveLength(0);
  });

  it('refuses payment by a stranger, or from a wallet other than the signed-in one', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    wp.payers.approveVendor(co.id, owner.address, 'Studio Hosting', 100_00n);
    const inv = await wp.intake(await body(terms({ payer: co.id })));
    await expect(wp.startPayment(inv.id, payer.address, null)).rejects.toThrow(/Sign in/);
    await expect(wp.startPayment(inv.id, payer.address, agent.address)).rejects.toThrow(
      /not on this company/,
    );
    wp.payers.addMember(co.id, agent.address);
    await expect(wp.startPayment(inv.id, payer.address, agent.address)).rejects.toThrow(/signed in with/);
    const { start } = await payInFull(inv.id, payer.address);
    expect(start.payTo).toBe(PAYOUT);
  });

  it('lets anyone pay the open demo company, but only its team change it', async () => {
    const inv = await wp.intake(await body(terms()));
    const { start } = await payInFull(inv.id, null);
    expect(start.payTo).toBe(PAYOUT);
    expect(() => wp.payers.assertCanManage('acme-studio', payer.address)).toThrow(/open demo company/);
  });

  it('applies each company’s own approvals and limits (R10, R6)', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    const notApproved = await wp.intake(await body(terms({ payer: co.id })));
    expect(notApproved.refusal?.rule).toBe('R10');
    wp.payers.approveVendor(co.id, owner.address, 'Studio Hosting', 5n);
    const tooBig = await wp.intake(await body(terms({ payer: co.id, amountCents: 10n })));
    expect(tooBig.refusal?.rule).toBe('R6');
    wp.payers.removeVendor(co.id, owner.address);
    expect(wp.payers.vendors(co.id)).toHaveLength(0);
    expect(wp.payers.vendors('acme-studio')).toHaveLength(1);
  });

  it('does not treat the same invoice number for two companies as a replay', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    wp.payers.approveVendor(co.id, owner.address, 'Studio Hosting', 100_00n);
    const a = await wp.intake(await body(terms({ invoiceId: 'INV-1' })));
    const b = await wp.intake(await body(terms({ invoiceId: 'INV-1', payer: co.id })));
    expect(a.status).toBe('ready');
    expect(b.status).toBe('ready');
  });

  it('stores nothing for an unknown payer ID', async () => {
    await expect(wp.intake(await body(terms({ payer: 'nobody-here' })))).rejects.toThrow(/No company/);
    expect(wp.invoices('nobody-here')).toHaveLength(0);
  });

  it('never leaves a company without a team wallet, and caps companies per wallet', () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    expect(() => wp.payers.removeMember(co.id, payer.address)).toThrow(/at least one/);
    wp.payers.addMember(co.id, agent.address);
    wp.payers.removeMember(co.id, payer.address);
    expect(wp.payers.members(co.id)).toEqual([agent.address]);
    for (let i = 0; i < 4; i++) wp.payers.create(`Co ${i}`, payer.address);
    expect(() => wp.payers.create('One too many', payer.address)).toThrow(/up to 5/);
    expect(() => wp.payers.create('<script>', agent.address)).toThrow(/characters/);
  });

  it('lists the open demo company first, plus the companies a wallet belongs to', () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    expect(wp.payers.list(null).map((p) => p.id)).toEqual(['acme-studio']);
    expect(wp.payers.list(payer.address).map((p) => p.id)).toEqual(['acme-studio', co.id]);
  });

  it('moves vendors approved before companies existed to the server’s own company', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
    db.exec(MIGRATIONS[0] as string);
    db.prepare('INSERT INTO schema_migrations VALUES (1, 0)').run();
    db.prepare('INSERT INTO approved_vendors VALUES (?, ?, ?, ?)').run(owner.address, 'Old', '500', 1);
    migrate(db);
    const w = new Wardpay({ db, cfg, chain, hsp, domain: DOMAIN, now: () => nowMs });
    expect(w.payers.vendors('acme-studio').map((v) => v.owner)).toEqual([owner.address]);
  });
});

describe('error answers', () => {
  it('keeps the status of a UserError from another bundled copy of the class', async () => {
    const { errorResponse } = await import('../src/server/http');
    class OtherCopy extends Error {
      status = 401;
      name = 'UserError';
    }
    const res = errorResponse(new OtherCopy('Sign in first.'));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Sign in first.' });
    const mismatch = Object.assign(new Error('wrong payee'), { name: 'PaymentMismatchError' });
    expect(errorResponse(mismatch).status).toBe(409);
    expect(errorResponse(new Error('boom')).status).toBe(500);
  });
});

describe('security: one invoice is paid at most once', () => {
  it('refuses a second payment when two were started at the same moment (race)', async () => {
    const inv = await wp.intake(await body(terms()));
    const [a, b] = await Promise.all([
      wp.startPayment(inv.id, payer.address),
      wp.startPayment(inv.id, payer.address),
    ]);
    const [sigA, sigB] = await Promise.all([signStart(a), signStart(b)]);
    await wp.finishPayment(a.paymentId, sigA);
    await expect(wp.finishPayment(b.paymentId, sigB)).rejects.toThrow(/already/i);
    expect(hsp.submittedCount()).toBe(1);
  });

  it('refuses to finish an older payment once another one was submitted', async () => {
    const inv = await wp.intake(await body(terms()));
    const a = await wp.startPayment(inv.id, payer.address);
    const sigA = await signStart(a);
    const b = await wp.startPayment(inv.id, payer.address);
    const sigB = await signStart(b);
    await wp.finishPayment(b.paymentId, sigB);
    await expect(wp.finishPayment(a.paymentId, sigA)).rejects.toThrow(/already|abandoned/i);
    expect(hsp.submittedCount()).toBe(1);
  });
});

describe('security: rate limits', () => {
  it('can’t be dodged by putting fake addresses in front of X-Forwarded-For', async () => {
    const { rateLimit } = await import('../src/server/http');
    const req = (fake: string) =>
      new Request('http://wardpay.test/api/terms', {
        headers: { 'x-forwarded-for': `${fake}, 203.0.113.9` },
      });
    for (let i = 0; i < 3; i++) rateLimit(req(`10.0.0.${i}`), 'xff-test', 3);
    expect(() => rateLimit(req('10.0.0.99'), 'xff-test', 3)).toThrow(/Too many/);
  });
});

describe('security: an HSP timeout after submitting', () => {
  it('blocks a second payment until HSP says what happened, then settles once', async () => {
    const { HspUnavailableError } = await import('@wardpay/hsp');
    const real = hsp;
    // HSP receives the payment, then the reply is lost.
    const flaky = {
      mode: real.mode,
      async callTool(name: Parameters<MockHspClient['callTool']>[0], args: Record<string, unknown>) {
        const out = await real.callTool(name, args);
        if (name === 'submit_payment') throw new HspUnavailableError('timed out');
        return out;
      },
    };
    const db = new DatabaseSync(':memory:');
    migrate(db);
    wp = new Wardpay({
      db,
      cfg,
      chain,
      hsp: flaky as unknown as MockHspClient,
      domain: DOMAIN,
      now: () => nowMs,
    });
    wp.payers.approveVendor('acme-studio', owner.address, 'Studio Hosting', 500_00n);
    const inv = await wp.intake(await body(terms()));
    const a = await wp.startPayment(inv.id, payer.address);
    await expect(wp.finishPayment(a.paymentId, await signStart(a))).rejects.toThrow();
    // The payer tries again: refused, because the first may have gone through.
    await expect(wp.startPayment(inv.id, payer.address)).rejects.toThrow(/in progress|checking/i);
    expect(real.submittedCount()).toBe(1);
    // HSP's status then settles it.
    nowMs += 50;
    const p = await wp.refreshPayment(a.paymentId);
    expect(p.status).toBe('payment-safe');
    expect(wp.invoice(inv.id).status).toBe('paid');
  });

  it('still lets the payer retry when HSP refused at finalize (nothing was submitted)', async () => {
    const { HspToolError } = await import('@wardpay/hsp');
    const real = hsp;
    const refusing = {
      mode: real.mode,
      async callTool(name: Parameters<MockHspClient['callTool']>[0], args: Record<string, unknown>) {
        if (name === 'finalize_payment')
          throw new HspToolError('finalize_payment', 'quote validation failed');
        return real.callTool(name, args);
      },
    };
    const db = new DatabaseSync(':memory:');
    migrate(db);
    wp = new Wardpay({
      db,
      cfg,
      chain,
      hsp: refusing as unknown as MockHspClient,
      domain: DOMAIN,
      now: () => nowMs,
    });
    wp.payers.approveVendor('acme-studio', owner.address, 'Studio Hosting', 500_00n);
    const inv = await wp.intake(await body(terms()));
    const a = await wp.startPayment(inv.id, payer.address);
    await expect(wp.finishPayment(a.paymentId, await signStart(a))).rejects.toThrow(/quote/);
    await expect(wp.startPayment(inv.id, payer.address)).resolves.toBeTruthy();
  });
});

describe('security: invoice numbers can’t be squatted', () => {
  it('a forgery signed by someone else does not block the vendor’s real invoice (R5)', async () => {
    const stranger = privateKeyToAccount(generatePrivateKey());
    const forged = await wp.intake(await body(terms({ invoiceId: 'INV-1044' }), stranger));
    expect(forged.refusal?.rule).toBe('R8');
    const real = await wp.intake(await body(terms({ invoiceId: 'INV-1044' })));
    expect(real.status).toBe('ready');
  });
});

describe('security: strangers can’t probe or flood a private company', () => {
  it('learns nothing about approvals or limits without the vendor’s key, and stores nothing', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    wp.payers.approveVendor(co.id, owner.address, 'Studio Hosting', 100_00n);
    const stranger = privateKeyToAccount(generatePrivateKey());
    await expect(
      wp.intake(await body(terms({ payer: co.id, amountCents: 99_99n }), stranger)),
    ).rejects.toThrow(/R8/);
    expect(wp.invoices(co.id)).toHaveLength(0);
  });

  it('still files the vendor’s own refused invoices as evidence', async () => {
    const co = wp.payers.create('Night Owl Bakery', payer.address);
    const inv = await wp.intake(await body(terms({ payer: co.id })));
    expect(inv.refusal?.rule).toBe('R10');
    expect(wp.invoices(co.id)).toHaveLength(1);
  });
});

describe('security: “paid” needs proof', () => {
  /** HSP in live mode, backed by the mock, with an optional lie in query_payment. */
  function liveHsp(
    lie?: (out: Record<string, unknown>, paymentRequestId: string) => Record<string, unknown>,
  ) {
    const real = hsp;
    return {
      mode: 'live' as const,
      async callTool(name: Parameters<MockHspClient['callTool']>[0], args: Record<string, unknown>) {
        const out = await real.callTool(name, args);
        return name === 'query_payment' && lie ? lie(out, String(args.payment_request_id)) : out;
      },
    };
  }
  function freshWardpay(client: unknown) {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    wp = new Wardpay({ db, cfg, chain, hsp: client as MockHspClient, domain: DOMAIN, now: () => nowMs });
    wp.payers.approveVendor('acme-studio', owner.address, 'Studio Hosting', 500_00n);
  }

  it('does not mark an invoice paid when the transfer can’t be found on chain', async () => {
    freshWardpay(liveHsp());
    chain.verifyTransfer = async () => false;
    const inv = await wp.intake(await body(terms()));
    const { start } = await payInFull(inv.id);
    nowMs += 50;
    const p = await wp.refreshPayment(start.paymentId);
    expect(p.status).toBe('payment-safe');
    expect(p.onchainVerified).toBe(false);
    expect(wp.invoice(inv.id).status).not.toBe('paid');
  });

  it('does not accept one transaction as proof for two payments', async () => {
    let firstTx = '';
    freshWardpay(
      liveHsp((out) => {
        const pay = out.payment as Record<string, unknown>;
        const tx = String(pay.tx_signature ?? '');
        if (!tx) return out;
        if (!firstTx) firstTx = tx;
        return { ...out, payment: { ...pay, tx_signature: firstTx } };
      }),
    );
    const a = await wp.intake(await body(terms()));
    const b = await wp.intake(await body(terms()));
    const pa = (await payInFull(a.id)).start;
    const pb = (await payInFull(b.id)).start;
    nowMs += 50;
    expect((await wp.refreshPayment(pa.paymentId)).onchainVerified).toBe(true);
    expect((await wp.refreshPayment(pb.paymentId)).onchainVerified).toBe(false);
    expect(wp.invoice(b.id).status).not.toBe('paid');
  });

  it('an old failed payment can’t turn a paid invoice back into “to pay”', async () => {
    const failing = new Set<string>();
    freshWardpay(
      liveHsp((out, id) =>
        failing.has(id)
          ? {
              ...out,
              status: 'payment-failed',
              payment: { ...(out.payment as object), status: 'payment-failed' },
            }
          : out,
      ),
    );
    const inv = await wp.intake(await body(terms()));
    const first = await wp.startPayment(inv.id, payer.address);
    const second = await wp.startPayment(inv.id, payer.address); // abandons the first
    await wp.finishPayment(second.paymentId, await signStart(second));
    nowMs += 50;
    await wp.refreshPayment(second.paymentId);
    expect(wp.invoice(inv.id).status).toBe('paid');
    // An anonymous status call on the old payment, which HSP reports as failed.
    const db = (wp as unknown as { deps: { db: DatabaseSync } }).deps.db;
    const old = db.prepare('SELECT payment_request_id FROM payments WHERE id = ?').get(first.paymentId) as {
      payment_request_id: string;
    };
    failing.add(old.payment_request_id);
    db.prepare(`UPDATE payments SET status = 'payment-unknown' WHERE id = ?`).run(first.paymentId);
    await wp.refreshPayment(first.paymentId).catch(() => undefined);
    expect(wp.invoice(inv.id).status).toBe('paid');
  });
});
