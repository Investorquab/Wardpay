// Testnet setup with throwaway wallets, run as root on the server. Keys go to a root-only file
// (/etc/wardpay/testnet-wallets.env, mode 600) and are never printed; only addresses are.
//
//   node deploy/testnet-setup.mjs wallets          create the wallets (once) and print what to fund
//   node deploy/testnet-setup.mjs status           balances and registry state
//   node deploy/testnet-setup.mjs deploy-registry  deploy PayeeRegistry from the payer wallet
//   node deploy/testnet-setup.mjs register-vendor  register the demo vendor and approve it in Wardpay
//
// After deploy-registry and register-vendor, restart the app: systemctl restart wardpay
import {
  APP_ENV,
  accounts,
  appUrl,
  chainFrom,
  core,
  EnvFile,
  ERC20,
  isKey,
  newKey,
  viem,
  WALLETS_ENV,
} from './lib.mjs';

const cmd = process.argv[2] ?? 'status';
const app = new EnvFile(APP_ENV, 0o640);
const wallets = new EnvFile(WALLETS_ENV, 0o600);
const { chain, rpc, id } = chainFrom(app);
const pub = viem.createPublicClient({ chain, transport: viem.http(rpc) });

function ensureWallets() {
  let changed = false;
  for (const k of ['PAYER_KEY', 'VENDOR_OWNER_KEY', 'VENDOR_PAYOUT_KEY']) {
    if (!isKey(wallets.get(k))) {
      wallets.set(k, newKey());
      changed = true;
    }
  }
  for (const k of ['DEMO_VENDOR_AGENT_KEY', 'DEMO_ATTACKER_KEY']) {
    if (!isKey(app.get(k))) {
      app.set(k, newKey());
      changed = true;
    }
  }
  if (changed) {
    wallets.save();
    app.save();
  }
}

const addr = (k, file = wallets) => accounts.privateKeyToAccount(file.get(k)).address;

async function balances() {
  const token = app.get('PAY_TOKEN') || '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6';
  const rows = [
    ['Payer (wallet A: deploys the registry, pays invoices)', addr('PAYER_KEY')],
    ['Vendor owner (wallet B: registers the demo vendor)', addr('VENDOR_OWNER_KEY')],
    ['Vendor payout (receives the demo payments)', addr('VENDOR_PAYOUT_KEY')],
  ];
  for (const [label, a] of rows) {
    const hsk = await pub.getBalance({ address: a });
    const usdc = await pub
      .readContract({ address: token, abi: ERC20, functionName: 'balanceOf', args: [a] })
      .catch(() => null);
    console.log(
      `${label}\n  ${a}\n  tHSK ${viem.formatEther(hsk)}   USDC ${usdc === null ? '?' : viem.formatUnits(usdc, 6)}`,
    );
  }
}

async function deployRegistry() {
  if (app.get('REGISTRY_ADDRESS')) {
    console.log(`REGISTRY_ADDRESS is already set (${app.get('REGISTRY_ADDRESS')}). Nothing to do.`);
    return;
  }
  const wallet = viem.createWalletClient({
    chain,
    transport: viem.http(rpc),
    account: accounts.privateKeyToAccount(wallets.get('PAYER_KEY')),
  });
  const hash = await wallet.deployContract({
    abi: core.PAYEE_REGISTRY_ABI,
    bytecode: core.PAYEE_REGISTRY_BYTECODE,
    args: [BigInt(core.REGISTRY_DELAY_SECONDS)],
  });
  console.log(`deploy tx ${hash}`);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error('deploy failed');
  app.set('REGISTRY_ADDRESS', receipt.contractAddress);
  app.set('REGISTRY_CHAIN_ID', String(id));
  app.save();
  console.log(
    `PayeeRegistry deployed at ${receipt.contractAddress} on chain ${id}. Now: systemctl restart wardpay`,
  );
}

async function registerVendor() {
  const registry = app.get('REGISTRY_ADDRESS');
  if (!registry) throw new Error('Deploy the registry first.');
  const owner = accounts.privateKeyToAccount(wallets.get('VENDOR_OWNER_KEY'));
  const agent = addr('DEMO_VENDOR_AGENT_KEY', app);
  const payTo = addr('VENDOR_PAYOUT_KEY');
  const token = app.get('PAY_TOKEN') || '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6';
  const payChain = BigInt(app.get('PAY_CHAIN_ID') || '133');
  const existing = await core.readVendor(pub, registry, owner.address);
  if (existing) {
    console.log(`Demo vendor already registered: ${existing.name} (${owner.address}).`);
  } else {
    const wallet = viem.createWalletClient({ chain, transport: viem.http(rpc), account: owner });
    const hash = await wallet.writeContract({
      address: registry,
      abi: core.PAYEE_REGISTRY_ABI,
      functionName: 'register',
      args: ['Studio Hosting Ltd. (demo)', agent, [{ chainId: payChain, token, payTo }]],
    });
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error('register failed');
    console.log(`Registered the demo vendor: tx ${hash}`);
  }
  app.set('DEMO_VENDOR_OWNER', owner.address);
  app.save();

  const token_ = app.get('ADMIN_TOKEN');
  const res = await fetch(`${appUrl()}/api/admin/vendors`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token_}` },
    body: JSON.stringify({ owner: owner.address, label: 'Studio Hosting Ltd. (demo)', maxUsd: '500' }),
  }).catch(() => null);
  console.log(
    res?.ok
      ? 'Approved the demo vendor in Wardpay (limit $500 per invoice).'
      : 'Could not reach the app to approve the vendor: restart it and run register-vendor again.',
  );
  console.log('Now: systemctl restart wardpay');
}

ensureWallets();
if (cmd === 'wallets') {
  console.log(`Wallets are in ${WALLETS_ENV} (root only). Fund these on HSK testnet (chain ${id}):`);
  await balances();
  console.log(
    '\nGive the payer and the vendor owner tHSK from the faucet (gas). Give the payer test USDC (for payments).',
  );
} else if (cmd === 'status') {
  await balances();
  const registry = app.get('REGISTRY_ADDRESS');
  console.log(`\nRegistry: ${registry || 'not deployed'}   HSP_MODE=${app.get('HSP_MODE') || 'mock'}`);
  if (registry) {
    const v = await core.readVendor(pub, registry, addr('VENDOR_OWNER_KEY'));
    console.log(
      `Demo vendor: ${v ? `${v.name}, pays ${v.routes.map((r) => r.payTo).join(', ')}` : 'not registered'}`,
    );
  }
} else if (cmd === 'deploy-registry') {
  await deployRegistry();
} else if (cmd === 'register-vendor') {
  await registerVendor();
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
