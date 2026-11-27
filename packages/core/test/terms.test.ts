import { describe, expect, it } from 'vitest';
import {
  centsToTokenRaw,
  centsToUsd,
  parseSignedTerms,
  recoverTermsSigner,
  serializeSignedTerms,
  TermsFormatError,
} from '../src/terms.js';
import { agent, DOMAIN, sign, terms } from './helpers.js';

describe('terms signing', () => {
  it('round-trips through JSON and recovers the signer', async () => {
    const signed = await sign(terms());
    const json = JSON.parse(JSON.stringify(serializeSignedTerms(signed)));
    const parsed = parseSignedTerms(json);
    expect(parsed.terms).toEqual(signed.terms);
    expect(await recoverTermsSigner(DOMAIN, parsed)).toBe(agent.address);
  });

  it('a signature for one registry does not verify for another', async () => {
    const signed = await sign(terms());
    const other = { ...DOMAIN, verifyingContract: '0x00000000000000000000000000000000000000bb' as const };
    expect(await recoverTermsSigner(other, signed)).not.toBe(agent.address);
  });

  it('changing any field changes the recovered signer', async () => {
    const signed = await sign(terms());
    const tampered = { ...signed, terms: { ...signed.terms, amountCents: signed.terms.amountCents + 1n } };
    expect(await recoverTermsSigner(DOMAIN, tampered)).not.toBe(agent.address);
  });
});

describe('parseSignedTerms rejects malformed input', () => {
  const good = async () =>
    serializeSignedTerms(await sign(terms())) as { terms: Record<string, unknown>; signature: string };

  const bad: Array<[string, (b: { terms: Record<string, unknown>; signature: string }) => unknown]> = [
    ['not an object', () => 'hello'],
    ['short signature', (b) => ({ ...b, signature: '0x1234' })],
    ['bad address', (b) => ({ ...b, terms: { ...b.terms, payTo: '0xnope' } })],
    ['zero amount', (b) => ({ ...b, terms: { ...b.terms, amountCents: '0' } })],
    ['negative amount', (b) => ({ ...b, terms: { ...b.terms, amountCents: '-5' } })],
    ['decimal amount', (b) => ({ ...b, terms: { ...b.terms, amountCents: '12.5' } })],
    ['huge amount', (b) => ({ ...b, terms: { ...b.terms, amountCents: '100000001' } })],
    ['invoice id with spaces', (b) => ({ ...b, terms: { ...b.terms, invoiceId: 'INV 1' } })],
    ['invoice id with markup', (b) => ({ ...b, terms: { ...b.terms, invoiceId: '<script>' } })],
    ['long memo', (b) => ({ ...b, terms: { ...b.terms, memo: 'x'.repeat(281) } })],
    ['expiry before issue', (b) => ({ ...b, terms: { ...b.terms, expiresAt: b.terms.issuedAt } })],
    ['chainId as float', (b) => ({ ...b, terms: { ...b.terms, chainId: 1.5 } })],
  ];

  for (const [name, mutate] of bad) {
    it(name, async () => {
      const input = mutate(await good());
      expect(() => parseSignedTerms(input)).toThrow(TermsFormatError);
    });
  }
});

describe('amount helpers', () => {
  it('formats cents as USD', () => {
    expect(centsToUsd(12345n)).toBe('123.45');
    expect(centsToUsd(5n)).toBe('0.05');
    expect(centsToUsd(10n)).toBe('0.10');
  });
  it('converts cents to 6-decimal token units', () => {
    expect(centsToTokenRaw(10n, 6)).toBe(100_000n);
    expect(centsToTokenRaw(12000n, 6)).toBe(120_000_000n);
  });
});
