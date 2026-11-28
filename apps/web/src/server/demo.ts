import { randomUUID } from 'node:crypto';
import { serializeSignedTerms, type Terms, type TermsDomain, termsTypedData } from '@wardpay/core';
import { MockHspClient, startPayment } from '@wardpay/hsp';
import { type Address, getAddress, type Hex } from 'viem';
import { generatePrivateKey, type PrivateKeyAccount, privateKeyToAccount } from 'viem/accounts';
import type { WardpayConfig } from './config';
import { UserError, type Wardpay } from './services';

/**
 * Demo mode (testnet only). The server holds three throwaway keys:
 *  - DEMO_VENDOR_AGENT_KEY: the billing agent of the demo vendor, registered in the PayeeRegistry.
 *  - DEMO_ATTACKER_KEY: an outsider who tries to impersonate the vendor.
 *  - DEMO_VENDOR_OWNER: the demo vendor's owner ADDRESS (its key stays with the developer).
 * Each attack builds terms the way an attacker would and sends them through the normal intake,
 * so the refusal comes from the same code a real invoice goes through.
 */
export const ATTACKS = [
  {
    id: 'genuine',
    title: 'A genuine invoice',
    blurb: 'Signed by the vendor’s agent, paying the registered address.',
  },
  {
    id: 'swapped',
    title: 'Swapped payout address',
    blurb: 'The vendor’s own agent key, hijacked, asks to pay a new address.',
  },
  {
    id: 'wrong-chain',
    title: 'Right address, wrong chain',
    blurb: 'Same address, but on a chain the vendor never registered.',
  },
  {
    id: 'impersonator',
    title: 'Impersonated vendor',
    blurb: 'Someone else signs terms in the vendor’s name.',
  },
  { id: 'replay', title: 'Replayed invoice', blurb: 'An invoice that was already sent, sent again.' },
  { id: 'inflated', title: 'Inflated amount', blurb: 'More than the limit you set for this vendor.' },
  { id: 'expired', title: 'Expired terms', blurb: 'An old invoice resent after it expired.' },
  {
    id: 'gateway',
    title: 'Tampered gateway',
    blurb: 'The payment gateway prepares a transfer to another address.',
  },
] as const;
export type AttackId = (typeof ATTACKS)[number]['id'];

export interface DemoKeys {
  agent: PrivateKeyAccount;
  attacker: PrivateKeyAccount;
  vendorOwner: Address;
}

export function demoKeys(): DemoKeys | null {
  const agent = process.env.DEMO_VENDOR_AGENT_KEY?.trim();
  const attacker = process.env.DEMO_ATTACKER_KEY?.trim();
  const owner = process.env.DEMO_VENDOR_OWNER?.trim();
  if (!agent || !attacker || !owner) return null;
  return {
    agent: privateKeyToAccount(agent as Hex),
    attacker: privateKeyToAccount(attacker as Hex),
    vendorOwner: getAddress(owner),
  };
}

/** A fresh address nobody controls: where a forged invoice tries to send the money. */
const attackerPayout = () => privateKeyToAccount(generatePrivateKey()).address;

export async function runAttack(
  wp: Wardpay,
  cfg: WardpayConfig,
  domain: TermsDomain,
  keys: DemoKeys,
  kind: AttackId,
  registeredPayTo: Address,
  payerId: string = cfg.payerId,
) {
  const now = Math.floor(Date.now() / 1000);
  const base: Terms = {
    vendor: keys.vendorOwner,
    invoiceId: `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID().slice(0, 4).toUpperCase()}`,
    payer: payerId,
    amountCents: 10n,
    chainId: cfg.payChainId,
    token: cfg.payToken,
    payTo: registeredPayTo,
    issuedAt: now - 30,
    expiresAt: now + 7 * 86_400,
    memo: 'Hosting, December (demo)',
  };
  const signWith = async (t: Terms, by: PrivateKeyAccount) =>
    JSON.parse(
      JSON.stringify(
        serializeSignedTerms({ terms: t, signature: await by.signTypedData(termsTypedData(domain, t)) }),
      ),
    );

  switch (kind) {
    case 'genuine':
      return { invoice: await wp.intake(await signWith(base, keys.agent), 'demo-attack') };
    case 'swapped':
      return {
        invoice: await wp.intake(
          await signWith(
            { ...base, payTo: attackerPayout(), memo: 'Please use our new account' },
            keys.agent,
          ),
          'demo-attack',
        ),
      };
    case 'wrong-chain':
      return {
        invoice: await wp.intake(await signWith({ ...base, chainId: 84532 }, keys.agent), 'demo-attack'),
      };
    case 'impersonator':
      return { invoice: await wp.intake(await signWith(base, keys.attacker), 'demo-attack') };
    case 'replay': {
      const first = await signWith(base, keys.agent);
      await wp.intake(first, 'demo-attack');
      return { invoice: await wp.intake(first, 'demo-attack') };
    }
    case 'inflated':
      return {
        invoice: await wp.intake(
          await signWith({ ...base, amountCents: 9_999_999n }, keys.agent),
          'demo-attack',
        ),
      };
    case 'expired':
      return {
        invoice: await wp.intake(
          await signWith({ ...base, issuedAt: now - 40 * 86_400, expiresAt: now - 10 * 86_400 }, keys.agent),
          'demo-attack',
        ),
      };
    case 'gateway': {
      // Only ever a simulated gateway: a separate mock that prepares the transfer to another address.
      const tampered = new MockHspClient({ tamper: { payTo: attackerPayout() } });
      try {
        await startPayment(tampered, {
          merchantName: cfg.merchantName,
          vendorName: 'Demo vendor',
          invoiceId: base.invoiceId,
          orderId: base.invoiceId,
          paymentRequestId: `wardpay-demo-${randomUUID()}`,
          amountCents: base.amountCents,
          chainId: cfg.payChainId,
          tokenAddress: cfg.payToken,
          payTo: registeredPayTo,
          payer: keys.attacker.address,
          memo: '',
          maxFeeCents: cfg.maxFeeCents,
          token: cfg.payTokenMeta ?? { decimals: 6, name: 'USD Coin', version: '2' },
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'PaymentMismatchError') {
          return { gateway: { refused: true, rule: 'R9', message: error.message } };
        }
        throw error;
      }
      throw new UserError('The tampered gateway was not caught. This should never happen.', 500);
    }
  }
}
