import { type Address, getAddress } from 'viem';

/**
 * Token facts Wardpay pins itself instead of taking from the payment gateway: the signing domain
 * (name, version) and decimals decide what the payer signs and how many base units an invoice is.
 * Read from the token contracts on 28 Nov 2026.
 */
export interface TokenMeta {
  decimals: number;
  name: string;
  version: string;
}

const KNOWN: Record<string, TokenMeta> = {
  // Circle test USDC on Ethereum Sepolia (11155111)
  '11155111:0x1c7d4b196cb0c7b01d743fbc6116a902379c7238': { decimals: 6, name: 'USDC', version: '2' },
  // USDC on HSK Chain testnet (133)
  '133:0x8fe3cb719ee4410e236cd6b72ab1fcdc06ef53c6': { decimals: 6, name: 'USD Coin', version: '2' },
};

export function knownToken(chainId: number, address: Address): TokenMeta | null {
  return KNOWN[`${chainId}:${getAddress(address).toLowerCase()}`] ?? null;
}
