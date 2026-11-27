// Pays real demo invoices end to end through the running Wardpay, as an agent would:
// the vendor agent signs terms, Wardpay checks them, the payer wallet signs HSP's EIP-3009
// authorization, HSP settles, Wardpay confirms on chain. Testnet only; run as root on the server:
//   node deploy/live-pay.mjs <count> <amountUsd>      e.g. node deploy/live-pay.mjs 10 0.10
// Each result is appended to /var/lib/wardpay/live-runs.jsonl (no keys in it).
import { appendFileSync } from 'node:fs';
import { APP_ENV, accounts, appUrl, chainFrom, core, EnvFile, viem, WALLETS_ENV } from './lib.mjs';

const count = Number(process.argv[2] ?? '1');
const amountUsd = process.argv[3] ?? '0.10';
const LOG = process.env.WARDPAY_RUN_LOG ?? '/var/lib/wardpay/live-runs.jsonl';
const app = new EnvFile(APP_ENV);
const wallets = new EnvFile(WALLETS_ENV, 0o600);
const { chain, rpc } = chainFrom(app);
const pub = viem.createPublicClient({ chain, transport: viem.http(rpc) });
const base = appUrl();

const payer = accounts.privateKeyToAccount(wallets.get('PAYER_KEY'));
const agent = accounts.privateKeyToAccount(app.get('DEMO_VENDOR_AGENT_KEY'));
const owner = viem.getAddress(app.get('DEMO_VENDOR_OWNER'));

async function api(path, body) {
  const res = await fetch(
    `${base}${path}`,
    body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 422) throw new Error(`${path}: ${json.error ?? res.status}`);
  return json;
}

const cfg = await api('/api/config');
console.log(`Wardpay ${base}: HSP_MODE=${cfg.hspMode}, merchant ${cfg.merchantName}, payer ${payer.address}`);
const vendor = await core.readVendor(pub, cfg.registryAddress, owner);
const route = vendor?.routes.find(
  (r) => r.chainId === cfg.payChainId && r.token.toLowerCase() === cfg.payToken.toLowerCase(),
);
if (!route)
  throw new Error(
    'The demo vendor has no payout route for the pay token: run testnet-setup.mjs register-vendor.',
  );

let ok = 0;
for (let i = 0; i < count; i++) {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const terms = {
    vendor: owner,
    invoiceId: `LIVE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    payer: cfg.payerId,
    amountCents: BigInt(Math.round(Number(amountUsd) * 100)),
    chainId: cfg.payChainId,
    token: viem.getAddress(cfg.payToken),
    payTo: route.payTo,
    issuedAt: now - 5,
    expiresAt: now + 3600,
    memo: 'Live payment run',
  };
  const signature = await agent.signTypedData(
    core.termsTypedData({ chainId: cfg.registryChainId, verifyingContract: cfg.registryAddress }, terms),
  );
  const record = {
    at: new Date().toISOString(),
    invoiceId: terms.invoiceId,
    amountUsd,
    hspMode: cfg.hspMode,
  };
  try {
    const intake = await api('/api/terms', core.serializeSignedTerms({ terms, signature }));
    if (!intake.invoice?.ok) throw new Error(`refused at intake: ${intake.invoice?.refusal?.message}`);
    const start = await api('/api/pay/start', { invoiceId: intake.invoice.id, payer: payer.address });
    const s = start.signable;
    const sig = await payer.signTypedData({
      domain: s.domain,
      types: { TransferWithAuthorization: s.types.TransferWithAuthorization },
      primaryType: 'TransferWithAuthorization',
      message: {
        ...s.message,
        value: BigInt(s.message.value),
        validAfter: BigInt(s.message.validAfter),
        validBefore: BigInt(s.message.validBefore),
      },
    });
    let p = (await api('/api/pay/finish', { paymentId: start.paymentId, signature: sig })).payment;
    while (
      !['payment-safe', 'payment-finalized', 'payment-failed'].includes(p.status) &&
      Date.now() - started < 300_000
    ) {
      await new Promise((r) => setTimeout(r, 3000));
      p = (await api(`/api/pay/status?paymentId=${start.paymentId}`)).payment;
    }
    Object.assign(record, {
      status: p.status,
      paymentRequestId: p.paymentRequestId,
      txHash: p.txHash,
      onchainVerified: p.onchainVerified,
      attributionVerified: p.attributionVerified,
      seconds: Math.round((Date.now() - started) / 1000),
    });
    if (p.status === 'payment-safe' || p.status === 'payment-finalized') ok++;
  } catch (e) {
    record.error = e instanceof Error ? e.message : String(e);
  }
  appendFileSync(LOG, `${JSON.stringify(record)}\n`, { mode: 0o640 });
  console.log(
    `${i + 1}/${count} ${record.invoiceId}: ${record.status ?? 'error'} ${record.txHash ?? record.error ?? ''} (${record.seconds ?? '-'} s)`,
  );
}
console.log(`\n${ok}/${count} reached payment-safe. Log: ${LOG}`);
