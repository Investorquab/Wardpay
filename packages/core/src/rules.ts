import { type Address, isAddressEqual } from 'viem';
import type { Check, PayerPolicy, Route, Terms, VendorRecord, Verdict } from './types.js';

export interface EvaluateInput {
  terms: Terms;
  /** Address recovered from the terms signature (see recoverTermsSigner). */
  signer: Address;
  /** The vendor as the registry reports it now, or null if the owner address isn't registered. */
  vendor: VendorRecord | null;
  policy: PayerPolicy;
  /** True if this payer already has (vendor, invoiceId) on file, paid or not. */
  alreadySeen: boolean;
  /** Unix seconds. */
  now: number;
}

/** Terms issued further than this in the future are refused (clock skew allowance). */
export const MAX_FUTURE_SKEW_SECONDS = 300;

const same = (a: Address, b: Address) => isAddressEqual(a, b);
const sameRoute = (r: Route, t: Pick<Terms, 'chainId' | 'token' | 'payTo'>) =>
  r.chainId === t.chainId && same(r.token, t.token) && same(r.payTo, t.payTo);

const short = (a: Address) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function hoursUntil(eta: number, now: number): string {
  const h = Math.max(0, Math.ceil((eta - now) / 3600));
  return `${h} h`;
}

/**
 * Decide whether an invoice may be paid. Every check runs so the payer sees every reason,
 * and a single failed check refuses the invoice: a refusal always wins.
 * When the invoice passes, the returned route is the registry's, never the invoice's own fields.
 */
export function evaluateTerms(input: EvaluateInput): Verdict {
  const { terms, signer, vendor, policy, alreadySeen, now } = input;
  const checks: Check[] = [];
  const pass = (code: Check['code'], message: string) => checks.push({ code, ok: true, message });
  const fail = (code: Check['code'], rule: Check['rule'], message: string) =>
    checks.push({ code, ok: false, rule, message });

  const known = policy.vendors.find((v) => same(v.owner, terms.vendor));
  if (known) pass('KNOWN_VENDOR', 'Vendor is on your approved vendor list.');
  else fail('KNOWN_VENDOR', 'R10', `Vendor ${short(terms.vendor)} is not on your approved vendor list.`);

  if (vendor && same(vendor.owner, terms.vendor))
    pass('VENDOR_REGISTERED', `${vendor.name} is registered on chain.`);
  else fail('VENDOR_REGISTERED', 'R10', `No vendor is registered on chain for ${short(terms.vendor)}.`);

  if (terms.payer === policy.payerId) pass('PAYER', 'Invoice is addressed to you.');
  else fail('PAYER', 'R10', `Invoice is addressed to "${terms.payer}", not to you.`);

  const signerOk = vendor !== null && (same(signer, vendor.owner) || same(signer, vendor.agent));
  if (signerOk) {
    pass(
      'SIGNATURE',
      same(signer, vendor.owner)
        ? 'Signed by the vendor’s owner key.'
        : 'Signed by the vendor’s registered agent key.',
    );
  } else {
    fail(
      'SIGNATURE',
      'R8',
      `Signed by ${short(signer)}, which is neither the vendor’s owner nor its registered agent.`,
    );
  }

  if (terms.expiresAt <= now) fail('NOT_EXPIRED', 'R7', 'These terms have expired.');
  else if (terms.issuedAt > now + MAX_FUTURE_SKEW_SECONDS)
    fail('NOT_EXPIRED', 'R7', 'These terms are dated in the future.');
  else pass('NOT_EXPIRED', 'Terms are current.');

  if (alreadySeen)
    fail('NOT_DUPLICATE', 'R5', `Invoice ${terms.invoiceId} from this vendor is already on file.`);
  else pass('NOT_DUPLICATE', 'First time this invoice is seen.');

  if (known && terms.amountCents > known.maxInvoiceCents) {
    fail('WITHIN_LIMIT', 'R6', 'Amount is over the limit you set for this vendor.');
  } else if (known) {
    pass('WITHIN_LIMIT', 'Amount is within the limit you set for this vendor.');
  } else {
    fail('WITHIN_LIMIT', 'R6', 'No limit is set for this vendor.');
  }

  let route: Route | null = null;
  if (!vendor) {
    fail('PAYEE_ROUTE', 'R1', 'There is no registered payout address to compare with.');
  } else {
    const match = vendor.routes.find((r) => sameRoute(r, terms));
    if (match) {
      route = match;
      pass(
        'PAYEE_ROUTE',
        `Pays ${short(match.payTo)}, the vendor’s registered address for this chain and token.`,
      );
    } else if (vendor.pending?.routes.some((r) => sameRoute(r, terms))) {
      fail(
        'PAYEE_ROUTE',
        'R4',
        `Pays ${short(terms.payTo)}, an address change that is still waiting: it can't be used for another ${hoursUntil(vendor.pending.eta, now)}.`,
      );
    } else if (!vendor.routes.some((r) => r.chainId === terms.chainId)) {
      fail('PAYEE_ROUTE', 'R2', `The vendor has no registered payout on chain ${terms.chainId}.`);
    } else if (!vendor.routes.some((r) => r.chainId === terms.chainId && same(r.token, terms.token))) {
      fail(
        'PAYEE_ROUTE',
        'R3',
        `The vendor doesn't accept token ${short(terms.token)} on chain ${terms.chainId}.`,
      );
    } else {
      const registered = vendor.routes.find((r) => r.chainId === terms.chainId && same(r.token, terms.token));
      fail(
        'PAYEE_ROUTE',
        'R1',
        `Asks to pay ${short(terms.payTo)}, but the vendor’s registered address is ${registered ? short(registered.payTo) : 'different'}.`,
      );
    }
  }

  const ok = checks.every((c) => c.ok);
  return { ok, checks, route: ok ? route : null };
}

/** The first failed check, for one-line summaries. */
export function firstRefusal(verdict: Verdict): Check | undefined {
  return verdict.checks.find((c) => !c.ok);
}
