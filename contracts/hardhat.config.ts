import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';
import { defineConfig } from 'hardhat/config';

/**
 * Deploys to HSK Chain are made from the developer's own wallet through the Wardpay deploy page,
 * so this config holds no private keys. The networks below are for read-only scripts.
 */
export default defineConfig({
  plugins: [hardhatToolboxViem],
  solidity: {
    version: '0.8.28',
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun' },
  },
  networks: {
    hskTestnet: { type: 'http', chainType: 'op', url: 'https://testnet.hsk.xyz', chainId: 133 },
    hskMainnet: { type: 'http', chainType: 'op', url: 'https://mainnet.hsk.xyz', chainId: 177 },
  },
});
