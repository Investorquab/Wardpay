// Local end-to-end setup against `hardhat node --chain-id 133` (NOT for testnet or mainnet).
// Uses Hardhat's public, well-known development accounts only. Deploys the PayeeRegistry,
// registers a demo vendor, and writes an env file for `next dev` / `next start`.
//
//   node scripts/local-chain-setup.mjs <out-env-file>
import { writeFileSync } from 'node:fs';
import { PAYEE_REGISTRY_ABI, PAYEE_REGISTRY_BYTECODE, REGISTRY_DELAY_SECONDS } from '@wardpay/core';
import { createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const RPC = 'http://127.0.0.1:8545';
// Hardhat's default development keys (public; they only ever hold local test funds).
const HH = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
];
const chain = defineChain({
  id: 133,
  name: 'local',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const pub = createPublicClient({ chain, transport: http(RPC) });
const deployer = createWalletClient({ chain, transport: http(RPC), account: privateKeyToAccount(HH[0]) });
const owner = createWalletClient({ chain, transport: http(RPC), account: privateKeyToAccount(HH[1]) });

const agentKey = generatePrivateKey();
const attackerKey = generatePrivateKey();
const payout = privateKeyToAccount(generatePrivateKey()).address;
const USDC = '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6';

const hash = await deployer.deployContract({
  abi: PAYEE_REGISTRY_ABI,
  bytecode: PAYEE_REGISTRY_BYTECODE,
  args: [BigInt(REGISTRY_DELAY_SECONDS)],
});
const { contractAddress: registry } = await pub.waitForTransactionReceipt({ hash });
const reg = await owner.writeContract({
  address: registry,
  abi: PAYEE_REGISTRY_ABI,
  functionName: 'register',
  args: [
    'Studio Hosting Ltd.',
    privateKeyToAccount(agentKey).address,
    [{ chainId: 133n, token: USDC, payTo: payout }],
  ],
});
await pub.waitForTransactionReceipt({ hash: reg });

const out = process.argv[2];
writeFileSync(
  out,
  [
    `REGISTRY_ADDRESS=${registry}`,
    'REGISTRY_CHAIN_ID=133',
    `RPC_URL=${RPC}`,
    'PAY_CHAIN_ID=133',
    `PAY_TOKEN=${USDC}`,
    `PAY_RPC_URL=${RPC}`,
    'HSP_MODE=mock',
    'HSP_MERCHANT_NAME=Wardpay',
    `DEMO_VENDOR_OWNER=${owner.account.address}`,
    `DEMO_VENDOR_AGENT_KEY=${agentKey}`,
    `DEMO_ATTACKER_KEY=${attackerKey}`,
    `ADMIN_TOKEN=${generatePrivateKey().slice(2)}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
);
console.log(
  `registry ${registry}; vendor owner ${owner.account.address}; payout ${payout}; env written to ${out}`,
);
