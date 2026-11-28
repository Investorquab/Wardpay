import { defineChain } from 'viem';

export const hskTestnet = defineChain({
  id: 133,
  name: 'HSK Chain Testnet',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: ['https://testnet.hsk.xyz'] } },
  blockExplorers: { default: { name: 'Explorer', url: 'https://testnet-explorer.hsk.xyz' } },
  testnet: true,
});

export const hskMainnet = defineChain({
  id: 177,
  name: 'HSK Chain',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: ['https://mainnet.hsk.xyz'] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://hsk.blockscout.com' } },
});

/** Ethereum Sepolia: where the hackathon's test USDC lives (Circle's faucet), paid through HSP. */
export const ethSepolia = defineChain({
  id: 11155111,
  name: 'Ethereum Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://ethereum-sepolia-rpc.publicnode.com'] } },
  blockExplorers: { default: { name: 'Etherscan', url: 'https://sepolia.etherscan.io' } },
  testnet: true,
});

const NAMES: Record<number, string> = {
  133: 'HSK Chain Testnet',
  177: 'HSK Chain',
  11155111: 'Ethereum Sepolia',
  84532: 'Base Sepolia',
};
export const chainName = (chainId: number) => NAMES[chainId] ?? `chain ${chainId}`;

export const explorerFor = (chainId: number) =>
  chainId === 177
    ? 'https://hsk.blockscout.com'
    : chainId === 11155111
      ? 'https://sepolia.etherscan.io'
      : 'https://testnet-explorer.hsk.xyz';
