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
import { migrate, openDb } from '../src/server/db';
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
  payRpcUrl: '',
  payExplorerUrl: '',
  hspMode: 'mock',
  hspUrl: '',
  merchantName: 'Wardpay',
  payerId: 'acme-studio',
  payerName: 'Acme Studio',
  maxFeeCents: 50n,
  dataDir: '',
  demoAttackerKey: null,
  publicUrl: '',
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

async function payInFull(invoiceId: string) {
  const start = await wp.startPayment(invoiceId, payer.address);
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
  return { start, finished: await wp.finishPayment(start.paymentId, signature), signature };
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
  wp.approveVendor(owner.address, 'Studio Hosting', 500_00n);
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
    expect(wp.invoices()).toHaveLength(1);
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
    expect(wp.invoices()).toHaveLength(0);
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
    expect(wp.ledgerCsv()).toContain(inv.invoiceId);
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
    expect(migrate(db)).toBe(1);
    expect(migrate(db)).toBe(1);
  });
});
