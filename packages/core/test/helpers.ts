import { type Address, getAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { type TermsDomain, termsTypedData } from '../src/terms.js';
import type { PayerPolicy, SignedTerms, Terms, VendorRecord } from '../src/types.js';

/** HSK Chain testnet USDC, as HSP's get_chain_config lists it (eip3009, "USD Coin" v2, 6 decimals). */
export const USDC_133 = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
/** HSK Chain testnet USDT (permit2). */
export const USDT_133 = getAddress('0x372325443233fEbaC1F6998aC750276468c83CC6');

export const DOMAIN: TermsDomain = {
  chainId: 133,
  verifyingContract: getAddress('0x00000000000000000000000000000000000000aa'),
};
export const NOW = 1_764_300_000;

export const owner = privateKeyToAccount(generatePrivateKey());
export const agent = privateKeyToAccount(generatePrivateKey());
export const stranger = privateKeyToAccount(generatePrivateKey());
export const PAYOUT: Address = privateKeyToAccount(generatePrivateKey()).address;
export const ATTACKER_PAYOUT: Address = privateKeyToAccount(generatePrivateKey()).address;

export function vendorRecord(over: Partial<VendorRecord> = {}): VendorRecord {
  return {
    owner: owner.address,
    name: 'Studio Hosting',
    agent: agent.address,
    routes: [{ chainId: 133, token: USDC_133, payTo: PAYOUT }],
    pending: null,
    routesChangedAt: 0,
    ...over,
  };
}

export const POLICY: PayerPolicy = {
  payerId: 'acme-studio',
  vendors: [{ owner: owner.address, maxInvoiceCents: 500_00n }],
};

export function terms(over: Partial<Terms> = {}): Terms {
  return {
    vendor: owner.address,
    invoiceId: 'INV-2026-0042',
    payer: 'acme-studio',
    amountCents: 120_00n,
    chainId: 133,
    token: USDC_133,
    payTo: PAYOUT,
    issuedAt: NOW - 60,
    expiresAt: NOW + 86_400,
    memo: 'November hosting',
    ...over,
  };
}

export async function sign(t: Terms, by = agent): Promise<SignedTerms> {
  return { terms: t, signature: await by.signTypedData(termsTypedData(DOMAIN, t)) };
}
