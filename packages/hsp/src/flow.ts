import {
  type ApprovedPayment,
  centsToTokenRaw,
  centsToUsd,
  checkPreparedPayment,
  type SignableTransfer,
} from '@wardpay/core';
import { type Address, getAddress, type Hex, isAddress, isAddressEqual, recoverTypedDataAddress } from 'viem';
import { type HspClient, HspToolError } from './client.js';
import type { ChainConfig, ChainNetwork, ChainToken } from './schema.js';

/** What Wardpay asks HSP to do for one approved invoice. Every address here comes from the registry. */
export interface PaymentPlan {
  /** The team's HSP reporting name: HSP attributes the payment to it. */
  merchantName: string;
  vendorName: string;
  invoiceId: string;
  /** CartMandate contents.id. */
  orderId: string;
  /** CartMandate details.id; becomes HSP's payment_request_id and must be unique. */
  paymentRequestId: string;
  amountCents: bigint;
  chainId: number;
  tokenAddress: Address;
  /** The vendor's registered payout address (never the invoice's own field). */
  payTo: Address;
  /** The payer's connected wallet. */
  payer: Address;
  memo: string;
  /** The most the payer accepts above the invoice amount (network fee), in cents. */
  maxFeeCents: bigint;
  /**
   * Token facts Wardpay pinned itself (decimals and signing domain). HSP's description must match
   * them: a gateway that lies about decimals would otherwise inflate what the payer signs.
   */
  token: { decimals: number; name: string; version: string };
}

export interface PreparedFromHsp {
  eip712: unknown;
  cart_hash: string;
  token_total_raw: string;
  quote_expires_at: string;
  payment_payload: Record<string, unknown>;
  payment_mandate_contents: Record<string, unknown>;
}

export interface StartedPayment {
  flowId: string;
  paymentRequestId: string;
  paymentUrl: string;
  network: string;
  token: ChainToken;
  prepared: PreparedFromHsp;
  /** Exactly what the payer's wallet signs, rebuilt from checked fields. */
  signable: SignableTransfer;
  totalRaw: bigint;
}

export class PaymentMismatchError extends Error {
  readonly code = 'payment_mismatch';
  constructor(message: string) {
    super(message);
    this.name = 'PaymentMismatchError';
  }
}

const str = (o: Record<string, unknown>, key: string, tool: string): string => {
  const v = o[key];
  if (typeof v !== 'string' || v.length === 0) throw new HspToolError(tool, `missing ${key}`);
  return v;
};
const objOf = (o: Record<string, unknown>, key: string, tool: string): Record<string, unknown> => {
  const v = o[key];
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HspToolError(tool, `missing ${key}`);
  return v as Record<string, unknown>;
};
const sameAddr = (a: unknown, b: Address) =>
  typeof a === 'string' && isAddress(a, { strict: false }) && isAddressEqual(a, b);

export function findToken(
  config: ChainConfig,
  chainId: number,
  address: Address,
): { token: ChainToken; network: ChainNetwork } {
  const token = (config.tokens ?? []).find((t) => t.chain_id === chainId && sameAddr(t.address, address));
  const network = (config.networks ?? []).find((n) => n.chain_id === chainId);
  if (!token || !network)
    throw new PaymentMismatchError(`HSP does not offer token ${address} on chain ${chainId}.`);
  if (token.payment_protocol !== 'eip3009') {
    throw new PaymentMismatchError(
      `Wardpay pays with EIP-3009 tokens (USDC); ${token.symbol} uses ${token.payment_protocol}.`,
    );
  }
  return { token, network };
}

/** The CartMandate Wardpay sends to create_order. pay_to is passed separately, as HSP requires. */
export function buildCartMandate(plan: PaymentPlan, network: ChainNetwork, token: ChainToken, now: Date) {
  const usd = centsToUsd(plan.amountCents);
  const expiry = new Date(now.getTime() + 2 * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return {
    contents: {
      id: plan.orderId,
      user_cart_confirmation_required: true,
      merchant_name: plan.merchantName,
      cart_expiry: expiry,
      payment_request: {
        method_data: [
          {
            supported_methods: 'https://www.x402.org/',
            data: {
              x402Version: 2,
              network: network.name,
              chain_id: network.chain_id,
              contract_address: token.address,
              pay_to: plan.payTo,
              coin: token.symbol,
            },
          },
        ],
        details: {
          id: plan.paymentRequestId,
          display_items: [
            { label: `${plan.vendorName} · ${plan.invoiceId}`, amount: { currency: 'USD', value: usd } },
          ],
          total: { label: 'Total', amount: { currency: 'USD', value: usd } },
        },
      },
    },
  };
}

/**
 * Create the HSP order, read it back, and prepare the payment. Nothing HSP returns is trusted
 * until it matches the plan: the order's pay_to, the prepared pay_to and payer, then the typed
 * data itself (rule R9). Only then is anything shown to the payer to sign.
 */
export async function startPayment(
  hsp: HspClient,
  plan: PaymentPlan,
  now = new Date(),
): Promise<StartedPayment> {
  const config = (await hsp.callTool('get_chain_config', {})) as unknown as ChainConfig;
  const { token, network } = findToken(config, plan.chainId, plan.tokenAddress);
  if (
    token.decimals !== plan.token.decimals ||
    token.name !== plan.token.name ||
    token.version !== plan.token.version
  ) {
    throw new PaymentMismatchError(
      `HSP describes ${token.symbol} as ${token.decimals} decimals, "${token.name}" v${token.version}; Wardpay expects ${plan.token.decimals}, "${plan.token.name}" v${plan.token.version}.`,
    );
  }

  const created = await hsp.callTool('create_order', {
    merchant_name: plan.merchantName,
    pay_to: plan.payTo,
    cart_mandate: buildCartMandate(plan, network, token, now),
  });
  const flowId = str(created, 'flow_id', 'create_order');
  const paymentRequestId = str(created, 'payment_request_id', 'create_order');
  const paymentUrl = typeof created.payment_url === 'string' ? created.payment_url : '';
  if (paymentRequestId !== plan.paymentRequestId) {
    throw new PaymentMismatchError('HSP returned a different payment_request_id than the one Wardpay sent.');
  }

  const order = await hsp.callTool('get_order', { flow_id: flowId });
  const methods = Array.isArray(order.method_data)
    ? (order.method_data as Array<Record<string, unknown>>)
    : [];
  const method = methods[0]?.data as Record<string, unknown> | undefined;
  const methodData = method ?? (methods[0] as Record<string, unknown> | undefined);
  if (!methodData || !sameAddr(methodData.pay_to, plan.payTo)) {
    throw new PaymentMismatchError('The order HSP stored pays a different address than the registry’s.');
  }

  const prep = await hsp.callTool('prepare_payment', {
    flow_id: flowId,
    payer: plan.payer,
    protocol: 'eip3009',
  });
  if (!sameAddr(prep.pay_to, plan.payTo))
    throw new PaymentMismatchError('HSP prepared the payment to a different address.');
  if (!sameAddr(prep.payer, plan.payer))
    throw new PaymentMismatchError('HSP prepared the payment from a different payer.');

  // Amounts and the signing domain come from Wardpay's pinned token facts, never from HSP.
  const amountRaw = centsToTokenRaw(plan.amountCents, plan.token.decimals);
  const approved: ApprovedPayment = {
    chainId: plan.chainId,
    token: {
      address: getAddress(plan.tokenAddress),
      name: plan.token.name,
      version: plan.token.version,
      decimals: plan.token.decimals,
    },
    payer: plan.payer,
    payTo: plan.payTo,
    amountRaw,
    maxFeeRaw: centsToTokenRaw(plan.maxFeeCents, plan.token.decimals),
  };
  const checked = checkPreparedPayment(
    { eip712: prep.eip712, token_total_raw: prep.token_total_raw },
    approved,
    Math.floor(now.getTime() / 1000),
  );
  if (!checked.ok) throw new PaymentMismatchError(checked.reason);

  return {
    flowId,
    paymentRequestId,
    paymentUrl,
    network: network.name,
    token,
    totalRaw: checked.totalRaw,
    signable: checked.signable,
    prepared: {
      eip712: prep.eip712,
      cart_hash: str(prep, 'cart_hash', 'prepare_payment'),
      token_total_raw: str(prep, 'token_total_raw', 'prepare_payment'),
      quote_expires_at: str(prep, 'quote_expires_at', 'prepare_payment'),
      payment_payload: objOf(prep, 'payment_payload', 'prepare_payment'),
      payment_mandate_contents: objOf(prep, 'payment_mandate_contents', 'prepare_payment'),
    },
  };
}

/**
 * The payer signed `started.signable` in their wallet. Check the signature really is the payer's
 * for exactly that data, then let HSP finalize and submit it.
 */
export async function finishPayment(
  hsp: HspClient,
  started: Pick<StartedPayment, 'signable' | 'prepared'>,
  signature: Hex,
): Promise<{ paymentHash: string; submitted: unknown }> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature))
    throw new PaymentMismatchError('The signature is not 65 bytes.');
  const signer = await recoverTypedDataAddress({ ...started.signable, signature });
  if (!isAddressEqual(signer, started.signable.message.from)) {
    throw new PaymentMismatchError('The signature is not from the payer’s wallet.');
  }
  if (Date.parse(started.prepared.quote_expires_at) <= Date.now()) {
    throw new PaymentMismatchError('HSP’s 5-minute price lock has expired. Start the payment again.');
  }
  const finalized = await hsp.callTool('finalize_payment', {
    signature,
    payment_payload: started.prepared.payment_payload,
    payment_mandate_contents: started.prepared.payment_mandate_contents,
    cart_hash: started.prepared.cart_hash,
  });
  const mandateJson = str(finalized, 'payment_mandate_json', 'finalize_payment');
  const submitted = await hsp.callTool('submit_payment', { payment_mandate_json: mandateJson });
  return { paymentHash: str(finalized, 'payment_hash', 'finalize_payment'), submitted: submitted.data };
}

export const SUCCESS_STATUSES = ['payment-safe', 'payment-finalized'] as const;
export const FAILED_STATUSES = ['payment-failed'] as const;

export interface PaymentStatus {
  status: string;
  attributionVerified: boolean;
  txHash: Hex | null;
  statusReason: string;
  payTo: string | null;
  payer: string | null;
  amount: string | null;
}

export async function queryPayment(
  hsp: HspClient,
  paymentRequestId: string,
  merchantName: string,
): Promise<PaymentStatus> {
  const r = await hsp.callTool('query_payment', {
    payment_request_id: paymentRequestId,
    expected_merchant_name: merchantName,
  });
  const p = (r.payment && typeof r.payment === 'object' ? r.payment : {}) as Record<string, unknown>;
  const tx =
    typeof p.tx_signature === 'string' && /^0x[0-9a-fA-F]{64}$/.test(p.tx_signature)
      ? (p.tx_signature as Hex)
      : null;
  return {
    status: typeof r.status === 'string' ? r.status : 'unknown',
    attributionVerified: r.attribution_verified === true,
    txHash: tx,
    statusReason: typeof p.status_reason === 'string' ? p.status_reason : '',
    payTo: typeof p.to_pay_address === 'string' ? p.to_pay_address : null,
    payer: typeof p.payer_address === 'string' ? p.payer_address : null,
    amount: typeof p.amount === 'string' ? p.amount : null,
  };
}
