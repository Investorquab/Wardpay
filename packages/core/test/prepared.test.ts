import { describe, expect, it } from 'vitest';
import { type ApprovedPayment, checkPreparedPayment } from '../src/prepared.js';
import { ATTACKER_PAYOUT, agent, NOW, owner, PAYOUT, USDC_133 } from './helpers.js';

const PAYER = owner.address;

const approved: ApprovedPayment = {
  chainId: 133,
  token: { address: USDC_133, name: 'USD Coin', version: '2', decimals: 6 },
  payer: PAYER,
  payTo: PAYOUT,
  amountRaw: 120_000_000n,
  maxFeeRaw: 500_000n,
};

/** Shaped like HSP prepare_payment output for an eip3009 token (numbers as JSON strings). */
function prepared(over: { domain?: object; message?: object; total?: string; primaryType?: string } = {}) {
  const total = over.total ?? '120000000';
  return {
    token_total_raw: total,
    eip712: {
      domain: { name: 'USD Coin', version: '2', chainId: 133, verifyingContract: USDC_133, ...over.domain },
      primaryType: over.primaryType ?? 'TransferWithAuthorization',
      types: {
        EIP712Domain: [],
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      message: {
        from: PAYER,
        to: PAYOUT,
        value: total,
        validAfter: '0',
        validBefore: String(NOW + 300),
        nonce: `0x${'ab'.repeat(32)}`,
        ...over.message,
      },
    },
  };
}

describe('checkPreparedPayment (R9)', () => {
  it('accepts a matching prepared payment and returns a signable transfer', async () => {
    const r = checkPreparedPayment(prepared(), approved, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.signable.message.to).toBe(PAYOUT);
    expect(r.signable.message.value).toBe(120_000_000n);
    // The result is directly signable by a wallet.
    const sig = await agent.signTypedData(r.signable);
    expect(sig).toMatch(/^0x[0-9a-f]{130}$/);
  });

  it('accepts numbers written as 0x-hex, as HSP sends them (chainId 0x85 is 133)', () => {
    const r = checkPreparedPayment(
      prepared({
        domain: { chainId: '0x85' },
        message: { value: '0x7270e00', validBefore: `0x${(NOW + 300).toString(16)}` },
      }),
      approved,
      NOW,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.signable.domain.chainId).toBe(133);
  });

  it('accepts a validity window of a few hours, as HSP’s gateway may set', () => {
    expect(
      checkPreparedPayment(prepared({ message: { validBefore: String(NOW + 7200) } }), approved, NOW).ok,
    ).toBe(true);
  });

  it('refuses a validBefore written in milliseconds (it would last for decades)', () => {
    const r = checkPreparedPayment(
      prepared({ message: { validBefore: String((NOW + 300) * 1000) } }),
      approved,
      NOW,
    );
    expect(r.ok).toBe(false);
  });

  it('still refuses another chain written as hex', () => {
    const r = checkPreparedPayment(prepared({ domain: { chainId: '0xaa36a7' } }), approved, NOW);
    expect(r.ok).toBe(false);
  });

  it('accepts a total that includes a fee within the cap', () => {
    expect(checkPreparedPayment(prepared({ total: '120400000' }), approved, NOW).ok).toBe(true);
  });

  const bad: Array<
    [string, ReturnType<typeof prepared> | { eip712: unknown; token_total_raw: unknown }, string]
  > = [
    ['payee swapped by the gateway', prepared({ message: { to: ATTACKER_PAYOUT } }), 'registered address'],
    ['another chain', prepared({ domain: { chainId: 1 } }), 'chain'],
    ['another token contract', prepared({ domain: { verifyingContract: PAYOUT } }), 'token contract'],
    ['wrong token domain name', prepared({ domain: { name: 'USD Coin Fake' } }), 'domain'],
    ['another payer', prepared({ message: { from: ATTACKER_PAYOUT } }), 'payer'],
    ['total over the fee cap', prepared({ total: '120500001' }), 'fee cap'],
    ['total under the invoice', prepared({ total: '119999999' }), 'less than'],
    ['value differs from total', prepared({ message: { value: '1' } }), 'differs'],
    ['expired authorization', prepared({ message: { validBefore: String(NOW) } }), 'expired'],
    [
      'authorization valid too long',
      prepared({ message: { validBefore: String(NOW + 90_000) } }),
      'too long',
    ],
    ['bad nonce', prepared({ message: { nonce: '0x01' } }), 'nonce'],
    ['a different primary type', prepared({ primaryType: 'Permit' }), 'not a transfer'],
    ['extra domain field', prepared({ domain: { salt: `0x${'00'.repeat(32)}` } }), 'unexpected'],
    ['no typed data', { eip712: null, token_total_raw: '1' }, 'no typed data'],
  ];

  for (const [name, input, fragment] of bad) {
    it(`refuses: ${name}`, () => {
      const r = checkPreparedPayment(input, approved, NOW);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toContain(fragment);
    });
  }
});
