import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * SQLite through Node's built-in node:sqlite. Schema changes are numbered migrations, applied in
 * order and recorded in schema_migrations, so a running deployment upgrades in place.
 */
export const MIGRATIONS: string[] = [
  // 1: invoices, payments, approved vendors
  `
  CREATE TABLE invoices (
    id TEXT PRIMARY KEY,
    vendor TEXT NOT NULL,
    vendor_name TEXT NOT NULL DEFAULT '',
    invoice_id TEXT NOT NULL,
    payer TEXT NOT NULL,
    amount_cents TEXT NOT NULL,
    chain_id INTEGER NOT NULL,
    token TEXT NOT NULL,
    pay_to TEXT NOT NULL,
    issued_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    memo TEXT NOT NULL,
    signature TEXT NOT NULL,
    signer TEXT NOT NULL,
    verdict_ok INTEGER NOT NULL,
    checks TEXT NOT NULL,
    route TEXT,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    received_at INTEGER NOT NULL
  );
  CREATE INDEX invoices_vendor_invoice ON invoices (vendor, invoice_id);
  CREATE INDEX invoices_received ON invoices (received_at);

  CREATE TABLE payments (
    id TEXT PRIMARY KEY,
    invoice TEXT NOT NULL REFERENCES invoices(id),
    payment_request_id TEXT NOT NULL UNIQUE,
    flow_id TEXT NOT NULL,
    payer TEXT NOT NULL,
    pay_to TEXT NOT NULL,
    total_raw TEXT NOT NULL,
    started TEXT NOT NULL,
    hsp_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    status_reason TEXT NOT NULL DEFAULT '',
    tx_hash TEXT,
    attribution_verified INTEGER NOT NULL DEFAULT 0,
    onchain_verified INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    submitted_at INTEGER,
    settled_at INTEGER
  );
  CREATE INDEX payments_invoice ON payments (invoice);

  CREATE TABLE approved_vendors (
    owner TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    max_invoice_cents TEXT NOT NULL,
    added_at INTEGER NOT NULL
  );
  `,
  // 2: companies (payers), their wallets and approved vendors; wallet sign-in
  `
  CREATE TABLE payers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    open INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE payer_members (
    payer TEXT NOT NULL REFERENCES payers(id),
    wallet TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (payer, wallet)
  );
  CREATE INDEX payer_members_wallet ON payer_members (wallet);
  CREATE TABLE payer_vendors (
    payer TEXT NOT NULL REFERENCES payers(id),
    owner TEXT NOT NULL,
    label TEXT NOT NULL,
    max_invoice_cents TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (payer, owner)
  );
  CREATE TABLE auth_nonces (
    nonce TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    wallet TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX invoices_payer ON invoices (payer, received_at);
  `,
];

export function migrate(db: DatabaseSync): number {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)',
  );
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as {
    v: number;
  };
  let version = row.v;
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i] as string);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(i + 1, Date.now());
      db.exec('COMMIT');
      version = i + 1;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return version;
}

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

const globalForDb = globalThis as unknown as { __wardpayDb?: DatabaseSync };

/** One connection per process (survives dev-server reloads). */
export function db(dataDir: string): DatabaseSync {
  if (!globalForDb.__wardpayDb) {
    mkdirSync(dataDir, { recursive: true });
    globalForDb.__wardpayDb = openDb(join(dataDir, 'wardpay.sqlite'));
  }
  return globalForDb.__wardpayDb;
}
