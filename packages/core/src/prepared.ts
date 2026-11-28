import { type Address, getAddress, type Hex, isAddress, isAddressEqual } from 'viem';

/**
 * Rule R9: HSP's prepare_payment returns EIP-712 typed data for the payer to sign.
 * Nothing it returns is trusted until it matches what the payer approved:
 * same chain, same token contract, same payer, same payee, and an amount within the cap.
 */

export interface ApprovedPayment {
  chainId: number;
  token: { address: Address; name: string; version: string; decimals: number };
  payer: Address;
  payTo: Address;
  /** The invoice amount in token base units. */
  amountRaw: bigint;
  /** The most extra (fees) the payer accepts on top, in token base units. */
  maxFeeRaw: bigint;
}

export interface PreparedPayment {
  eip712: unknown;
  token_total_raw: unknown;
}

export const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

/**
 * validBefore must not be further away than this. HSP's gateway sets the window; a day is the most we
 * accept. The authorization is single-use, for the exact amount, to the registered payee only.
 */
export const MAX_AUTH_VALIDITY_SECONDS = 86_400;

export interface SignableTransfer {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  types: typeof EIP3009_TYPES;
  primaryType: 'TransferWithAuthorization';
  message: { from: Address; to: Address; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex };
}

export type PreparedCheck =
  | { ok: true; signable: SignableTransfer; totalRaw: bigint }
  | { ok: false; reason: string };

const toUint = (v: unknown): bigint | undefined => {
  if (typeof v === 'bigint') return v >= 0n ? v : undefined;
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : undefined;
  if (typeof v === 'string' && /^[0-9]{1,78}$/.test(v)) return BigInt(v);
  // HSP may send numbers as 0x-hex (for example chainId "0xaa36a7" for Ethereum Sepolia).
  if (typeof v === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(v)) return BigInt(v);
  return undefined;
};
const asAddress = (v: unknown): Address | undefined =>
  typeof v === 'string' && isAddress(v, { strict: false }) ? getAddress(v) : undefined;
const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

function sameStruct(fields: unknown): boolean {
  if (!Array.isArray(fields) || fields.length !== EIP3009_TYPES.TransferWithAuthorization.length)
    return false;
  return EIP3009_TYPES.TransferWithAuthorization.every((want, i) => {
    const got = obj(fields[i]);
    return got?.name === want.name && got?.type === want.type;
  });
}

/**
 * Check HSP's prepared payment against the approved one and, if it matches, return exactly what to sign.
 * The signable object is rebuilt from checked fields only, so nothing unexpected reaches the wallet.
 */
export function checkPreparedPayment(
  prepared: PreparedPayment,
  approved: ApprovedPayment,
  nowSeconds: number,
): PreparedCheck {
  const fail = (reason: string): PreparedCheck => ({ ok: false, reason });
  const d = obj(prepared.eip712);
  const domain = obj(d?.domain);
  const message = obj(d?.message);
  const types = obj(d?.types);
  if (!d || !domain || !message || !types) return fail('HSP returned no typed data to sign.');
  if (d.primaryType !== 'TransferWithAuthorization')
    return fail(`HSP asked to sign ${String(d.primaryType)}, not a transfer authorization.`);
  if (!sameStruct(types.TransferWithAuthorization))
    return fail('HSP’s transfer authorization is not the standard EIP-3009 structure.');
  const extraDomain = Object.keys(domain).filter(
    (k) => !['name', 'version', 'chainId', 'verifyingContract'].includes(k),
  );
  if (extraDomain.length)
    return fail(`HSP’s signing domain has unexpected fields: ${extraDomain.join(', ')}.`);

  if (toUint(domain.chainId) !== BigInt(approved.chainId))
    return fail(`HSP prepared the payment on chain ${String(domain.chainId)}, not ${approved.chainId}.`);
  const verifying = asAddress(domain.verifyingContract);
  if (!verifying || !isAddressEqual(verifying, approved.token.address))
    return fail('HSP prepared the payment in a different token contract.');
  if (domain.name !== approved.token.name || domain.version !== approved.token.version)
    return fail('HSP’s token signing domain does not match the token.');

  const from = asAddress(message.from);
  if (!from || !isAddressEqual(from, approved.payer))
    return fail('HSP prepared the payment from a different payer address.');
  const to = asAddress(message.to);
  if (!to || !isAddressEqual(to, approved.payTo)) {
    return fail(`HSP prepared the payment to ${String(message.to)}, not to the vendor’s registered address.`);
  }

  const total = toUint(prepared.token_total_raw);
  if (total === undefined || total === 0n) return fail('HSP returned no total amount.');
  if (toUint(message.value) !== total) return fail('The amount to sign differs from HSP’s stated total.');
  if (total < approved.amountRaw) return fail('HSP’s total is less than the invoice amount.');
  if (total > approved.amountRaw + approved.maxFeeRaw)
    return fail('HSP’s total is more than the invoice amount plus your fee cap.');

  const validAfter = toUint(message.validAfter);
  const validBefore = toUint(message.validBefore);
  const now = BigInt(nowSeconds);
  if (validAfter === undefined) return fail('validAfter is not a whole number.');
  if (validBefore === undefined || validBefore <= now)
    return fail('The authorization would already be expired.');
  if (validBefore > now + BigInt(MAX_AUTH_VALIDITY_SECONDS))
    return fail(
      `The authorization would stay valid for too long (${validBefore - now} s; at most ${MAX_AUTH_VALIDITY_SECONDS} s).`,
    );
  const nonce = message.nonce;
  if (typeof nonce !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(nonce))
    return fail('The authorization nonce is not 32 bytes.');

  return {
    ok: true,
    totalRaw: total,
    signable: {
      domain: {
        name: approved.token.name,
        version: approved.token.version,
        chainId: approved.chainId,
        verifyingContract: verifying,
      },
      types: EIP3009_TYPES,
      primaryType: 'TransferWithAuthorization',
      message: { from, to, value: total, validAfter, validBefore, nonce: nonce as Hex },
    },
  };
}
