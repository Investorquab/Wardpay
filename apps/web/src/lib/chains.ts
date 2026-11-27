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

export const explorerFor = (chainId: number) =>
  chainId === 177 ? 'https://hsk.blockscout.com' : 'https://testnet-explorer.hsk.xyz';
