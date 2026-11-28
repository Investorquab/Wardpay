// Testnet setup with throwaway wallets, run as root on the server. Keys go to a root-only file
// (/etc/wardpay/testnet-wallets.env, mode 600) and are never printed; only addresses are.
//
//   node deploy/testnet-setup.mjs wallets          create the wallets (once) and print what to fund
//   node deploy/testnet-setup.mjs status           balances and registry state
//   node deploy/testnet-setup.mjs deploy-registry  deploy PayeeRegistry from the payer wallet
//   node deploy/testnet-setup.mjs deploy-registry --replace   deploy a fresh one even if one is set
//   node deploy/testnet-setup.mjs register-vendor  register the demo vendor (USDC on HSK testnet and
//                                                  on Ethereum Sepolia) and approve it in Wardpay
//   node deploy/testnet-setup.mjs use-sepolia      pay with Circle's test USDC on Ethereum Sepolia
//
// After deploy-registry and register-vendor, restart the app: systemctl restart wardpay
import {
  APP_ENV,
  accounts,
  appUrl,
  chainFrom,
  core,
  DEMO_ROUTE_TOKENS,
  EnvFile,
  ERC20,
  isKey,
  newKey,
  payChainFrom,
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
  const pay = payChainFrom(app);
  const payPub = viem.createPublicClient({ chain: pay.chain, transport: viem.http(pay.rpc) });
  const token = pay.token;
  const rows = [
    ['Payer (wallet A: deploys the registry, pays invoices)', addr('PAYER_KEY')],
    ['Vendor owner (wallet B: registers the demo vendor)', addr('VENDOR_OWNER_KEY')],
    ['Vendor payout (receives the demo payments)', addr('VENDOR_PAYOUT_KEY')],
  ];
  for (const [label, a] of rows) {
    const hsk = await pub.getBalance({ address: a });
    const usdc = await payPub
      .readContract({ address: token, abi: ERC20, functionName: 'balanceOf', args: [a] })
      .catch(() => null);
    console.log(
      `${label}\n  ${a}\n  tHSK ${viem.formatEther(hsk)} (chain ${id})   USDC ${usdc === null ? '?' : viem.formatUnits(usdc, 6)} (chain ${pay.id})`,
    );
  }
}

async function deployRegistry() {
  if (app.get('REGISTRY_ADDRESS') && !process.argv.includes('--replace')) {
    console.log(
      `REGISTRY_ADDRESS is already set (${app.get('REGISTRY_ADDRESS')}). Nothing to do (add --replace for a fresh one).`,
    );
    return;
  }
  if (app.get('REGISTRY_ADDRESS')) console.log(`Replacing the registry at ${app.get('REGISTRY_ADDRESS')}.`);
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
  const pay = payChainFrom(app);
  const routes = DEMO_ROUTE_TOKENS.map((r) => ({ ...r, token: viem.getAddress(r.token), payTo }));
  if (!routes.some((r) => Number(r.chainId) === pay.id && r.token === pay.token))
    routes.push({ chainId: BigInt(pay.id), token: pay.token, payTo });
  const existing = await core.readVendor(pub, registry, owner.address);
  if (existing) {
    const covers = existing.routes.some(
      (r) => r.chainId === pay.id && r.token.toLowerCase() === pay.token.toLowerCase(),
    );
    console.log(`Demo vendor already registered: ${existing.name} (${owner.address}).`);
    if (!covers)
      console.log(
        `It has no payout route for chain ${pay.id}. A new route waits 72 hours, so for testnet run: deploy-registry --replace, restart, then register-vendor.`,
      );
  } else {
    const wallet = viem.createWalletClient({ chain, transport: viem.http(rpc), account: owner });
    const hash = await wallet.writeContract({
      address: registry,
      abi: core.PAYEE_REGISTRY_ABI,
      functionName: 'register',
      args: ['Studio Hosting Ltd. (demo)', agent, routes],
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
      `Demo vendor: ${v ? `${v.name}, pays ${v.routes.map((r) => `${r.payTo} on chain ${r.chainId}`).join(', ')}` : 'not registered'}`,
    );
  }
} else if (cmd === 'deploy-registry') {
  await deployRegistry();
} else if (cmd === 'register-vendor') {
  await registerVendor();
} else if (cmd === 'use-sepolia') {
  app.set('PAY_CHAIN_ID', '11155111');
  app.set('PAY_TOKEN', '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238');
  app.set('PAY_RPC_URL', 'https://ethereum-sepolia-rpc.publicnode.com');
  app.set('PAY_EXPLORER_URL', 'https://sepolia.etherscan.io');
  app.save();
  console.log('Payments now use USDC on Ethereum Sepolia (chain 11155111). Now: systemctl restart wardpay');
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(1);
}
