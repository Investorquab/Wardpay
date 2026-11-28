import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recoverTermsSigner } from '@wardpay/core';
import { getAddress, type PublicClient } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { buildSignedTerms, checkSetup, parseUsd, readEnv, VendorAgent } from '../src/agent.js';
import { initEnvFile, loadEnvFile } from '../src/setup.js';

const agentKey = generatePrivateKey();
const owner = privateKeyToAccount(generatePrivateKey()).address;
const payout = privateKeyToAccount(generatePrivateKey()).address;
const USDC = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
const REGISTRY = getAddress('0x00000000000000000000000000000000000000aa');

const payerCfg = {
  registryChainId: 133,
  registryAddress: REGISTRY,
  payChainId: 133,
  payToken: USDC,
  payerId: 'acme-studio',
  payerName: 'Acme Studio',
};

/** A fake chain client answering the two registry reads the agent makes. */
function fakeClient(registered = true): PublicClient {
  return {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (functionName === 'getVendor') {
        return registered
          ? [
              {
                name: 'Studio Hosting',
                agent: privateKeyToAccount(agentKey).address,
                registeredAt: 1n,
                routesChangedAt: 1n,
              },
              [{ chainId: 133n, token: USDC, payTo: payout }],
              [],
              0n,
            ]
          : [{ name: '', agent: owner, registeredAt: 0n, routesChangedAt: 0n }, [], [], 0n];
      }
      if (functionName === 'isPayable') return true;
      throw new Error(functionName);
    },
  } as unknown as PublicClient;
}

const env = { wardpayUrl: 'http://wardpay.test', owner, agentKey };

describe('vendor agent', () => {
  it('parses USD amounts into cents', () => {
    expect(parseUsd('120')).toBe(12000n);
    expect(parseUsd('120.5')).toBe(12050n);
    expect(parseUsd('0.10')).toBe(10n);
    expect(() => parseUsd('-1')).toThrow();
    expect(() => parseUsd('1.234')).toThrow();
    expect(() => parseUsd('0')).toThrow();
  });

  it('reads its config from the environment and rejects bad values', () => {
    expect(
      readEnv({ WARDPAY_URL: 'http://x/', VENDOR_OWNER: owner, VENDOR_AGENT_KEY: agentKey }).wardpayUrl,
    ).toBe('http://x');
    expect(() =>
      readEnv({ WARDPAY_URL: 'http://x', VENDOR_OWNER: 'nope', VENDOR_AGENT_KEY: agentKey }),
    ).toThrow();
    expect(() =>
      readEnv({ WARDPAY_URL: 'http://x', VENDOR_OWNER: owner, VENDOR_AGENT_KEY: '0x12' }),
    ).toThrow();
  });

  it('takes the payout address from the registry and signs with the agent key', async () => {
    const { terms, signature } = await buildSignedTerms(
      env,
      payerCfg,
      { invoiceId: 'INV-1', amountUsd: '1.00', memo: 'x' },
      fakeClient(),
    );
    expect(terms.payTo).toBe(payout);
    expect(terms.payer).toBe('acme-studio');
    const signer = await recoverTermsSigner(
      { chainId: 133, verifyingContract: REGISTRY },
      { terms, signature },
    );
    expect(signer).toBe(privateKeyToAccount(agentKey).address);
  });

  it('refuses to send when the vendor is not registered', async () => {
    await expect(
      buildSignedTerms(env, payerCfg, { invoiceId: 'INV-1', amountUsd: '1.00', memo: '' }, fakeClient(false)),
    ).rejects.toThrow(/not registered/);
  });

  it('posts terms to Wardpay and reports the verdict', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/api/config')) return new Response(JSON.stringify(payerCfg));
      return new Response(
        JSON.stringify({ invoice: { id: 'abc', invoiceId: 'INV-9', status: 'ready', refusal: null } }),
        { status: 201 },
      );
    }) as typeof fetch;
    const agent = new VendorAgent(env, fakeFetch, () => fakeClient());
    const r = await agent.send({ invoiceId: 'INV-9', amountUsd: '12.00', memo: 'x' });
    expect(r.accepted).toBe(true);
    expect(calls).toEqual(['GET http://wardpay.test/api/config', 'POST http://wardpay.test/api/terms']);
  });
});

describe('setup', () => {
  const okFetch = (async () =>
    new Response(JSON.stringify({ ...payerCfg }), { status: 200 })) as unknown as typeof fetch;

  it('reports a complete setup as ready', async () => {
    const checks = await checkSetup(env, okFetch, () => fakeClient(true));
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(checks.map((c) => c.label).join(' ')).toContain('Studio Hosting');
  });

  it('says what to do when the vendor is not registered', async () => {
    const checks = await checkSetup(env, okFetch, () => fakeClient(false));
    const bad = checks.find((c) => !c.ok);
    expect(bad?.label).toContain('not registered');
    expect(bad?.fix).toContain('/vendor');
  });

  it('notices when this agent key is not the registered one', async () => {
    const other = { ...env, agentKey: generatePrivateKey() };
    const checks = await checkSetup(other, okFetch, () => fakeClient(true));
    expect(checks.find((c) => !c.ok)?.label).toContain('not your registered billing agent');
  });

  it('notices a missing payout for the customer’s chain', async () => {
    const sepolia = (async () =>
      new Response(JSON.stringify({ ...payerCfg, payChainId: 11155111 }), {
        status: 200,
      })) as unknown as typeof fetch;
    const checks = await checkSetup(env, sepolia, () => fakeClient(true));
    expect(checks.find((c) => !c.ok)?.label).toContain('no payout address');
  });

  it('reports a server that does not answer', async () => {
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const checks = await checkSetup(env, down, () => fakeClient(true));
    expect(checks).toHaveLength(1);
    expect(checks[0]?.ok).toBe(false);
  });

  it('init writes a private .env with a new key, never returns the key, and keeps it on a second run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wardpay-vendor-'));
    const path = join(dir, '.env');
    const first = initEnvFile(path, { url: 'https://pay.example/', owner, customer: 'night-owl' });
    expect(first.created).toBe(true);
    expect(JSON.stringify(first)).not.toMatch(/0x[0-9a-fA-F]{64}/);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('WARDPAY_URL=https://pay.example\n');
    expect(text).toContain('WARDPAY_CUSTOMER=night-owl');
    const second = initEnvFile(path, { url: 'https://pay.example', owner });
    expect(second.created).toBe(false);
    expect(second.agentAddress).toBe(first.agentAddress);
    delete process.env.WARDPAY_CUSTOMER;
    loadEnvFile(path);
    expect(process.env.WARDPAY_CUSTOMER).toBe('night-owl');
    delete process.env.WARDPAY_CUSTOMER;
  });
});
