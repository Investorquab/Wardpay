import { knownToken, type TokenMeta } from '@wardpay/core';
import { type Address, getAddress, isAddress } from 'viem';

/**
 * All configuration comes from the environment (see .env.example). Nothing secret is needed for
 * HSP Agentic Payment itself: HSP identifies the team by merchant_name and the server by its IP.
 */
export interface WardpayConfig {
  /** Chain where the PayeeRegistry lives (HSK testnet 133 or mainnet 177). */
  registryChainId: number;
  registryAddress: Address | null;
  rpcUrl: string;
  explorerUrl: string;
  /** Chain and token Wardpay pays with through HSP. */
  payChainId: number;
  payToken: Address;
  /** Decimals and signing domain of the pay token, pinned here and never taken from HSP. Null: unknown token. */
  payTokenMeta: TokenMeta | null;
  payRpcUrl: string;
  payExplorerUrl: string;
  hspMode: 'live' | 'mock';
  hspUrl: string;
  /** The team's HSP reporting name (HSP attributes payments to it). */
  merchantName: string;
  /** The company this server was set up for (the demo company on a public demo). */
  payerId: string;
  payerName: string;
  /** Open: anyone can view and pay the default company's invoices (the public demo). */
  payerOpen: boolean;
  /** Wallets that belong to the default company and can sign in to manage it. */
  payerWallets: Address[];
  /** The most HSP may add on top of an invoice, in cents. */
  maxFeeCents: bigint;
  dataDir: string;
  /** Demo-only keys (testnet). Empty disables the attack simulator. */
  demoAttackerKey: `0x${string}` | null;
  publicUrl: string;
}

const env = (k: string, fallback = ''): string => (process.env[k] ?? fallback).trim();

function address(k: string): Address | null {
  const v = env(k);
  if (!v) return null;
  if (!isAddress(v, { strict: false })) throw new Error(`${k} is not an address`);
  return getAddress(v);
}

function key(k: string): `0x${string}` | null {
  const v = env(k);
  if (!v) return null;
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${k} must be a 32-byte hex key`);
  return v as `0x${string}`;
}

let cached: WardpayConfig | null = null;

export function config(): WardpayConfig {
  if (cached) return cached;
  const hspMode = env('HSP_MODE', 'mock');
  if (hspMode !== 'live' && hspMode !== 'mock') throw new Error('HSP_MODE must be live or mock');
  const payChainId = Number(env('PAY_CHAIN_ID', '11155111'));
  const payToken = address('PAY_TOKEN') ?? getAddress('0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');
  const pinned = env('PAY_TOKEN_DECIMALS')
    ? {
        decimals: Number(env('PAY_TOKEN_DECIMALS')),
        name: env('PAY_TOKEN_NAME'),
        version: env('PAY_TOKEN_VERSION'),
      }
    : knownToken(payChainId, payToken);
  cached = {
    registryChainId: Number(env('REGISTRY_CHAIN_ID', '133')),
    registryAddress: address('REGISTRY_ADDRESS'),
    rpcUrl: env('RPC_URL', 'https://testnet.hsk.xyz'),
    explorerUrl: env('EXPLORER_URL', 'https://testnet-explorer.hsk.xyz'),
    // Payments default to Circle's test USDC on Ethereum Sepolia, the USDC the hackathon hands out
    // and one HSP supports. The registry stays on HSK Chain.
    payChainId,
    payToken,
    payTokenMeta: pinned,
    payRpcUrl: env('PAY_RPC_URL', 'https://ethereum-sepolia-rpc.publicnode.com'),
    payExplorerUrl: env('PAY_EXPLORER_URL', 'https://sepolia.etherscan.io'),
    hspMode,
    hspUrl: env('HSP_MCP_URL', 'https://mcp-qa.hashkeymerchant.com/'),
    merchantName: env('HSP_MERCHANT_NAME', 'Wardpay'),
    payerId: env('PAYER_ID', 'acme-studio'),
    payerName: env('PAYER_NAME', 'Acme Studio'),
    payerOpen: env('PAYER_OPEN', 'true') !== 'false',
    payerWallets: env('PAYER_WALLETS')
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean)
      .map((w) => {
        if (!isAddress(w, { strict: false })) throw new Error(`PAYER_WALLETS: ${w} is not an address`);
        return getAddress(w);
      }),
    maxFeeCents: BigInt(env('MAX_FEE_CENTS', '50')),
    dataDir: env('DATA_DIR', './data'),
    demoAttackerKey: key('DEMO_ATTACKER_KEY'),
    publicUrl: env('PUBLIC_URL', 'http://localhost:3000'),
  };
  return cached;
}

/** Only for tests. */
export function resetConfigForTests(): void {
  cached = null;
}
