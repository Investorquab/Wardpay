import { recoverTermsSigner } from '@wardpay/core';
import { getAddress, type PublicClient } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { buildSignedTerms, parseUsd, readEnv, VendorAgent } from '../src/agent.js';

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
