import { type Address, getAddress, type Hex, isAddress, recoverTypedDataAddress } from 'viem';
import type { SignedTerms, Terms } from './types.js';

/**
 * Terms are EIP-712 typed data, signed by the vendor's owner or agent key.
 * The domain binds a signature to one PayeeRegistry deployment, so terms signed
 * for a testnet registry can't be replayed against the mainnet one.
 */
export const TERMS_TYPES = {
  Terms: [
    { name: 'vendor', type: 'address' },
    { name: 'invoiceId', type: 'string' },
    { name: 'payer', type: 'string' },
    { name: 'amountCents', type: 'uint256' },
    { name: 'chainId', type: 'uint256' },
    { name: 'token', type: 'address' },
    { name: 'payTo', type: 'address' },
    { name: 'issuedAt', type: 'uint64' },
    { name: 'expiresAt', type: 'uint64' },
    { name: 'memo', type: 'string' },
  ],
} as const;

export interface TermsDomain {
  /** Chain where the PayeeRegistry lives. */
  chainId: number;
  /** The PayeeRegistry address. */
  verifyingContract: Address;
}

export function termsTypedData(domain: TermsDomain, terms: Terms) {
  return {
    domain: {
      name: 'Wardpay Terms',
      version: '1',
      chainId: domain.chainId,
      verifyingContract: domain.verifyingContract,
    },
    types: TERMS_TYPES,
    primaryType: 'Terms' as const,
    message: {
      vendor: terms.vendor,
      invoiceId: terms.invoiceId,
      payer: terms.payer,
      amountCents: terms.amountCents,
      chainId: BigInt(terms.chainId),
      token: terms.token,
      payTo: terms.payTo,
      issuedAt: BigInt(terms.issuedAt),
      expiresAt: BigInt(terms.expiresAt),
      memo: terms.memo,
    },
  };
}

/** Returns the address that signed these terms. Throws only on a malformed signature. */
export async function recoverTermsSigner(domain: TermsDomain, signed: SignedTerms): Promise<Address> {
  return recoverTypedDataAddress({ ...termsTypedData(domain, signed.terms), signature: signed.signature });
}

export const LIMITS = {
  invoiceIdMax: 64,
  payerMax: 64,
  memoMax: 280,
  /** One million dollars, in cents: anything above is refused as malformed. */
  amountCentsMax: 100_000_000n,
} as const;

export class TermsFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TermsFormatError';
  }
}

const SAFE_ID = /^[A-Za-z0-9._:/-]+$/;
const isUint = (v: unknown): boolean =>
  (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) ||
  (typeof v === 'string' && /^[0-9]{1,18}$/.test(v));

/**
 * Parse untrusted JSON (from the terms intake endpoint) into SignedTerms.
 * Every field is checked for type and size; addresses are checksummed.
 */
export function parseSignedTerms(input: unknown): SignedTerms {
  if (typeof input !== 'object' || input === null) throw new TermsFormatError('body must be a JSON object');
  const { terms, signature } = input as Record<string, unknown>;
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new TermsFormatError('signature must be a 65-byte 0x hex string');
  }
  if (typeof terms !== 'object' || terms === null) throw new TermsFormatError('terms must be an object');
  const t = terms as Record<string, unknown>;
  const addr = (key: string): Address => {
    const v = t[key];
    if (typeof v !== 'string' || !isAddress(v, { strict: false }))
      throw new TermsFormatError(`${key} must be an address`);
    return getAddress(v);
  };
  const str = (key: string, max: number, pattern?: RegExp): string => {
    const v = t[key];
    if (typeof v !== 'string') throw new TermsFormatError(`${key} must be a string`);
    if (v.length > max) throw new TermsFormatError(`${key} is longer than ${max} characters`);
    if (pattern && !pattern.test(v)) throw new TermsFormatError(`${key} has characters that are not allowed`);
    return v;
  };
  const num = (key: string): number => {
    const v = t[key];
    if (!isUint(v)) throw new TermsFormatError(`${key} must be a non-negative integer`);
    const n = Number(v);
    if (!Number.isSafeInteger(n)) throw new TermsFormatError(`${key} is too large`);
    return n;
  };
  const amountRaw = t.amountCents;
  if (!(typeof amountRaw === 'string' || typeof amountRaw === 'number') || !isUint(amountRaw)) {
    throw new TermsFormatError('amountCents must be a positive integer (US cents)');
  }
  const amountCents = BigInt(amountRaw);
  if (amountCents <= 0n || amountCents > LIMITS.amountCentsMax) {
    throw new TermsFormatError('amountCents must be between 1 and 100000000');
  }
  const parsed: Terms = {
    vendor: addr('vendor'),
    invoiceId: str('invoiceId', LIMITS.invoiceIdMax, SAFE_ID),
    payer: str('payer', LIMITS.payerMax, SAFE_ID),
    amountCents,
    chainId: num('chainId'),
    token: addr('token'),
    payTo: addr('payTo'),
    issuedAt: num('issuedAt'),
    expiresAt: num('expiresAt'),
    memo: str('memo', LIMITS.memoMax),
  };
  if (parsed.expiresAt <= parsed.issuedAt) throw new TermsFormatError('expiresAt must be after issuedAt');
  return { terms: parsed, signature: signature as Hex };
}

/** JSON-safe form of signed terms (bigint as string), the shape the intake endpoint accepts. */
export function serializeSignedTerms(signed: SignedTerms): Record<string, unknown> {
  return {
    terms: { ...signed.terms, amountCents: signed.terms.amountCents.toString() },
    signature: signed.signature,
  };
}

/** "123.45" from 12345n cents. */
export function centsToUsd(cents: bigint): string {
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}`;
}

/** Token base units for an amount in cents, for a token with `decimals` decimals (USDC/USDT: 6). */
export function centsToTokenRaw(cents: bigint, decimals: number): bigint {
  if (decimals < 2) throw new Error('token must have at least 2 decimals');
  return cents * 10n ** BigInt(decimals - 2);
}
