import { describe, expect, it } from 'vitest';
import { evaluateTerms, firstRefusal } from '../src/rules.js';
import { recoverTermsSigner } from '../src/terms.js';
import type { Terms, VendorRecord } from '../src/types.js';
import {
  ATTACKER_PAYOUT,
  agent,
  DOMAIN,
  NOW,
  owner,
  PAYOUT,
  POLICY,
  sign,
  stranger,
  terms,
  USDC_133,
  USDT_133,
  vendorRecord,
} from './helpers.js';

async function judge(
  t: Terms,
  opts: { by?: typeof agent; vendor?: VendorRecord | null; seen?: boolean } = {},
) {
  const signed = await sign(t, opts.by ?? agent);
  const signer = await recoverTermsSigner(DOMAIN, signed);
  return evaluateTerms({
    terms: t,
    signer,
    vendor: opts.vendor === undefined ? vendorRecord() : opts.vendor,
    policy: POLICY,
    alreadySeen: opts.seen ?? false,
    now: NOW,
  });
}

describe('evaluateTerms: genuine invoices', () => {
  it('passes an invoice signed by the vendor agent and returns the registry route', async () => {
    const v = await judge(terms());
    expect(v.ok).toBe(true);
    expect(v.checks.every((c) => c.ok)).toBe(true);
    expect(v.route).toEqual({ chainId: 133, token: USDC_133, payTo: PAYOUT });
  });

  it('passes an invoice signed by the vendor owner', async () => {
    const v = await judge(terms(), { by: owner });
    expect(v.ok).toBe(true);
  });

  it('accepts addresses in any letter case', async () => {
    const v = await judge(terms({ payTo: PAYOUT.toLowerCase() as typeof PAYOUT }));
    expect(v.ok).toBe(true);
  });
});

describe('evaluateTerms: each attack is refused by its rule', () => {
  const cases: Array<[string, () => Promise<ReturnType<typeof evaluateTerms>>, string]> = [
    ['R1 swapped payout address', () => judge(terms({ payTo: ATTACKER_PAYOUT })), 'R1'],
    ['R2 real address on another chain', () => judge(terms({ chainId: 84532 })), 'R2'],
    ['R3 a token the vendor does not accept', () => judge(terms({ token: USDT_133 })), 'R3'],
    [
      'R4 an address change that is still waiting',
      () =>
        judge(terms({ payTo: ATTACKER_PAYOUT }), {
          vendor: vendorRecord({
            pending: {
              routes: [{ chainId: 133, token: USDC_133, payTo: ATTACKER_PAYOUT }],
              eta: NOW + 70 * 3600,
            },
          }),
        }),
      'R4',
    ],
    ['R5 a replayed invoice', () => judge(terms(), { seen: true }), 'R5'],
    ['R6 an amount over the vendor limit', () => judge(terms({ amountCents: 500_01n })), 'R6'],
    ['R7 expired terms', () => judge(terms({ expiresAt: NOW - 1 })), 'R7'],
    ['R7 terms dated in the future', () => judge(terms({ issuedAt: NOW + 3600 })), 'R7'],
    ['R8 signed by an impersonator', () => judge(terms(), { by: stranger }), 'R8'],
    [
      'R10 a vendor not on the approved list',
      () => judge(terms({ vendor: stranger.address }), { by: stranger }),
      'R10',
    ],
    ['R10 terms addressed to another payer', () => judge(terms({ payer: 'someone-else' })), 'R10'],
    ['R10 vendor not registered on chain', () => judge(terms(), { vendor: null }), 'R10'],
  ];

  for (const [name, run, rule] of cases) {
    it(name, async () => {
      const v = await run();
      expect(v.ok).toBe(false);
      expect(v.route).toBeNull();
      expect(v.checks.some((c) => !c.ok && c.rule === rule)).toBe(true);
    });
  }

  it('reports every failed reason, not just the first', async () => {
    const v = await judge(terms({ payTo: ATTACKER_PAYOUT, amountCents: 999_00n, expiresAt: NOW - 1 }), {
      by: stranger,
    });
    const rules = v.checks.filter((c) => !c.ok).map((c) => c.rule);
    expect(rules).toEqual(expect.arrayContaining(['R1', 'R6', 'R7', 'R8']));
    expect(firstRefusal(v)?.ok).toBe(false);
  });

  it('refuses the pending address even after the vendor agent signs it', async () => {
    const pendingVendor = vendorRecord({
      pending: { routes: [{ chainId: 133, token: USDC_133, payTo: ATTACKER_PAYOUT }], eta: NOW + 3600 },
    });
    const v = await judge(terms({ payTo: ATTACKER_PAYOUT }), { vendor: pendingVendor, by: owner });
    expect(v.ok).toBe(false);
    expect(firstRefusal(v)?.message).toContain('still waiting');
  });

  it('still pays the old registered address while a change is pending', async () => {
    const pendingVendor = vendorRecord({
      pending: { routes: [{ chainId: 133, token: USDC_133, payTo: ATTACKER_PAYOUT }], eta: NOW + 3600 },
    });
    const v = await judge(terms(), { vendor: pendingVendor });
    expect(v.ok).toBe(true);
    expect(v.route?.payTo).toBe(PAYOUT);
  });
});
