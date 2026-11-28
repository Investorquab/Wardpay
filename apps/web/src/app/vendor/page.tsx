'use client';

import { useQuery } from '@tanstack/react-query';
import { PAYEE_REGISTRY_ABI } from '@wardpay/core';
import { useState } from 'react';
import { getAddress, isAddress } from 'viem';
import { useChainId, useConnection, useReadContract, useSwitchChain, useWriteContract } from 'wagmi';
import { Steps } from '@/components/steps';
import { WalletButton } from '@/components/wallet-button';
import { api, type PublicConfig } from '@/lib/api';
import { chainName, explorerFor } from '@/lib/chains';
import { short } from '@/lib/format';

const HOURS = (s: bigint, now: number) => Math.max(0, Math.ceil((Number(s) - now) / 3600));

export default function VendorPage() {
  const cfg = useQuery({ queryKey: ['config'], queryFn: () => api<PublicConfig>('/api/config') });
  const { address } = useConnection();
  const chainId = useChainId();
  const switchChain = useSwitchChain();
  const registry = cfg.data?.registryAddress ?? undefined;
  const registryChain = (cfg.data?.registryChainId ?? 133) as 133 | 177;

  const vendor = useReadContract({
    address: registry,
    abi: PAYEE_REGISTRY_ABI,
    functionName: 'getVendor',
    args: address ? [address] : undefined,
    chainId: registryChain,
    query: { enabled: Boolean(registry && address), refetchInterval: 8000 },
  });
  const write = useWriteContract();
  const [name, setName] = useState('');
  const [agent, setAgent] = useState('');
  const [payTo, setPayTo] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  if (!cfg.data) return <main className="mx-auto max-w-3xl px-4 py-10">Loading…</main>;
  if (!registry) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-3xl font-extrabold">For vendors</h1>
        <p className="mt-3 text-ink-soft">
          The payee registry isn’t deployed on this server yet. See the Registry page.
        </p>
      </main>
    );
  }

  const record = vendor.data;
  const registered = record ? record[0].registeredAt !== 0n : false;
  const now = Math.floor(Date.now() / 1000);
  const payToken = cfg.data.payToken;
  const payChain = cfg.data.payChainId;
  const explorer = explorerFor(registryChain);

  async function send(fn: () => Promise<`0x${string}`>, done: string) {
    setMessage(null);
    try {
      if (chainId !== registryChain) await switchChain.mutateAsync({ chainId: registryChain });
      const hash = await fn();
      setMessage({ tone: 'ok', text: `${done} Transaction ${short(hash)} sent.` });
      setTimeout(() => void vendor.refetch(), 4000);
    } catch (e) {
      const text = e instanceof Error ? (e.message.split('\n')[0] ?? '') : String(e);
      setMessage({ tone: 'err', text: /reject|denied/i.test(text) ? 'You declined in your wallet.' : text });
    }
  }

  const validPayTo = isAddress(payTo, { strict: false });
  const validAgent = isAddress(agent, { strict: false });

  return (
    <main className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <p className="text-sm font-semibold text-ink-soft">Get paid</p>
      <h1 className="text-3xl font-extrabold tracking-tight">Get paid by Wardpay customers</h1>
      <p className="mt-3 mb-6 max-w-2xl leading-relaxed text-ink-soft">
        For businesses that send bills. Register where you get paid, once, from your own wallet. Customers
        using Wardpay will only ever pay that address. A change waits 72 hours in public before it counts, so
        someone who takes over your billing agent can’t redirect your money.
      </p>
      <Steps
        label="How getting paid works"
        items={[
          [
            'Register once',
            'Your business name, payout address and billing agent, in one transaction below.',
          ],
          [
            'Share your owner address',
            'Give it to each customer once, like bank details. They approve you with it.',
          ],
          [
            'Send bills',
            'Your billing agent sends invoices to the customer’s payer ID, with the Wardpay vendor agent (command line or MCP).',
          ],
        ]}
      />
      <p className="-mt-2 mb-6 text-sm text-ink-soft">
        Before you register, create your billing agent’s key with <code>wardpay-vendor init</code>: it prints
        the agent address to paste below.{' '}
        <a
          className="font-semibold text-approve underline-offset-4 hover:underline"
          href="https://github.com/Investorquab/Wardpay/tree/main/apps/vendor-agent#readme"
          target="_blank"
          rel="noreferrer"
        >
          Vendor agent setup guide
        </a>
      </p>

      {!address ? (
        <div className="sheet mt-8 flex flex-wrap items-center gap-4 p-5">
          <p>Connect the wallet that will own your vendor record.</p>
          <WalletButton />
        </div>
      ) : registered && record ? (
        <section className="sheet mt-8 p-5 sm:p-7">
          <h2 className="text-xl font-extrabold">{record[0].name}</h2>
          <p className="addr text-sm text-ink-soft">Owner {address}</p>
          <p className="mt-3 rounded border border-approve p-3 text-sm">
            You’re registered. Next: give customers your owner address above, and send bills with the{' '}
            <a
              className="font-semibold underline"
              href="https://github.com/Investorquab/Wardpay/tree/main/apps/vendor-agent#readme"
              target="_blank"
              rel="noreferrer"
            >
              Wardpay vendor agent
            </a>
            .
          </p>
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[9rem_1fr]">
            <dt className="text-ink-soft">Agent key</dt>
            <dd className="addr">{record[0].agent}</dd>
            {record[1].map((r) => (
              <div key={`${r.chainId}-${r.token}`} className="contents">
                <dt className="text-ink-soft">Paid on {chainName(Number(r.chainId))}</dt>
                <dd className="addr font-semibold">{r.payTo}</dd>
              </div>
            ))}
          </dl>
          {record[3] !== 0n ? (
            <div className="mt-5 rounded border border-wait p-3 text-sm">
              <p className="font-semibold text-wait">
                An address change is waiting: it counts in {HOURS(record[3], now)} h unless you cancel it.
              </p>
              {record[2].map((r) => (
                <p key={`${r.chainId}-${r.payTo}`} className="addr mt-1">
                  New: {r.payTo} on {chainName(Number(r.chainId))}
                </p>
              ))}
              <p className="mt-2 text-ink-soft">
                Didn’t ask for this? Cancel it now and rotate your agent key.
              </p>
              <button
                type="button"
                className="mt-3 rounded bg-refuse px-3 py-2 font-semibold text-white"
                onClick={() =>
                  send(
                    () =>
                      write.mutateAsync({
                        address: registry,
                        abi: PAYEE_REGISTRY_ABI,
                        functionName: 'cancelRoutes',
                        chainId: registryChain,
                      }),
                    'Change cancelled.',
                  )
                }
              >
                Cancel the change
              </button>
              {HOURS(record[3], now) === 0 ? (
                <button
                  type="button"
                  className="mt-3 ml-3 rounded border border-ink px-3 py-2 font-semibold"
                  onClick={() =>
                    send(
                      () =>
                        write.mutateAsync({
                          address: registry,
                          abi: PAYEE_REGISTRY_ABI,
                          functionName: 'executeRoutes',
                          args: [address],
                          chainId: registryChain,
                        }),
                      'New address is now active.',
                    )
                  }
                >
                  Make it active
                </button>
              ) : null}
            </div>
          ) : null}

          <h3 className="mt-7 font-bold">Change your payout address</h3>
          <p className="text-sm text-ink-soft">
            It takes effect 72 hours after you propose it. Customers see the wait.
          </p>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!validPayTo) return;
              send(
                () =>
                  write.mutateAsync({
                    address: registry,
                    abi: PAYEE_REGISTRY_ABI,
                    functionName: 'proposeRoutes',
                    args: [[{ chainId: BigInt(payChain), token: payToken, payTo: getAddress(payTo) }]],
                    chainId: registryChain,
                  }),
                'Change proposed. It counts in 72 hours.',
              );
            }}
          >
            <label className="sr-only" htmlFor="newpay">
              New payout address
            </label>
            <input
              id="newpay"
              value={payTo}
              onChange={(e) => setPayTo(e.target.value.trim())}
              placeholder="0x… new payout address"
              className="addr min-w-0 flex-1 rounded border border-rule bg-sheet px-3 py-2"
            />
            <button
              type="submit"
              disabled={!validPayTo}
              className="rounded bg-ink px-4 py-2 font-semibold text-paper disabled:opacity-50"
            >
              Propose change
            </button>
          </form>

          <h3 className="mt-7 font-bold">Replace your agent key</h3>
          <p className="text-sm text-ink-soft">
            Takes effect at once. The agent key can send invoices but never change where you’re paid.
          </p>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!validAgent) return;
              send(
                () =>
                  write.mutateAsync({
                    address: registry,
                    abi: PAYEE_REGISTRY_ABI,
                    functionName: 'setAgent',
                    args: [getAddress(agent)],
                    chainId: registryChain,
                  }),
                'Agent key replaced.',
              );
            }}
          >
            <label className="sr-only" htmlFor="newagent">
              New agent address
            </label>
            <input
              id="newagent"
              value={agent}
              onChange={(e) => setAgent(e.target.value.trim())}
              placeholder="0x… new agent address"
              className="addr min-w-0 flex-1 rounded border border-rule bg-sheet px-3 py-2"
            />
            <button
              type="submit"
              disabled={!validAgent}
              className="rounded border border-ink px-4 py-2 font-semibold disabled:opacity-50"
            >
              Replace agent
            </button>
          </form>
        </section>
      ) : (
        <section className="sheet mt-8 p-5 sm:p-7">
          <h2 className="text-xl font-extrabold">Register</h2>
          <p className="mt-1 text-sm text-ink-soft">
            One transaction on HSK Chain from {short(address)}. Give your customers this owner address once,
            the way you’d give them your bank details.
          </p>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!validAgent || !validPayTo || !name.trim()) return;
              send(
                () =>
                  write.mutateAsync({
                    address: registry,
                    abi: PAYEE_REGISTRY_ABI,
                    functionName: 'register',
                    args: [
                      name.trim(),
                      getAddress(agent),
                      [{ chainId: BigInt(payChain), token: payToken, payTo: getAddress(payTo) }],
                    ],
                    chainId: registryChain,
                  }),
                'Registered.',
              );
            }}
          >
            <label className="grid gap-1">
              <span className="font-semibold">Business name</span>
              <input
                value={name}
                maxLength={64}
                onChange={(e) => setName(e.target.value)}
                className="rounded border border-rule bg-sheet px-3 py-2"
                placeholder="Studio Hosting Ltd."
              />
            </label>
            <label className="grid gap-1">
              <span className="font-semibold">Payout address</span>
              <span className="text-sm text-ink-soft">
                Where USDC on {chainName(payChain)} should arrive.
              </span>
              <input
                value={payTo}
                onChange={(e) => setPayTo(e.target.value.trim())}
                className="addr rounded border border-rule bg-sheet px-3 py-2"
                placeholder="0x…"
              />
            </label>
            <label className="grid gap-1">
              <span className="font-semibold">Billing agent address</span>
              <span className="text-sm text-ink-soft">
                The key your billing agent signs invoices with. It can’t change payouts.
              </span>
              <input
                value={agent}
                onChange={(e) => setAgent(e.target.value.trim())}
                className="addr rounded border border-rule bg-sheet px-3 py-2"
                placeholder="0x…"
              />
            </label>
            <button
              type="submit"
              disabled={!validAgent || !validPayTo || !name.trim()}
              className="justify-self-start rounded bg-ink px-5 py-2.5 font-semibold text-paper disabled:opacity-50"
            >
              Register on HSK Chain
            </button>
          </form>
        </section>
      )}

      {message ? (
        <p
          role="status"
          className={`mt-4 font-semibold ${message.tone === 'ok' ? 'text-approve' : 'text-refuse'}`}
        >
          {message.text}
        </p>
      ) : null}
      <p className="mt-8 text-sm text-ink-soft">
        Registry{' '}
        <a
          className="addr underline"
          href={`${explorer}/address/${registry}`}
          target="_blank"
          rel="noreferrer"
        >
          {registry}
        </a>{' '}
        on chain {registryChain}.
      </p>
    </main>
  );
}
