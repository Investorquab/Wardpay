import { createConfig, http, injected } from 'wagmi';
import { hskMainnet, hskTestnet } from './chains';

/** Browser wallets only (MetaMask, OKX Wallet, Rabby…): the payer signs with their own wallet. */
export const wagmiConfig = createConfig({
  chains: [hskTestnet, hskMainnet],
  connectors: [injected()],
  transports: { [hskTestnet.id]: http(), [hskMainnet.id]: http() },
  ssr: true,
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
