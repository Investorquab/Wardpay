import type { Address, Hex } from 'viem';

/** One place a vendor accepts payment: a token on a chain, paid to an address. */
export interface Route {
  chainId: number;
  token: Address;
  payTo: Address;
}

/** A vendor as the PayeeRegistry contract reports it. */
export interface VendorRecord {
  /** The vendor's owner key: the only key that can change payout routes. */
  owner: Address;
  name: string;
  /** A hot key that may sign invoices (terms) but can never change routes. */
  agent: Address;
  /** Routes in force now. */
  routes: Route[];
  /** A proposed change that is not active yet (null when there is none). */
  pending: { routes: Route[]; eta: number } | null;
  /** Unix seconds of the last executed route change (0 = routes set at registration). */
  routesChangedAt: number;
}

/** Payment terms a vendor's billing agent sends. Amounts are in US cents. */
export interface Terms {
  vendor: Address;
  invoiceId: string;
  payer: string;
  amountCents: bigint;
  chainId: number;
  token: Address;
  payTo: Address;
  issuedAt: number;
  expiresAt: number;
  memo: string;
}

export interface SignedTerms {
  terms: Terms;
  signature: Hex;
}

/** What the paying company has decided about one vendor. */
export interface PayerVendorPolicy {
  /** The vendor's owner address, received from the vendor once, out of band. */
  owner: Address;
  /** The most one invoice from this vendor may be, in cents. */
  maxInvoiceCents: bigint;
}

export interface PayerPolicy {
  payerId: string;
  vendors: PayerVendorPolicy[];
}

export type CheckCode =
  | 'SIGNATURE'
  | 'KNOWN_VENDOR'
  | 'VENDOR_REGISTERED'
  | 'PAYER'
  | 'NOT_EXPIRED'
  | 'NOT_DUPLICATE'
  | 'WITHIN_LIMIT'
  | 'PAYEE_ROUTE'
  | 'PREPARED_PAYMENT';

/** The rule number used in docs and the demo (R1-R10). */
export type RuleId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9' | 'R10';

export interface Check {
  code: CheckCode;
  ok: boolean;
  /** Set when the check failed: which rule refused. */
  rule?: RuleId;
  message: string;
}

export interface Verdict {
  /** True only when every check passed. Any failed check refuses the invoice. */
  ok: boolean;
  checks: Check[];
  /** The registry route the payment will use (never the invoice's own fields) when ok. */
  route: Route | null;
}
