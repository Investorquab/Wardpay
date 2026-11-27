import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { centsToUsd, type PayerPolicy } from '@wardpay/core';
import { type Address, getAddress, type Hex, isAddress, verifyMessage } from 'viem';
import { createSiweMessage, generateSiweNonce, parseSiweMessage } from 'viem/siwe';
import type { WardpayConfig } from './config';
import { UserError } from './errors';

/**
 * Companies that pay invoices ("payers"), the wallets that belong to each, the vendors each one
 * approved, and sign-in with a wallet (EIP-4361). An open company is a public demo: anyone may
 * view and pay its invoices, but only its own wallets may change its vendors or its team.
 */

export interface PayerView {
  id: string;
  name: string;
  open: boolean;
  member: boolean;
}

export interface ApprovedVendor {
  owner: Address;
  label: string;
  maxInvoiceUsd: string;
  addedAt: number;
}

const SESSION_SECONDS = 12 * 3600;
const NONCE_SECONDS = 10 * 60;
const MAX_MEMBERS = 20;
const MAX_VENDORS = 200;
const MAX_COMPANIES_PER_WALLET = 5;
/** Drop control characters (newlines, escapes) from text other people will see. */
const stripControl = (s: string) =>
  [...s].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join('');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export class Payers {
  constructor(
    private readonly db: DatabaseSync,
    private readonly cfg: WardpayConfig,
    private readonly now: () => number,
  ) {
    this.init();
  }

  private nowS() {
    return Math.floor(this.now() / 1000);
  }

  /** The server's own company comes from the environment; vendors from the old table move over. */
  private init() {
    const { payerId, payerName, payerOpen, payerWallets } = this.cfg;
    this.db
      .prepare(
        `INSERT INTO payers (id, name, open, created_by, created_at) VALUES (?, ?, ?, NULL, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, open = excluded.open`,
      )
      .run(payerId, payerName, payerOpen ? 1 : 0, this.now());
    for (const w of payerWallets) {
      this.db
        .prepare('INSERT OR IGNORE INTO payer_members (payer, wallet, added_at) VALUES (?, ?, ?)')
        .run(payerId, w, this.now());
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO payer_vendors (payer, owner, label, max_invoice_cents, added_at)
         SELECT ?, owner, label, max_invoice_cents, added_at FROM approved_vendors`,
      )
      .run(payerId);
    this.db.exec('DELETE FROM approved_vendors');
  }

  // --------------------------------------------------------------- companies

  get(id: string): { id: string; name: string; open: boolean } | null {
    const r = this.db.prepare('SELECT id, name, open FROM payers WHERE id = ?').get(id) as
      | { id: string; name: string; open: number }
      | undefined;
    return r ? { id: r.id, name: r.name, open: r.open === 1 } : null;
  }

  require(id: string) {
    const p = this.get(id);
    if (!p) throw new UserError(`No company with payer ID "${id}" uses this Wardpay.`, 404);
    return p;
  }

  isMember(id: string, wallet: Address | null): boolean {
    if (!wallet) return false;
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM payer_members WHERE payer = ? AND wallet = ?')
        .get(id, getAddress(wallet)),
    );
  }

  /** View and pay: an open company, or one of its wallets. */
  assertCanUse(id: string, wallet: Address | null) {
    const p = this.require(id);
    if (p.open || this.isMember(id, wallet)) return p;
    if (!wallet) throw new UserError('Sign in with one of this company’s wallets to see its invoices.', 401);
    throw new UserError('This wallet is not on this company’s team.', 403);
  }

  /** Change vendors or the team: only the company's own wallets, even for an open company. */
  assertCanManage(id: string, wallet: Address | null) {
    const p = this.require(id);
    if (this.isMember(id, wallet)) return p;
    if (!wallet) throw new UserError('Sign in with one of this company’s wallets to change it.', 401);
    throw new UserError(
      p.open
        ? 'This is the open demo company: anyone can pay its invoices, but only its own team can change its vendors. Create your own company to try this.'
        : 'This wallet is not on this company’s team.',
      403,
    );
  }

  /** The default company (if open, or if you're on it) plus every company your wallet belongs to. */
  list(wallet: Address | null): PayerView[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.name, p.open, (m.wallet IS NOT NULL) AS member FROM payers p
         LEFT JOIN payer_members m ON m.payer = p.id AND m.wallet = ?
         WHERE p.id = ? OR m.wallet IS NOT NULL ORDER BY (p.id = ?) DESC, p.created_at`,
      )
      .all(wallet ? getAddress(wallet) : '', this.cfg.payerId, this.cfg.payerId) as Array<{
      id: string;
      name: string;
      open: number;
      member: number;
    }>;
    return rows
      .map((r) => ({ id: r.id, name: r.name, open: r.open === 1, member: r.member === 1 }))
      .filter((p) => p.open || p.member);
  }

  /** A signed-in wallet creates a private company and becomes its first team member. */
  create(name: string, wallet: Address): PayerView {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean.length < 2 || clean.length > 64)
      throw new UserError('The company name must be 2 to 64 characters.');
    if (stripControl(clean) !== clean || /[<>]/.test(clean))
      throw new UserError('The company name has characters we can’t use.');
    const owned = this.db
      .prepare('SELECT COUNT(*) AS n FROM payers WHERE created_by = ?')
      .get(getAddress(wallet)) as { n: number };
    if (owned.n >= MAX_COMPANIES_PER_WALLET)
      throw new UserError(`One wallet can create up to ${MAX_COMPANIES_PER_WALLET} companies.`, 409);
    const slug =
      clean
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24) || 'company';
    const id = `${slug}-${randomBytes(3).toString('hex')}`;
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO payers (id, name, open, created_by, created_at) VALUES (?, ?, 0, ?, ?)')
        .run(id, clean, getAddress(wallet), this.now());
      this.db
        .prepare('INSERT INTO payer_members (payer, wallet, added_at) VALUES (?, ?, ?)')
        .run(id, getAddress(wallet), this.now());
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { id, name: clean, open: false, member: true };
  }

  members(id: string): Address[] {
    return (
      this.db.prepare('SELECT wallet FROM payer_members WHERE payer = ? ORDER BY added_at').all(id) as Array<{
        wallet: string;
      }>
    ).map((r) => getAddress(r.wallet));
  }

  addMember(id: string, wallet: string) {
    if (!isAddress(wallet, { strict: false })) throw new UserError('That is not a wallet address.');
    if (this.members(id).length >= MAX_MEMBERS)
      throw new UserError(`A company can have up to ${MAX_MEMBERS} wallets.`, 409);
    this.db
      .prepare('INSERT OR IGNORE INTO payer_members (payer, wallet, added_at) VALUES (?, ?, ?)')
      .run(id, getAddress(wallet), this.now());
  }

  removeMember(id: string, wallet: string) {
    if (!isAddress(wallet, { strict: false })) throw new UserError('That is not a wallet address.');
    const members = this.members(id);
    if (members.length <= 1 && members[0] === getAddress(wallet))
      throw new UserError('A company needs at least one wallet. Add another before removing this one.', 409);
    this.db.prepare('DELETE FROM payer_members WHERE payer = ? AND wallet = ?').run(id, getAddress(wallet));
  }

  // ----------------------------------------------------------------- vendors

  policy(id: string): PayerPolicy {
    const rows = this.db
      .prepare('SELECT owner, max_invoice_cents FROM payer_vendors WHERE payer = ?')
      .all(id) as Array<{ owner: string; max_invoice_cents: string }>;
    return {
      payerId: id,
      vendors: rows.map((r) => ({
        owner: getAddress(r.owner),
        maxInvoiceCents: BigInt(r.max_invoice_cents),
      })),
    };
  }

  vendors(id: string): ApprovedVendor[] {
    const rows = this.db
      .prepare(
        'SELECT owner, label, max_invoice_cents, added_at FROM payer_vendors WHERE payer = ? ORDER BY added_at',
      )
      .all(id) as Array<{ owner: string; label: string; max_invoice_cents: string; added_at: number }>;
    return rows.map((r) => ({
      owner: getAddress(r.owner),
      label: r.label,
      maxInvoiceUsd: centsToUsd(BigInt(r.max_invoice_cents)),
      addedAt: r.added_at,
    }));
  }

  approveVendor(id: string, owner: string, label: string, maxInvoiceCents: bigint) {
    if (!isAddress(owner, { strict: false })) throw new UserError('owner must be an address');
    if (maxInvoiceCents <= 0n) throw new UserError('The limit must be more than 0.');
    if (maxInvoiceCents > 100_000_000n) throw new UserError('The limit can be at most $1,000,000.');
    const exists = this.db
      .prepare('SELECT 1 FROM payer_vendors WHERE payer = ? AND owner = ?')
      .get(id, getAddress(owner));
    if (!exists && this.vendors(id).length >= MAX_VENDORS)
      throw new UserError(`A company can approve up to ${MAX_VENDORS} vendors.`, 409);
    this.db
      .prepare(
        `INSERT INTO payer_vendors (payer, owner, label, max_invoice_cents, added_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(payer, owner) DO UPDATE SET label = excluded.label, max_invoice_cents = excluded.max_invoice_cents`,
      )
      .run(id, getAddress(owner), stripControl(label).slice(0, 64), maxInvoiceCents.toString(), this.now());
  }

  removeVendor(id: string, owner: string) {
    if (!isAddress(owner, { strict: false })) throw new UserError('owner must be an address');
    this.db.prepare('DELETE FROM payer_vendors WHERE payer = ? AND owner = ?').run(id, getAddress(owner));
  }

  // ----------------------------------------------------------------- sign-in

  /** The message the wallet signs. It moves no funds and costs no gas. */
  challenge(address: string): string {
    if (!isAddress(address, { strict: false })) throw new UserError('address must be a wallet address');
    const url = new URL(this.cfg.publicUrl);
    const nonce = generateSiweNonce();
    const now = this.nowS();
    this.db.prepare('DELETE FROM auth_nonces WHERE expires_at < ?').run(now);
    this.db
      .prepare('INSERT INTO auth_nonces (nonce, address, expires_at) VALUES (?, ?, ?)')
      .run(nonce, getAddress(address), now + NONCE_SECONDS);
    return createSiweMessage({
      domain: url.host,
      address: getAddress(address),
      statement: 'Sign in to Wardpay. This signature costs nothing and does not move any funds.',
      uri: url.origin,
      version: '1',
      chainId: this.cfg.registryChainId,
      nonce,
      issuedAt: new Date(now * 1000),
      expirationTime: new Date((now + NONCE_SECONDS) * 1000),
    });
  }

  /** Check the signed message; on success return a new session token (only its hash is stored). */
  async signIn(
    message: string,
    signature: string,
  ): Promise<{ token: string; wallet: Address; maxAge: number }> {
    if (typeof message !== 'string' || message.length > 2000) throw new UserError('message is missing');
    if (!/^0x[0-9a-fA-F]+$/.test(signature) || signature.length > 4000)
      throw new UserError('signature must be hex');
    const fields = parseSiweMessage(message);
    const url = new URL(this.cfg.publicUrl);
    const fail = () => new UserError('Sign-in failed. Ask for a new message and sign again.', 401);
    if (!fields.address || !fields.nonce || fields.domain !== url.host || fields.uri !== url.origin)
      throw fail();
    if (fields.chainId !== this.cfg.registryChainId) throw fail();
    const now = this.nowS();
    // Single use: the nonce is deleted whether or not the signature turns out to be valid.
    const row = this.db
      .prepare('DELETE FROM auth_nonces WHERE nonce = ? RETURNING address, expires_at')
      .get(fields.nonce) as { address: string; expires_at: number } | undefined;
    if (!row || row.expires_at < now || getAddress(row.address) !== getAddress(fields.address)) throw fail();
    if (fields.expirationTime && fields.expirationTime.getTime() < now * 1000) throw fail();
    const ok = await verifyMessage({
      address: getAddress(fields.address),
      message,
      signature: signature as Hex,
    }).catch(() => false);
    if (!ok) throw fail();
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    this.db
      .prepare('INSERT INTO sessions (token_hash, wallet, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), getAddress(fields.address), now, now + SESSION_SECONDS);
    return { token, wallet: getAddress(fields.address), maxAge: SESSION_SECONDS };
  }

  sessionWallet(token: string | null | undefined): Address | null {
    if (!token || token.length > 100) return null;
    const r = this.db
      .prepare('SELECT wallet, expires_at FROM sessions WHERE token_hash = ?')
      .get(sha256(token)) as { wallet: string; expires_at: number } | undefined;
    if (!r || r.expires_at < this.nowS()) return null;
    return getAddress(r.wallet);
  }

  signOut(token: string | null | undefined) {
    if (token) this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }
}
