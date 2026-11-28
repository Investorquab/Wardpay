'use client';

import { PAYEE_REGISTRY_ABI, PAYEE_REGISTRY_BYTECODE, REGISTRY_DELAY_SECONDS } from '@wardpay/core';
import { useState } from 'react';
import {
  useChainId,
  useConnection,
  useDeployContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
} from 'wagmi';
import { WalletButton } from '@/components/wallet-button';
import { explorerFor } from '@/lib/chains';

/** Deploy the registry from your own wallet: no keys on any server. */
export function DeployRegistry() {
  const { address } = useConnection();
  const chainId = useChainId();
  const switchChain = useSwitchChain();
  const deploy = useDeployContract();
  const [target, setTarget] = useState<133 | 177>(133);
  const receipt = useWaitForTransactionReceipt({
    hash: deploy.data,
    chainId: target,
    query: { enabled: Boolean(deploy.data) },
  });

  return (
    <section className="sheet p-5">
      <h2 className="text-xl font-extrabold">Deploy the registry</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Deploy one from your wallet, then set <code>REGISTRY_ADDRESS</code> on your server. Address changes
        will wait {REGISTRY_DELAY_SECONDS / 3600} hours.
      </p>
      {!address ? (
        <div className="mt-4">
          <WalletButton />
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            Network
            <select
              value={target}
              onChange={(e) => setTarget(Number(e.target.value) as 133 | 177)}
              className="rounded border border-rule bg-sheet px-2 py-1.5"
            >
              <option value={133}>HSK Chain testnet (133)</option>
              <option value={177}>HSK Chain mainnet (177)</option>
            </select>
          </label>
          <button
            type="button"
            disabled={deploy.isPending}
            onClick={async () => {
              if (chainId !== target) await switchChain.mutateAsync({ chainId: target });
              deploy.mutate({
                abi: PAYEE_REGISTRY_ABI,
                bytecode: PAYEE_REGISTRY_BYTECODE,
                args: [BigInt(REGISTRY_DELAY_SECONDS)],
                chainId: target,
              });
            }}
            className="rounded bg-ink px-4 py-2 font-semibold text-paper disabled:opacity-50"
          >
            {deploy.isPending ? 'Confirm in your wallet…' : 'Deploy PayeeRegistry'}
          </button>
        </div>
      )}
      {deploy.error ? <p className="mt-3 text-refuse">{deploy.error.message.split('\n')[0]}</p> : null}
      {receipt.data?.contractAddress ? (
        <p className="mt-4 font-semibold">
          Deployed:{' '}
          <a
            className="addr underline"
            href={`${explorerFor(target)}/address/${receipt.data.contractAddress}`}
            target="_blank"
            rel="noreferrer"
          >
            {receipt.data.contractAddress}
          </a>
        </p>
      ) : deploy.data ? (
        <p className="mt-4">Waiting for the block…</p>
      ) : null}
    </section>
  );
}
