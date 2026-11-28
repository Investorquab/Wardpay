'use client';

import { useQuery } from '@tanstack/react-query';
import { PAYEE_REGISTRY_ABI } from '@wardpay/core';
import { useState } from 'react';
import { getAddress, isAddress } from 'viem';
import { useReadContract } from 'wagmi';
import { DeployRegistry } from '@/components/deploy-registry';
import { api, type PublicConfig } from '@/lib/api';
import { chainName, explorerFor } from '@/lib/chains';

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
      <p className="text-sm font-semibold text-ink-soft">Look up a vendor</p>
      <h1 className="text-3xl font-extrabold tracking-tight">Is this where they really get paid?</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-ink-soft">
        Vendors write their payout addresses into a public registry on HSK Chain, like a phone book anyone can
        read. Paste a vendor’s owner address to see their registered name, where they get paid, and any change
        that is still inside its 72-hour wait. Wardpay pays only these addresses.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-ink-soft">
        For developers: any app or agent can ask the contract directly with{' '}
        <code>isPayable(owner, chainId, token, payTo)</code>.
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
            on {chainName(chain)}.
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
                      <dt className="text-ink-soft">Paid on {chainName(Number(r.chainId))}</dt>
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
      {cfg.data && !registry ? (
        <div className="mt-8">
          <DeployRegistry />
        </div>
      ) : null}
    </main>
  );
}
