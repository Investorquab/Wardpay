'use client';

import { useQuery } from '@tanstack/react-query';
import { DeployRegistry } from '@/components/deploy-registry';
import { api, type PublicConfig } from '@/lib/api';
import { chainName, explorerFor } from '@/lib/chains';

/** For people running their own copy of Wardpay. Kept out of the main menu on purpose. */
export default function SetupPage() {
  const cfg = useQuery({ queryKey: ['config'], queryFn: () => api<PublicConfig>('/api/config') });
  const c = cfg.data;
  return (
    <main className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <p className="text-sm font-semibold text-ink-soft">Run your own Wardpay</p>
      <h1 className="text-3xl font-extrabold tracking-tight">Set up a Wardpay server</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-ink-soft">
        You don’t need this page to use Wardpay. It’s for people hosting their own copy. The full guide is in
        the{' '}
        <a
          className="font-semibold underline"
          href="https://github.com/Investorquab/Wardpay/tree/main/deploy"
        >
          deploy folder of the source code
        </a>
        .
      </p>

      {c ? (
        <section className="sheet mt-6 p-5 text-sm" aria-labelledby="this-server">
          <h2 id="this-server" className="text-lg font-bold">
            This server
          </h2>
          <dl className="mt-3 grid gap-2 sm:grid-cols-[11rem_1fr]">
            <dt className="text-ink-soft">Registry</dt>
            <dd className="addr">
              {c.registryAddress ? (
                <a
                  className="underline"
                  href={`${explorerFor(c.registryChainId)}/address/${c.registryAddress}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {c.registryAddress}
                </a>
              ) : (
                'Not deployed yet'
              )}{' '}
              on {chainName(c.registryChainId)}
            </dd>
            <dt className="text-ink-soft">Payments</dt>
            <dd>USDC on {chainName(c.payChainId)}, through HSP</dd>
            <dt className="text-ink-soft">HSP</dt>
            <dd>
              {c.hspMode === 'live' ? `Live (merchant name ${c.merchantName})` : 'Simulated: no funds move'}
            </dd>
          </dl>
        </section>
      ) : null}

      <div className="mt-6">
        <DeployRegistry />
      </div>
    </main>
  );
}
