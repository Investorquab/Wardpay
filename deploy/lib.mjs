// Shared helpers for the server-side testnet scripts (testnet-setup.mjs, live-pay.mjs).
// They run as root on the server from /opt/wardpay/current/deploy and use the release's own packages.
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
export const viem = require('viem');
export const accounts = require('viem/accounts');
export const core = await import(pathToFileURL(require.resolve('@wardpay/core')).href);

export const APP_ENV = process.env.WARDPAY_ENV ?? '/etc/wardpay/wardpay.env';
export const WALLETS_ENV = process.env.WARDPAY_WALLETS ?? '/etc/wardpay/testnet-wallets.env';

/** A tiny KEY=value file editor. Values are never printed by these scripts. */
export class EnvFile {
  constructor(path, mode = 0o640) {
    this.path = path;
    this.mode = mode;
    this.text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  }
  get(k) {
    return (this.text.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '').trim();
  }
  set(k, v) {
    this.text = new RegExp(`^${k}=`, 'm').test(this.text)
      ? this.text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`)
      : `${this.text.trimEnd()}\n${k}=${v}\n`;
  }
  save() {
    writeFileSync(this.path, this.text, { mode: this.mode });
    chmodSync(this.path, this.mode);
  }
}

export const isKey = (v) => /^0x[0-9a-fA-F]{64}$/.test(v ?? '');
export const newKey = () => accounts.generatePrivateKey();

export function chainFrom(app) {
  const id = Number(app.get('REGISTRY_CHAIN_ID') || '133');
  const rpc = app.get('RPC_URL') || 'https://testnet.hsk.xyz';
  if (id === 177) throw new Error('These scripts are for testnet only (REGISTRY_CHAIN_ID=177 found).');
  const chain = viem.defineChain({
    id,
    name: `HSK ${id}`,
    nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  return { chain, rpc, id };
}

/** Where payments settle (PAY_*): Ethereum Sepolia by default, HSK testnet if configured. Never mainnet. */
export function payChainFrom(app) {
  const id = Number(app.get('PAY_CHAIN_ID') || '11155111');
  if (id === 177 || id === 1)
    throw new Error(`These scripts are for testnet only (PAY_CHAIN_ID=${id} found).`);
  const rpc =
    app.get('PAY_RPC_URL') ||
    (id === 133
      ? app.get('RPC_URL') || 'https://testnet.hsk.xyz'
      : 'https://ethereum-sepolia-rpc.publicnode.com');
  const token =
    app.get('PAY_TOKEN') ||
    (id === 133
      ? '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6'
      : '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');
  const chain = viem.defineChain({
    id,
    name: `Pay chain ${id}`,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  return { chain, rpc, id, token: viem.getAddress(token) };
}

/** The USDC routes a demo vendor registers: HSK testnet USDC and Sepolia USDC (both eip3009). */
export const DEMO_ROUTE_TOKENS = [
  { chainId: 133n, token: '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6' },
  { chainId: 11155111n, token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
];

export const ERC20 = viem.parseAbi(['function balanceOf(address) view returns (uint256)']);

export function appUrl() {
  return process.env.WARDPAY_LOCAL_URL ?? 'http://127.0.0.1:3000';
}
