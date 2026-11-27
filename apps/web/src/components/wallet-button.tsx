'use client';

import { useConnect, useConnection, useConnectors, useDisconnect } from 'wagmi';
import { short } from '@/lib/format';

export function WalletButton() {
  const { address, isConnected } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();

  if (isConnected && address) {
    return (
      <button
        type="button"
        onClick={() => disconnect.mutate()}
        className="rounded border border-rule px-3 py-1.5 text-sm font-medium hover:border-ink"
        title="Disconnect wallet"
      >
        {short(address)}
      </button>
    );
  }
  const first = connectors[0];
  return (
    <button
      type="button"
      disabled={!first || connect.isPending}
      onClick={() => first && connect.mutate({ connector: first })}
      className="rounded bg-ink px-3 py-1.5 text-sm font-semibold text-paper disabled:opacity-50"
    >
      {connect.isPending ? 'Connecting…' : 'Connect wallet'}
    </button>
  );
}
