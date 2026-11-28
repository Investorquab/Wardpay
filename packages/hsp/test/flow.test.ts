import { readFileSync } from 'node:fs';
import { getAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { HspToolError, toolResultToObject } from '../src/client.js';
import {
  finishPayment,
  PaymentMismatchError,
  type PaymentPlan,
  queryPayment,
  startPayment,
} from '../src/flow.js';
import { MockHspClient } from '../src/mock.js';
import { RECORDED_CHAIN_CONFIG } from '../src/schema.js';

const USDC_133 = getAddress('0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6');
const payer = privateKeyToAccount(generatePrivateKey());
const payTo = privateKeyToAccount(generatePrivateKey()).address;
const attacker = privateKeyToAccount(generatePrivateKey()).address;

let n = 0;
function plan(over: Partial<PaymentPlan> = {}): PaymentPlan {
  n += 1;
  return {
    merchantName: 'Wardpay',
    vendorName: 'Studio Hosting',
    invoiceId: 'INV-42',
    orderId: `wardpay-order-${n}`,
    paymentRequestId: `wardpay-pr-${n}`,
    amountCents: 10n,
    chainId: 133,
    tokenAddress: USDC_133,
    payTo,
    payer: payer.address,
    memo: '',
    maxFeeCents: 5n,
    token: { decimals: 6, name: 'USD Coin', version: '2' },
    ...over,
  };
}

describe('recorded fixtures', () => {
  it('the recorded chain config lists HSK testnet USDC as eip3009', () => {
    const t = RECORDED_CHAIN_CONFIG.tokens?.find((x) => x.chain_id === 133 && x.symbol === 'USDC');
    expect(t?.address.toLowerCase()).toBe(USDC_133.toLowerCase());
    expect(t?.payment_protocol).toBe('eip3009');
    expect(t?.name).toBe('USD Coin');
    expect(t?.version).toBe('2');
  });

  it('parses a real recorded tool result', () => {
    const raw = readFileSync(new URL('./fixtures/mcp-get-chain-config.sse', import.meta.url), 'utf8');
    const json = JSON.parse(
      raw
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join(''),
    );
    const obj = toolResultToObject('get_chain_config', json.result);
    expect(Array.isArray(obj.networks)).toBe(true);
  });

  it('turns an isError result into HspToolError', () => {
    expect(() =>
      toolResultToObject('x', { isError: true, content: [{ type: 'text', text: 'boom' }] }),
    ).toThrow(HspToolError);
  });
});

describe('payment flow against the schema-checked mock', () => {
  it('pays end to end: create, check, sign, finalize, submit, then statuses to finalized', async () => {
    let now = Date.parse('2026-11-28T10:00:00Z');
    const hsp = new MockHspClient({ now: () => now });
    const started = await startPayment(hsp, plan(), new Date(now));
    expect(started.signable.message.to).toBe(payTo);
    expect(started.signable.message.from).toBe(payer.address);
    expect(started.totalRaw).toBe(100_000n);

    const signature = await payer.signTypedData(started.signable);
    // finishPayment compares the quote expiry against the real clock.
    const realNow = Date.now();
    started.prepared.quote_expires_at = new Date(realNow + 60_000).toISOString();
    const done = await finishPayment(hsp, started, signature);
    expect(done.paymentHash).toMatch(/^[0-9a-f]{64}$/);

    const s0 = await queryPayment(hsp, started.paymentRequestId, 'Wardpay');
    expect(s0.status).toBe('payment-submitted');
    expect(s0.attributionVerified).toBe(true);
    now += 8000;
    const s1 = await queryPayment(hsp, started.paymentRequestId, 'Wardpay');
    expect(s1.status).toBe('payment-safe');
    expect(s1.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    now += 20_000;
    expect((await queryPayment(hsp, started.paymentRequestId, 'Wardpay')).status).toBe('payment-finalized');
    expect((await queryPayment(hsp, started.paymentRequestId, 'Someone else')).attributionVerified).toBe(
      false,
    );
  });

  it('refuses before signing when the gateway prepares a transfer to another address (R9)', async () => {
    const hsp = new MockHspClient({ tamper: { payTo: attacker } });
    await expect(startPayment(hsp, plan())).rejects.toBeInstanceOf(PaymentMismatchError);
    await expect(startPayment(hsp, plan())).rejects.toThrow(/registered address/);
  });

  it('refuses a signature that is not the payer’s', async () => {
    const hsp = new MockHspClient();
    const started = await startPayment(hsp, plan());
    const someoneElse = privateKeyToAccount(generatePrivateKey());
    const sig = await someoneElse.signTypedData(started.signable);
    await expect(finishPayment(hsp, started, sig)).rejects.toThrow(/not from the payer/);
  });

  it('refuses after HSP’s price lock expired', async () => {
    const hsp = new MockHspClient();
    const started = await startPayment(hsp, plan());
    const sig = await payer.signTypedData(started.signable);
    started.prepared.quote_expires_at = new Date(Date.now() - 1000).toISOString();
    await expect(finishPayment(hsp, started, sig)).rejects.toThrow(/price lock/);
  });

  it('refuses a token HSP does not offer, or a permit2 token', async () => {
    const hsp = new MockHspClient();
    await expect(startPayment(hsp, plan({ tokenAddress: attacker }))).rejects.toThrow(/does not offer/);
    await expect(
      startPayment(hsp, plan({ tokenAddress: getAddress('0x372325443233fEbaC1F6998aC750276468c83CC6') })),
    ).rejects.toThrow(/EIP-3009/);
  });

  it('the mock rejects arguments the real schema would reject', async () => {
    const hsp = new MockHspClient();
    await expect(hsp.callTool('prepare_payment', { flow_id: 'x', payer: payer.address })).rejects.toThrow(
      /missing required "protocol"/,
    );
    await expect(hsp.callTool('get_chain_config', { extra: 1 })).rejects.toThrow(/unknown property/);
  });

  it('a payment request id cannot be reused', async () => {
    const hsp = new MockHspClient();
    const p = plan();
    await startPayment(hsp, p);
    await expect(startPayment(hsp, { ...p, orderId: 'other' })).rejects.toThrow(/already used/);
  });
});

describe('a gateway that lies about the token', () => {
  it('refuses when HSP reports other decimals (an amount 10^12 times too large)', async () => {
    const real = new MockHspClient();
    const liar = {
      mode: real.mode,
      async callTool(name: Parameters<MockHspClient['callTool']>[0], args: Record<string, unknown>) {
        const out = await real.callTool(name, args);
        if (name !== 'get_chain_config') return out;
        const cfg = structuredClone(out) as { tokens: Array<{ address: string; decimals: number }> };
        for (const t of cfg.tokens) if (t.address.toLowerCase() === USDC_133.toLowerCase()) t.decimals = 18;
        return cfg as unknown as typeof out;
      },
    };
    await expect(startPayment(liar as unknown as MockHspClient, plan())).rejects.toThrow(/decimals/);
  });

  it('refuses when HSP reports another signing domain name', async () => {
    await expect(
      startPayment(new MockHspClient(), plan({ token: { decimals: 6, name: 'USDC', version: '2' } })),
    ).rejects.toThrow(/expects/);
  });
});
