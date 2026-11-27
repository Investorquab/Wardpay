'use client';

import { useQuery } from '@tanstack/react-query';
import { PAYEE_REGISTRY_ABI, PAYEE_REGISTRY_BYTECODE, REGISTRY_DELAY_SECONDS } from '@wardpay/core';
import { useState } from 'react';
import { getAddress, isAddress } from 'viem';
import {
  useChainId,
  useConnection,
  useDeployContract,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
} from 'wagmi';
import { WalletButton } from '@/components/wallet-button';
import { api, type PublicConfig } from '@/lib/api';
import { explorerFor } from '@/lib/chains';

export default function RegistryPage() {
  const cfg = useQuery({ queryKey: ['config'], queryFn: () => api<PublicConfig>('/api/config') });
  const [lookup, setLookup] = useState('');
  const registry = cfg.data?.registryAddress ?? undefined;
  const chain = (cfg.data?.registryChainId ?? 133) as 133 | 177;
  const owner = isAddress(lookup, { strict: false }) ? getAddress(lookup) : undefined;
  const vendor = useReadContract({
    address: registry,
    abi: PAYEE_REGISTRY_ABI,
    functionName: 'getVendor',
    args: owner ? [owner] : undefined,
    chainId: chain,
    query: { enabled: Boolean(registry && owner) },
  });
  const record = vendor.data;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <h1 className="text-3xl font-extrabold tracking-tight">Payee registry</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-ink-soft">
        A public contract on HSK Chain. Any payer, agent or wallet can ask it whether an address is where a
        vendor really gets paid: <code>isPayable(owner, chainId, token, payTo)</code>.
      </p>

      {registry ? (
        <>
          <p className="mt-6 text-sm">
            Deployed at{' '}
            <a
              className="addr font-semibold underline"
              href={`${explorerFor(chain)}/address/${registry}`}
              target="_blank"
              rel="noreferrer"
            >
              {registry}
            </a>{' '}
            on chain {chain}.
          </p>
          <section className="sheet mt-6 p-5">
            <label className="grid gap-1">
              <span className="font-semibold">Look up a vendor by owner address</span>
              <input
                value={lookup}
                onChange={(e) => setLookup(e.target.value.trim())}
                placeholder="0x…"
                className="addr rounded border border-rule bg-sheet px-3 py-2"
              />
            </label>
            {owner && record ? (
              record[0].registeredAt === 0n ? (
                <p className="mt-4 text-refuse">
                  Not registered. Wardpay will refuse invoices from this address.
                </p>
              ) : (
                <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[9rem_1fr]">
                  <dt className="text-ink-soft">Name</dt>
                  <dd className="font-semibold">{record[0].name}</dd>
                  <dt className="text-ink-soft">Agent key</dt>
                  <dd className="addr">{record[0].agent}</dd>
                  {record[1].map((r) => (
                    <div key={`${r.chainId}-${r.token}`} className="contents">
                      <dt className="text-ink-soft">Paid on chain {String(r.chainId)}</dt>
                      <dd className="addr font-semibold">{r.payTo}</dd>
                    </div>
                  ))}
                  <dt className="text-ink-soft">Pending change</dt>
                  <dd>
                    {record[3] === 0n
                      ? 'None'
                      : `${record[2].map((r) => r.payTo).join(', ')}, counts after ${new Date(Number(record[3]) * 1000).toUTCString()}`}
                  </dd>
                </dl>
              )
            ) : null}
          </section>
        </>
      ) : null}
      <DeployRegistry existing={Boolean(registry)} />
    </main>
  );
}

/** Deploy the registry from your own wallet: no keys on any server. */
function DeployRegistry({ existing }: { existing: boolean }) {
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
    <section className="sheet mt-8 p-5">
      <h2 className="text-xl font-extrabold">Deploy the registry</h2>
      <p className="mt-1 text-sm text-ink-soft">
        This server has no registry yet. Deploy one from your wallet, then set <code>REGISTRY_ADDRESS</code>{' '}
        on the server. Address changes will wait {REGISTRY_DELAY_SECONDS / 3600} hours.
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
