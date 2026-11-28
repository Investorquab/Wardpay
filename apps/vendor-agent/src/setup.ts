import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { getAddress, isAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

/**
 * `init`: write a .env for the agent with a fresh billing-agent key. The key goes only into the file
 * (mode 600) and is never printed; only its public address is.
 */
export function initEnvFile(
  path: string,
  opts: { url?: string; owner?: string; customer?: string },
): { agentAddress: string; created: boolean } {
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const get = (k: string) => existing.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
  let key = get('VENDOR_AGENT_KEY');
  const created = !/^0x[0-9a-fA-F]{64}$/.test(key);
  if (created) key = generatePrivateKey();
  if (opts.owner && !isAddress(opts.owner, { strict: false })) throw new Error('--owner must be an address');
  const url = (opts.url ?? get('WARDPAY_URL')).replace(/\/$/, '');
  const owner = opts.owner ? getAddress(opts.owner) : get('VENDOR_OWNER');
  const customer = opts.customer ?? get('WARDPAY_CUSTOMER');
  const text = [
    '# Wardpay vendor agent. Keep this file private: VENDOR_AGENT_KEY signs your invoices.',
    '# Your customer’s Wardpay address.',
    `WARDPAY_URL=${url}`,
    '# Your owner wallet address (the wallet that registered you on the Get paid page).',
    `VENDOR_OWNER=${owner}`,
    '# The billing agent key. It can sign invoices but can never change where you get paid.',
    `VENDOR_AGENT_KEY=${key}`,
    '# The customer’s payer ID (shown in their Wardpay). Empty: the server’s own company.',
    `WARDPAY_CUSTOMER=${customer}`,
    '',
  ].join('\n');
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
  return { agentAddress: privateKeyToAccount(key as `0x${string}`).address, created };
}

/** Load KEY=value lines from a .env file into process.env (values already set win). */
export function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m?.[1] && process.env[m[1]] === undefined) process.env[m[1]] = (m[2] ?? '').trim();
  }
}
