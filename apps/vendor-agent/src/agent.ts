import {
  isPayableOnChain,
  readVendor,
  serializeSignedTerms,
  type Terms,
  termsTypedData,
} from '@wardpay/core';
import {
  type Address,
  createPublicClient,
  getAddress,
  type Hex,
  http,
  isAddress,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/** What a Wardpay server publishes at /api/config (the part the agent needs). */
export interface PayerConfig {
  registryChainId: number;
  registryAddress: Address | null;
  rpcUrl?: string;
  payChainId: number;
  payToken: Address;
  payerId: string;
  payerName: string;
}

export interface AgentEnv {
  wardpayUrl: string;
  owner: Address;
  agentKey: Hex;
  /** The customer's payer ID (shown in their Wardpay). Default: the server's own company. */
  customer?: string;
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): AgentEnv {
  const url = env.WARDPAY_URL?.trim();
  const owner = env.VENDOR_OWNER?.trim();
  const key = env.VENDOR_AGENT_KEY?.trim();
  if (!url) throw new Error('Set WARDPAY_URL to your customer’s Wardpay address.');
  if (!owner || !isAddress(owner, { strict: false }))
    throw new Error('Set VENDOR_OWNER to your registered owner address.');
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key))
    throw new Error('Set VENDOR_AGENT_KEY to your billing agent key (0x + 64 hex).');
  const customer = env.WARDPAY_CUSTOMER?.trim();
  return {
    wardpayUrl: url.replace(/\/$/, ''),
    owner: getAddress(owner),
    agentKey: key as Hex,
    ...(customer ? { customer } : {}),
  };
}

/** "120", "120.5" or "120.50" → 12050n cents. */
export function parseUsd(value: string): bigint {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) throw new Error(`"${value}" is not a USD amount like 120.00`);
  const cents = BigInt(m[1] ?? '0') * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  if (cents <= 0n) throw new Error('amount must be more than 0');
  return cents;
}

export interface InvoiceInput {
  invoiceId: string;
  amountUsd: string;
  memo: string;
  expiresInDays?: number;
  /** The customer's payer ID; overrides WARDPAY_CUSTOMER and the server's own company. */
  customer?: string;
  /** Only for testing a customer's defences: pay somewhere other than the registered address. */
  payToOverride?: Address;
}

/**
 * Build and sign terms. By default the payout address is read from the PayeeRegistry, so the
 * agent itself never decides where money goes: it can only ask for the address the owner registered.
 */
export async function buildSignedTerms(
  env: AgentEnv,
  payer: PayerConfig,
  input: InvoiceInput,
  client: PublicClient,
  now = Math.floor(Date.now() / 1000),
) {
  if (!payer.registryAddress) throw new Error('This Wardpay server has no PayeeRegistry configured yet.');
  let payTo = input.payToOverride;
  if (!payTo) {
    const vendor = await readVendor(client, payer.registryAddress, env.owner);
    if (!vendor)
      throw new Error(
        `${env.owner} is not registered in the PayeeRegistry. Register at ${env.wardpayUrl}/vendor first.`,
      );
    const route = vendor.routes.find(
      (r) => r.chainId === payer.payChainId && r.token.toLowerCase() === payer.payToken.toLowerCase(),
    );
    if (!route)
      throw new Error(
        `You have no registered payout for chain ${payer.payChainId} and this customer’s token.`,
      );
    const ok = await isPayableOnChain(client, payer.registryAddress, env.owner, route);
    if (!ok) throw new Error('The registry does not confirm your payout right now.');
    payTo = route.payTo;
  }
  const terms: Terms = {
    vendor: env.owner,
    invoiceId: input.invoiceId,
    payer: input.customer ?? env.customer ?? payer.payerId,
    amountCents: parseUsd(input.amountUsd),
    chainId: payer.payChainId,
    token: getAddress(payer.payToken),
    payTo,
    issuedAt: now,
    expiresAt: now + Math.round((input.expiresInDays ?? 14) * 86_400),
    memo: input.memo,
  };
  const account = privateKeyToAccount(env.agentKey);
  const signature = await account.signTypedData(
    termsTypedData({ chainId: payer.registryChainId, verifyingContract: payer.registryAddress }, terms),
  );
  return { terms, signature, body: serializeSignedTerms({ terms, signature }) };
}

export interface SendResult {
  status: number;
  accepted: boolean;
  invoice: {
    id: string;
    invoiceId: string;
    status: string;
    refusal: { rule?: string; message: string } | null;
  } | null;
  error?: string;
}

export class VendorAgent {
  constructor(
    private readonly env: AgentEnv,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly clientFor: (cfg: PayerConfig) => PublicClient = (cfg) =>
      createPublicClient({ transport: http(cfg.rpcUrl ?? 'https://testnet.hsk.xyz') }) as PublicClient,
  ) {}

  async payerConfig(): Promise<PayerConfig> {
    const res = await this.fetchImpl(`${this.env.wardpayUrl}/api/config`);
    if (!res.ok) throw new Error(`Could not read ${this.env.wardpayUrl}/api/config (${res.status})`);
    return (await res.json()) as PayerConfig;
  }

  /** Sign and send one invoice. Returns Wardpay's verdict. */
  async send(input: InvoiceInput): Promise<SendResult> {
    const cfg = await this.payerConfig();
    const { body } = await buildSignedTerms(this.env, cfg, input, this.clientFor(cfg));
    const res = await this.fetchImpl(`${this.env.wardpayUrl}/api/terms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { invoice?: SendResult['invoice']; error?: string };
    return {
      status: res.status,
      accepted: res.status === 201,
      invoice: json.invoice ?? null,
      ...(json.error ? { error: json.error } : {}),
    };
  }

  /** Where an invoice stands now (ready, paying, paid, refused). */
  async check(id: string) {
    const res = await this.fetchImpl(`${this.env.wardpayUrl}/api/invoices/${encodeURIComponent(id)}`);
    const json = (await res.json().catch(() => ({}))) as { invoice?: unknown; error?: string };
    if (!res.ok) throw new Error(json.error ?? `Wardpay answered ${res.status}`);
    return json.invoice;
  }
}

export interface SetupCheck {
  ok: boolean;
  label: string;
  fix?: string;
}

/**
 * Check the whole setup the way the customer's Wardpay will: the server answers, you're registered,
 * your agent key is the registered one, and you have a payout for the customer's chain and token.
 */
export async function checkSetup(
  env: AgentEnv,
  fetchImpl: typeof fetch = fetch,
  clientFor: (cfg: PayerConfig) => PublicClient = (cfg) =>
    createPublicClient({ transport: http(cfg.rpcUrl ?? 'https://testnet.hsk.xyz') }) as PublicClient,
): Promise<SetupCheck[]> {
  const checks: SetupCheck[] = [];
  const agentAddress = privateKeyToAccount(env.agentKey).address;
  let cfg: PayerConfig;
  try {
    const res = await fetchImpl(`${env.wardpayUrl}/api/config`);
    if (!res.ok) throw new Error(String(res.status));
    cfg = (await res.json()) as PayerConfig;
    checks.push({ ok: true, label: `Wardpay at ${env.wardpayUrl} answers` });
  } catch {
    checks.push({
      ok: false,
      label: `Wardpay at ${env.wardpayUrl} does not answer`,
      fix: 'Check WARDPAY_URL: it is the address of your customer’s Wardpay, for example https://pay.example.com.',
    });
    return checks;
  }
  if (!cfg.registryAddress) {
    checks.push({ ok: false, label: 'That Wardpay has no payee registry yet', fix: 'Ask your customer.' });
    return checks;
  }
  const client = clientFor(cfg);
  const vendor = await readVendor(client, cfg.registryAddress, env.owner).catch(() => null);
  if (!vendor) {
    checks.push({
      ok: false,
      label: `${env.owner} is not registered in the payee registry`,
      fix: `Open ${env.wardpayUrl}/vendor with your owner wallet and register, with ${agentAddress} as the billing agent.`,
    });
    return checks;
  }
  checks.push({ ok: true, label: `Registered as “${vendor.name}”` });
  const agentOk = vendor.agent.toLowerCase() === agentAddress.toLowerCase();
  checks.push(
    agentOk
      ? { ok: true, label: `This agent (${agentAddress}) is your registered billing agent` }
      : {
          ok: false,
          label: `This agent (${agentAddress}) is not your registered billing agent (${vendor.agent})`,
          fix: `On ${env.wardpayUrl}/vendor, use “Replace agent” to set ${agentAddress}, or use the matching key.`,
        },
  );
  const route = vendor.routes.find(
    (r) => r.chainId === cfg.payChainId && r.token.toLowerCase() === cfg.payToken.toLowerCase(),
  );
  checks.push(
    route
      ? { ok: true, label: `You get paid at ${route.payTo} on chain ${cfg.payChainId}` }
      : {
          ok: false,
          label: `You have no payout address for this customer’s chain (${cfg.payChainId}) and token`,
          fix: `On ${env.wardpayUrl}/vendor, propose a payout for chain ${cfg.payChainId}. It counts after 72 hours.`,
        },
  );
  const customer = env.customer ?? cfg.payerId;
  checks.push({
    ok: true,
    label: env.customer
      ? `Bills go to customer “${customer}” (WARDPAY_CUSTOMER)`
      : `Bills go to “${customer}”, this server’s own company. Set WARDPAY_CUSTOMER or use --to for another.`,
  });
  return checks;
}
