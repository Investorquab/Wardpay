import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  type Check,
  centsToUsd,
  evaluateTerms,
  firstRefusal,
  type LedgerRow,
  ledgerToCsv,
  parseSignedTerms,
  type Route,
  recoverTermsSigner,
  type SignedTerms,
  type Terms,
  type TermsDomain,
  type VendorRecord,
} from '@wardpay/core';
import {
  FAILED_STATUSES,
  type HspClient,
  finishPayment as hspFinish,
  startPayment as hspStart,
  queryPayment,
  type StartedPayment,
  SUCCESS_STATUSES,
} from '@wardpay/hsp';
import { type Address, getAddress, type Hex, isAddress } from 'viem';
import type { WardpayConfig } from './config';
import { UserError } from './errors';
import { Payers } from './payers';

/** Reads the chain. Production uses viem against HSK Chain; tests use a fake. */
export interface ChainAccess {
  readVendor(owner: Address): Promise<VendorRecord | null>;
  isPayable(owner: Address, route: Route): Promise<boolean>;
  /** True if `tx` moved exactly `value` of `token` from `from` to `to` (a Transfer log in a successful tx). */
  verifyTransfer(
    tx: Hex,
    expect: { token: Address; from: Address; to: Address; value: bigint },
  ): Promise<boolean>;
}

export interface Deps {
  db: DatabaseSync;
  cfg: WardpayConfig;
  chain: ChainAccess;
  hsp: HspClient;
  domain: TermsDomain;
  now?: () => number;
}

export type InvoiceStatus = 'refused' | 'ready' | 'paying' | 'paid';
export type Source = 'agent' | 'demo-attack' | 'seed';

export { UserError };

interface InvoiceRow {
  id: string;
  vendor: string;
  vendor_name: string;
  invoice_id: string;
  payer: string;
  amount_cents: string;
  chain_id: number;
  token: string;
  pay_to: string;
  issued_at: number;
  expires_at: number;
  memo: string;
  signature: string;
  signer: string;
  verdict_ok: number;
  checks: string;
  route: string | null;
  source: Source;
  status: InvoiceStatus;
  received_at: number;
}

interface PaymentRow {
  id: string;
  invoice: string;
  payment_request_id: string;
  flow_id: string;
  payer: string;
  pay_to: string;
  total_raw: string;
  started: string;
  hsp_mode: string;
  status: string;
  status_reason: string;
  tx_hash: string | null;
  attribution_verified: number;
  onchain_verified: number;
  created_at: number;
  submitted_at: number | null;
  settled_at: number | null;
}

export interface InvoiceView {
  id: string;
  vendor: Address;
  vendorName: string;
  invoiceId: string;
  amountUsd: string;
  amountCents: string;
  chainId: number;
  token: Address;
  payTo: Address;
  memo: string;
  signer: Address;
  ok: boolean;
  checks: Check[];
  refusal: Check | null;
  route: Route | null;
  source: Source;
  status: InvoiceStatus;
  receivedAt: number;
  issuedAt: number;
  expiresAt: number;
  payment: PaymentView | null;
}

export interface PaymentView {
  id: string;
  paymentRequestId: string;
  status: string;
  statusReason: string;
  txHash: string | null;
  payer: Address;
  payTo: Address;
  totalRaw: string;
  hspMode: string;
  attributionVerified: boolean;
  onchainVerified: boolean;
  createdAt: number;
  submittedAt: number | null;
  settledAt: number | null;
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

/** StartedPayment back from JSON (bigints restored where viem needs them). */
function reviveStarted(s: string): StartedPayment {
  const p = JSON.parse(s) as StartedPayment & { totalRaw: string };
  const m = p.signable.message as unknown as Record<string, string>;
  return {
    ...p,
    totalRaw: BigInt(p.totalRaw),
    signable: {
      ...p.signable,
      message: {
        ...p.signable.message,
        value: BigInt(m.value ?? 0),
        validAfter: BigInt(m.validAfter ?? 0),
        validBefore: BigInt(m.validBefore ?? 0),
      },
    },
  };
}

const SUCCESS = new Set<string>(SUCCESS_STATUSES);
const FAILED = new Set<string>(FAILED_STATUSES);

export class Wardpay {
  private readonly now: () => number;
  /** Companies, their wallets, their approved vendors, and sign-in. */
  readonly payers: Payers;

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now;
    this.payers = new Payers(deps.db, deps.cfg, this.now);
  }

  private get db() {
    return this.deps.db;
  }
  private nowS() {
    return Math.floor(this.now() / 1000);
  }

  // ------------------------------------------------------------------- intake

  /**
   * Receive terms from a vendor's billing agent: parse, check the signature, read the vendor fresh
   * from the registry, run every rule, and file the invoice (refused invoices are kept as evidence).
   */
  async intake(body: unknown, source: Source = 'agent'): Promise<InvoiceView> {
    let signed: SignedTerms;
    try {
      signed = parseSignedTerms(body);
    } catch (error) {
      if (error instanceof Error && error.name === 'TermsFormatError') throw new UserError(error.message);
      throw error;
    }
    const signer = await recoverTermsSigner(this.deps.domain, signed).catch(() => {
      throw new UserError('signature could not be verified');
    });
    // Invoices only reach companies that use this Wardpay; nothing is stored for unknown payer IDs.
    const company = this.payers.require(signed.terms.payer);
    const vendor = await this.deps.chain.readVendor(signed.terms.vendor);
    const seen = this.seenGenuine(signed.terms.payer, signed.terms.vendor, signed.terms.invoiceId);
    const verdict = evaluateTerms({
      terms: signed.terms,
      signer,
      vendor,
      policy: this.payers.policy(signed.terms.payer),
      alreadySeen: Boolean(seen),
      now: this.nowS(),
    });
    // Without the vendor's own key (R8), a private company's inbox is off limits: nothing is stored
    // and none of the other checks is revealed (they would tell a stranger which vendors are
    // approved and up to what amount). The open demo company keeps forgeries as evidence.
    const signature = verdict.checks.find((c) => c.code === 'SIGNATURE');
    if (!company.open && !signature?.ok) {
      throw new UserError(`Refused (R8): ${signature?.message ?? 'not signed by the vendor'}`, 422);
    }
    const id = randomUUID();
    const t = signed.terms;
    this.db
      .prepare(
        `INSERT INTO invoices (id, vendor, vendor_name, invoice_id, payer, amount_cents, chain_id, token, pay_to,
          issued_at, expires_at, memo, signature, signer, verdict_ok, checks, route, source, status, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        t.vendor,
        vendor?.name ?? '',
        t.invoiceId,
        t.payer,
        t.amountCents.toString(),
        t.chainId,
        t.token,
        t.payTo,
        t.issuedAt,
        t.expiresAt,
        t.memo,
        signed.signature,
        signer,
        verdict.ok ? 1 : 0,
        json(verdict.checks),
        verdict.route ? json(verdict.route) : null,
        source,
        verdict.ok ? 'ready' : 'refused',
        this.now(),
      );
    return this.invoice(id);
  }

  /**
   * Was this (payer, vendor, invoice number) already received with a signature the vendor really
   * made (R8 passed)? Forgeries signed by anyone else don't count, so they can't squat a number.
   * With `before`, only invoices received earlier than that one count.
   */
  private seenGenuine(
    payer: string,
    vendor: string,
    invoiceId: string,
    before?: { id: string; receivedAt: number },
  ): boolean {
    const rows = this.db
      .prepare(
        'SELECT id, received_at, checks FROM invoices WHERE payer = ? AND vendor = ? AND invoice_id = ?',
      )
      .all(payer, vendor, invoiceId) as Array<{ id: string; received_at: number; checks: string }>;
    return rows.some((row) => {
      if (before) {
        if (row.id === before.id) return false;
        if (row.received_at > before.receivedAt) return false;
        if (row.received_at === before.receivedAt && row.id > before.id) return false;
      }
      const checks = JSON.parse(row.checks) as Check[];
      return checks.some((c) => c.code === 'SIGNATURE' && c.ok);
    });
  }

  // -------------------------------------------------------------------- reads

  private row(id: string): InvoiceRow {
    const r = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as InvoiceRow | undefined;
    if (!r) throw new UserError('invoice not found', 404);
    return r;
  }

  private latestPayment(invoice: string): PaymentRow | undefined {
    return this.db
      .prepare('SELECT * FROM payments WHERE invoice = ? ORDER BY created_at DESC LIMIT 1')
      .get(invoice) as PaymentRow | undefined;
  }

  private paymentView(p: PaymentRow): PaymentView {
    return {
      id: p.id,
      paymentRequestId: p.payment_request_id,
      status: p.status,
      statusReason: p.status_reason,
      txHash: p.tx_hash,
      payer: getAddress(p.payer),
      payTo: getAddress(p.pay_to),
      totalRaw: p.total_raw,
      hspMode: p.hsp_mode,
      attributionVerified: p.attribution_verified === 1,
      onchainVerified: p.onchain_verified === 1,
      createdAt: p.created_at,
      submittedAt: p.submitted_at,
      settledAt: p.settled_at,
    };
  }

  private view(r: InvoiceRow): InvoiceView {
    const checks = JSON.parse(r.checks) as Check[];
    const p = this.latestPayment(r.id);
    return {
      id: r.id,
      vendor: getAddress(r.vendor),
      vendorName: r.vendor_name,
      invoiceId: r.invoice_id,
      amountUsd: centsToUsd(BigInt(r.amount_cents)),
      amountCents: r.amount_cents,
      chainId: r.chain_id,
      token: getAddress(r.token),
      payTo: getAddress(r.pay_to),
      memo: r.memo,
      signer: getAddress(r.signer),
      ok: r.verdict_ok === 1,
      checks,
      refusal: checks.find((c) => !c.ok) ?? null,
      route: r.route ? (JSON.parse(r.route) as Route) : null,
      source: r.source,
      status: r.status,
      receivedAt: r.received_at,
      issuedAt: r.issued_at,
      expiresAt: r.expires_at,
      payment: p ? this.paymentView(p) : null,
    };
  }

  invoice(id: string): InvoiceView {
    return this.view(this.row(id));
  }

  /** The payer ID an invoice is addressed to (for access checks). */
  invoicePayer(id: string): string {
    return this.row(id).payer;
  }

  /** The payer ID of the invoice a payment belongs to. */
  paymentPayer(paymentId: string): string {
    const r = this.db
      .prepare('SELECT i.payer FROM payments p JOIN invoices i ON i.id = p.invoice WHERE p.id = ?')
      .get(paymentId) as { payer: string } | undefined;
    if (!r) throw new UserError('payment not found', 404);
    return r.payer;
  }

  invoices(payerId: string, limit = 200): InvoiceView[] {
    const rows = this.db
      .prepare('SELECT * FROM invoices WHERE payer = ? ORDER BY received_at DESC LIMIT ?')
      .all(payerId, limit) as unknown as InvoiceRow[];
    return rows.map((r) => this.view(r));
  }

  // ----------------------------------------------------------------- payments

  /**
   * Start paying one invoice. Every rule runs again against the registry as it is now, the
   * registry's isPayable is asked directly, and only the registry route is sent to HSP.
   * Returns the exact typed data the payer's wallet must sign.
   */
  async startPayment(invoiceId: string, payerInput: string, actor: Address | null = null) {
    if (!isAddress(payerInput, { strict: false })) throw new UserError('payer must be an address');
    const payer = getAddress(payerInput);
    const r = this.row(invoiceId);
    const company = this.payers.assertCanUse(r.payer, actor);
    // A private company pays only from the wallet that signed in, and only if it is on the team.
    if (!company.open && (!actor || getAddress(actor) !== payer)) {
      throw new UserError('Pay from the wallet you signed in with.', 403);
    }
    if (r.status === 'refused') throw new UserError('This invoice was refused and cannot be paid.', 409);
    if (r.status === 'paid') throw new UserError('This invoice is already paid.', 409);

    const existing = this.latestPayment(r.id);
    if (existing && existing.status !== 'awaiting-signature' && !FAILED.has(existing.status)) {
      throw new UserError('A payment for this invoice is already in progress.', 409);
    }
    if (existing?.status === 'awaiting-signature') {
      this.db.prepare(`UPDATE payments SET status = 'abandoned' WHERE id = ?`).run(existing.id);
    }

    const terms: Terms = {
      vendor: getAddress(r.vendor),
      invoiceId: r.invoice_id,
      payer: r.payer,
      amountCents: BigInt(r.amount_cents),
      chainId: r.chain_id,
      token: getAddress(r.token),
      payTo: getAddress(r.pay_to),
      issuedAt: r.issued_at,
      expiresAt: r.expires_at,
      memo: r.memo,
    };
    const vendor = await this.deps.chain.readVendor(terms.vendor);
    const earlier = this.seenGenuine(r.payer, r.vendor, r.invoice_id, {
      id: r.id,
      receivedAt: r.received_at,
    });
    const verdict = evaluateTerms({
      terms,
      signer: getAddress(r.signer),
      vendor,
      policy: this.payers.policy(r.payer),
      alreadySeen: Boolean(earlier),
      now: this.nowS(),
    });
    if (!verdict.ok || !verdict.route) {
      this.db
        .prepare(
          `UPDATE invoices SET status = 'refused', verdict_ok = 0, checks = ?, route = NULL WHERE id = ?`,
        )
        .run(json(verdict.checks), r.id);
      throw new UserError(
        `Refused on a fresh check: ${firstRefusal(verdict)?.message ?? 'rules failed'}`,
        409,
      );
    }
    const route = verdict.route;
    if (!(await this.deps.chain.isPayable(terms.vendor, route))) {
      throw new UserError('The registry does not confirm this payout address right now. Not paying.', 409);
    }
    if (route.chainId !== this.deps.cfg.payChainId) {
      throw new UserError(
        `Wardpay pays on chain ${this.deps.cfg.payChainId}; this invoice is on ${route.chainId}.`,
        409,
      );
    }

    const tokenMeta = this.deps.cfg.payTokenMeta;
    if (!tokenMeta)
      throw new UserError(
        'This server pays with a token whose decimals and signing domain are not pinned (PAY_TOKEN_DECIMALS, PAY_TOKEN_NAME, PAY_TOKEN_VERSION).',
        503,
      );
    const paymentRequestId = `wardpay-${randomUUID()}`;
    const started = await hspStart(this.deps.hsp, {
      merchantName: this.deps.cfg.merchantName,
      vendorName: vendor?.name ?? 'Vendor',
      invoiceId: r.invoice_id,
      orderId: `${r.invoice_id}-${paymentRequestId.slice(-8)}`,
      paymentRequestId,
      amountCents: terms.amountCents,
      chainId: route.chainId,
      tokenAddress: route.token,
      payTo: route.payTo,
      payer,
      memo: r.memo,
      maxFeeCents: this.deps.cfg.maxFeeCents,
      token: tokenMeta,
    });
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO payments (id, invoice, payment_request_id, flow_id, payer, pay_to, total_raw, started, hsp_mode,
          status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting-signature', ?)`,
      )
      .run(
        id,
        r.id,
        started.paymentRequestId,
        started.flowId,
        payer,
        route.payTo,
        started.totalRaw.toString(),
        json(started),
        this.deps.hsp.mode,
        this.now(),
      );
    return {
      paymentId: id,
      hspMode: this.deps.hsp.mode,
      payTo: route.payTo,
      payer,
      vendorName: vendor?.name ?? '',
      totalRaw: started.totalRaw.toString(),
      token: {
        symbol: started.token.symbol,
        decimals: started.token.decimals,
        address: getAddress(started.token.address),
      },
      quoteExpiresAt: started.prepared.quote_expires_at,
      merchantName: this.deps.cfg.merchantName,
      signable: JSON.parse(json(started.signable)) as Record<string, unknown>,
    };
  }

  async finishPayment(paymentId: string, signature: string, actor: Address | null = null) {
    if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new UserError('signature must be 65 bytes of hex');
    const p = this.db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as PaymentRow | undefined;
    if (!p) throw new UserError('payment not found', 404);
    this.payers.assertCanUse(this.paymentPayer(p.id), actor);
    if (p.status !== 'awaiting-signature')
      throw new UserError('This payment was already submitted or abandoned.', 409);
    const started = reviveStarted(p.started);
    // Claim the row atomically: only if it is still awaiting a signature AND no other payment for the
    // same invoice is being submitted, submitted or settled. Two payments started at the same moment
    // can't both go through (one invoice is paid at most once).
    const claim = this.db
      .prepare(
        `UPDATE payments SET status = 'submitting'
         WHERE id = ? AND status = 'awaiting-signature'
           AND NOT EXISTS (
             SELECT 1 FROM payments other
             WHERE other.invoice = payments.invoice AND other.id != payments.id
               AND other.status NOT IN ('awaiting-signature', 'abandoned', 'payment-failed')
           )`,
      )
      .run(p.id);
    if (claim.changes !== 1)
      throw new UserError('Another payment for this invoice is already submitted, or this one was.', 409);
    try {
      await hspFinish(this.deps.hsp, started, signature as Hex);
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      const tool = (error as { tool?: unknown }).tool;
      // Safe to retry only when HSP certainly has nothing: our own checks failed before any call, or
      // HSP explicitly refused at finalize. A lost reply (timeout, network) or a submit error may mean
      // HSP already has the signed payment: then it's "unknown", blocks any new payment for this
      // invoice, and only HSP's own status (refreshPayment) settles it.
      const nothingSubmitted =
        name === 'PaymentMismatchError' || (name === 'HspToolError' && tool === 'finalize_payment');
      if (nothingSubmitted) {
        this.db.prepare(`UPDATE payments SET status = 'awaiting-signature' WHERE id = ?`).run(p.id);
        throw error;
      }
      this.db
        .prepare(`UPDATE payments SET status = 'payment-unknown', submitted_at = ? WHERE id = ?`)
        .run(this.now(), p.id);
      this.db.prepare(`UPDATE invoices SET status = 'paying' WHERE id = ?`).run(p.invoice);
      throw new UserError(
        'HSP didn’t confirm the payment. It may still go through: Wardpay is checking with HSP. Don’t pay this invoice again.',
        502,
      );
    }
    this.db
      .prepare(`UPDATE payments SET status = 'payment-submitted', submitted_at = ? WHERE id = ?`)
      .run(this.now(), p.id);
    // Any other payment still waiting for a signature on this invoice can never be used now.
    this.db
      .prepare(
        `UPDATE payments SET status = 'abandoned' WHERE invoice = ? AND id != ? AND status = 'awaiting-signature'`,
      )
      .run(p.invoice, p.id);
    this.db.prepare(`UPDATE invoices SET status = 'paying' WHERE id = ?`).run(p.invoice);
    return this.refreshPayment(p.id);
  }

  /** Ask HSP for the status; on success, confirm the transfer on chain independently (live mode). */
  async refreshPayment(paymentId: string): Promise<PaymentView> {
    const p = this.db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as PaymentRow | undefined;
    if (!p) throw new UserError('payment not found', 404);
    if (p.status === 'awaiting-signature' || p.status === 'abandoned' || p.status === 'submitting')
      return this.paymentView(p);
    const live = p.hsp_mode === 'live';
    if (p.status === 'payment-finalized' && (!live || p.onchain_verified === 1)) return this.paymentView(p);

    const s = await queryPayment(this.deps.hsp, p.payment_request_id, this.deps.cfg.merchantName);
    let onchain = p.onchain_verified;
    if (SUCCESS.has(s.status) && s.txHash && live && onchain !== 1) {
      // One transaction proves one payment: a hash already used by another payment doesn't count.
      const reused = this.db
        .prepare('SELECT 1 FROM payments WHERE tx_hash = ? AND id != ? LIMIT 1')
        .get(s.txHash, p.id);
      const started = reviveStarted(p.started);
      const ok =
        !reused &&
        (await this.deps.chain.verifyTransfer(s.txHash, {
          token: getAddress(started.token.address),
          from: getAddress(p.payer),
          to: getAddress(p.pay_to),
          value: BigInt(p.total_raw),
        }));
      onchain = ok ? 1 : 0;
    }
    // "Paid" needs proof: in live mode, HSP's word plus our own on-chain check of the transfer.
    const proven = SUCCESS.has(s.status) && (!live || onchain === 1);
    const settled = proven ? (p.settled_at ?? this.now()) : null;
    this.db
      .prepare(
        `UPDATE payments SET status = ?, status_reason = ?, tx_hash = ?, attribution_verified = ?, onchain_verified = ?,
           settled_at = ? WHERE id = ?`,
      )
      .run(
        s.status,
        (SUCCESS.has(s.status) && !proven
          ? 'HSP reports this payment safe, but Wardpay has not found the transfer on chain yet.'
          : s.statusReason
        ).slice(0, 300),
        onchain === 1 || !live ? s.txHash : (p.tx_hash ?? s.txHash),
        s.attributionVerified ? 1 : 0,
        onchain,
        settled,
        p.id,
      );
    if (proven) this.db.prepare(`UPDATE invoices SET status = 'paid' WHERE id = ?`).run(p.invoice);
    if (FAILED.has(s.status)) {
      // Back to "to pay" only if nothing else is paying or has paid this invoice.
      this.db
        .prepare(
          `UPDATE invoices SET status = 'ready' WHERE id = ? AND status = 'paying'
           AND NOT EXISTS (SELECT 1 FROM payments o WHERE o.invoice = invoices.id AND o.id != ?
             AND o.status NOT IN ('awaiting-signature', 'abandoned', 'payment-failed'))`,
        )
        .run(p.invoice, p.id);
    }
    return this.paymentView(
      this.db.prepare('SELECT * FROM payments WHERE id = ?').get(p.id) as unknown as PaymentRow,
    );
  }

  // ------------------------------------------------------------ ledger, stats

  ledger(payerId: string): LedgerRow[] {
    return this.invoices(payerId, 10_000).map((i) => ({
      invoiceId: i.invoiceId,
      vendorName: i.vendorName,
      vendorOwner: i.vendor,
      amountUsd: i.amountUsd,
      chainId: i.chainId,
      token: i.token,
      payTo: i.route?.payTo ?? i.payTo,
      outcome: i.status === 'paid' ? 'paid' : i.status === 'refused' ? 'refused' : 'pending',
      reason: i.refusal ? `${i.refusal.rule ?? ''} ${i.refusal.message}`.trim() : '',
      hspPaymentRequestId: i.payment?.paymentRequestId ?? '',
      txHash: i.payment?.txHash ?? '',
      receivedAt: new Date(i.receivedAt).toISOString(),
      settledAt: i.payment?.settledAt ? new Date(i.payment.settledAt).toISOString() : '',
    }));
  }

  ledgerCsv(payerId: string): string {
    return ledgerToCsv(this.ledger(payerId));
  }

  /** The proof numbers, computed from stored rows only. */
  stats() {
    const invoices = (
      this.db
        .prepare('SELECT * FROM invoices ORDER BY received_at DESC LIMIT 100000')
        .all() as unknown as InvoiceRow[]
    ).map((r) => this.view(r));
    const refused = invoices.filter((i) => i.status === 'refused');
    const byRule: Record<string, number> = {};
    for (const i of refused) {
      for (const c of i.checks) if (!c.ok && c.rule) byRule[c.rule] = (byRule[c.rule] ?? 0) + 1;
    }
    const payments = this.db
      .prepare(`SELECT * FROM payments WHERE settled_at IS NOT NULL AND submitted_at IS NOT NULL`)
      .all() as unknown as PaymentRow[];
    const live = payments.filter((p) => p.hsp_mode === 'live');
    const secs = live.map((p) => ((p.settled_at ?? 0) - (p.submitted_at ?? 0)) / 1000).sort((a, b) => a - b);
    const median = secs.length ? (secs[Math.floor((secs.length - 1) / 2)] ?? 0) : null;
    return {
      invoices: invoices.length,
      paid: invoices.filter((i) => i.status === 'paid').length,
      refused: refused.length,
      refusedByRule: byRule,
      livePayments: live.length,
      livePaymentsVerifiedOnChain: live.filter((p) => p.onchain_verified === 1).length,
      simulatedPayments: payments.length - live.length,
      medianSecondsToSafe: median,
    };
  }
}
