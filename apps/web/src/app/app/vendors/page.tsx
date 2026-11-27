'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { isAddress } from 'viem';
import { CompanyBar } from '@/components/company-bar';
import { api, type PublicConfig } from '@/lib/api';
import { ago, short, usd } from '@/lib/format';
import { useCompany, useMe } from '@/lib/session';

interface Vendor {
  owner: `0x${string}`;
  label: string;
  maxInvoiceUsd: string;
  addedAt: number;
}

interface CompanyDetail {
  payer: { id: string; name: string; open: boolean; member: boolean };
  vendors: Vendor[];
  members: `0x${string}`[] | null;
}

type Note = { tone: 'ok' | 'err'; text: string } | null;

export default function VendorsPage() {
  const cfg = useQuery({ queryKey: ['config'], queryFn: () => api<PublicConfig>('/api/config') });
  const me = useMe();
  const { current: company, choose } = useCompany(me.data?.payers);
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['company', company?.id],
    queryFn: () => api<CompanyDetail>(`/api/payers/${encodeURIComponent(company?.id ?? '')}`),
    enabled: Boolean(company),
  });
  const [owner, setOwner] = useState('');
  const [limit, setLimit] = useState('500');
  const [wallet, setWallet] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const canManage = Boolean(detail.data?.payer.member);
  const base = `/api/payers/${encodeURIComponent(company?.id ?? '')}`;

  async function call(path: string, body: unknown, done: string) {
    setBusy(true);
    setNote(null);
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      await qc.invalidateQueries({ queryKey: ['company', company?.id] });
      setNote({ tone: 'ok', text: done });
      return true;
    } catch (e) {
      setNote({ tone: 'err', text: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function approve(e: React.FormEvent) {
    e.preventDefault();
    if (!isAddress(owner.trim(), { strict: false })) {
      setNote({ tone: 'err', text: 'Enter the vendor’s owner address from the payee registry (0x…).' });
      return;
    }
    if (await call(`${base}/vendors`, { owner: owner.trim(), maxUsd: limit.trim() }, 'Vendor approved.'))
      setOwner('');
  }

  async function addWallet(e: React.FormEvent) {
    e.preventDefault();
    if (await call(`${base}/members`, { wallet: wallet.trim() }, 'Wallet added to the team.')) setWallet('');
  }

  const demoOwner = cfg.data?.demoVendorOwner ?? null;
  const demoApproved = detail.data?.vendors.some((v) => v.owner.toLowerCase() === demoOwner?.toLowerCase());

  return (
    <main className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <div className="pb-4">
        <h1 className="text-3xl font-extrabold tracking-tight">{company?.name ?? 'Vendors'}</h1>
        <p className="text-ink-soft">
          Wardpay refuses every invoice from a vendor you haven’t approved (R10), and any invoice above the
          limit you set (R6). Where the money goes always comes from the vendor’s entry in the payee registry.
        </p>
      </div>

      <CompanyBar me={me.data} current={company} onChoose={choose} active="vendors" />

      {detail.error ? <p className="mb-4 text-refuse">{(detail.error as Error).message}</p> : null}
      {note ? (
        <p
          role="status"
          className={`mb-4 text-sm font-semibold ${note.tone === 'ok' ? 'text-approve' : 'text-refuse'}`}
        >
          {note.text}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section className="sheet" aria-labelledby="vendors-title">
          <h2 id="vendors-title" className="border-b border-rule px-4 py-3 font-bold">
            Approved vendors
          </h2>
          {detail.data && detail.data.vendors.length === 0 ? (
            <p className="p-4 text-ink-soft">
              No vendors approved yet, so every invoice will be refused. Approve a vendor by its owner
              address.
            </p>
          ) : null}
          <ul>
            {detail.data?.vendors.map((v) => (
              <li
                key={v.owner}
                className="ledger-row flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{v.label || 'Unnamed vendor'}</span>
                  <span className="block text-sm text-ink-soft">
                    Owner <code title={v.owner}>{short(v.owner)}</code>, approved {ago(v.addedAt)}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-sm">
                    Up to <strong>{usd(v.maxInvoiceUsd)}</strong> per invoice
                  </span>
                  {canManage ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void call(`${base}/vendors`, { owner: v.owner, remove: true }, 'Vendor removed.')
                      }
                      className="rounded border border-rule px-2 py-1 text-sm hover:border-refuse disabled:opacity-50"
                    >
                      Remove
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-6">
          {canManage ? (
            <section className="sheet p-4" aria-labelledby="approve-title">
              <h2 id="approve-title" className="font-bold">
                Approve a vendor
              </h2>
              <p className="mt-1 text-sm text-ink-soft">
                Ask the vendor for their owner address. It must already be registered in the payee registry.
              </p>
              <form onSubmit={approve} className="mt-3 space-y-3">
                <label className="block text-sm">
                  <span className="text-ink-soft">Vendor owner address</span>
                  <input
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="0x…"
                    required
                    className="mt-1 w-full rounded border border-rule bg-sheet px-2 py-1.5 font-mono text-sm"
                  />
                </label>
                <label className="block text-sm">
                  <span className="text-ink-soft">Most you’ll pay per invoice (USD)</span>
                  <input
                    value={limit}
                    onChange={(e) => setLimit(e.target.value)}
                    inputMode="decimal"
                    required
                    className="mt-1 w-full rounded border border-rule bg-sheet px-2 py-1.5"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded bg-ink px-3 py-1.5 text-sm font-semibold text-paper disabled:opacity-50"
                >
                  Approve vendor
                </button>
              </form>
              {demoOwner && !demoApproved ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setOwner(demoOwner)}
                  className="mt-3 text-sm font-semibold text-approve underline-offset-4 hover:underline"
                >
                  Fill in the demo vendor (Studio Hosting)
                </button>
              ) : null}
            </section>
          ) : detail.data ? (
            <section className="sheet p-4 text-sm text-ink-soft">
              {detail.data.payer.open
                ? 'Only this company’s own team can change its vendors. Sign in and create your own company to try approving vendors.'
                : 'Only this company’s team wallets can change its vendors.'}
            </section>
          ) : null}

          {detail.data?.members ? (
            <section className="sheet p-4" aria-labelledby="team-title">
              <h2 id="team-title" className="font-bold">
                Team wallets
              </h2>
              <p className="mt-1 text-sm text-ink-soft">
                These wallets can sign in, see this company’s invoices, approve vendors and pay.
              </p>
              <ul className="mt-3 space-y-2">
                {detail.data.members.map((m) => (
                  <li key={m} className="flex items-center justify-between gap-2 text-sm">
                    <code title={m}>{short(m)}</code>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void call(`${base}/members`, { wallet: m, remove: true }, 'Wallet removed.')
                      }
                      className="rounded border border-rule px-2 py-0.5 hover:border-refuse disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
              <form onSubmit={addWallet} className="mt-3 flex gap-2">
                <input
                  value={wallet}
                  onChange={(e) => setWallet(e.target.value)}
                  placeholder="0x… wallet address"
                  aria-label="Wallet address to add"
                  required
                  className="min-w-0 flex-1 rounded border border-rule bg-sheet px-2 py-1.5 font-mono text-sm"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded border border-ink px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
                >
                  Add
                </button>
              </form>
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}
