'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { AttackPanel } from '@/components/attack-panel';
import { CompanyBar } from '@/components/company-bar';
import { InvoiceSheet, VerdictStamp } from '@/components/invoice-sheet';
import { Steps } from '@/components/steps';
import { api, type PublicConfig } from '@/lib/api';
import { ago, usd } from '@/lib/format';
import { useCompany, useMe } from '@/lib/session';
import type { InvoiceView } from '@/lib/types';

type Filter = 'all' | 'ready' | 'refused' | 'paid';

export default function InboxPage() {
  const cfg = useQuery({ queryKey: ['config'], queryFn: () => api<PublicConfig>('/api/config') });
  const me = useMe();
  const { current: company, choose } = useCompany(me.data?.payers);
  const list = useQuery({
    queryKey: ['invoices', company?.id],
    queryFn: () =>
      api<{ invoices: InvoiceView[] }>(`/api/invoices?payer=${encodeURIComponent(company?.id ?? '')}`),
    enabled: Boolean(company),
    refetchInterval: 5000,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const invoices = list.data?.invoices ?? [];
  const shown = invoices.filter((i) =>
    filter === 'all'
      ? true
      : filter === 'paid'
        ? i.status === 'paid' || i.status === 'paying'
        : i.status === filter,
  );
  const current = invoices.find((i) => i.id === selected) ?? shown[0] ?? null;

  useEffect(() => {
    if (!selected && shown[0]) setSelected(shown[0].id);
  }, [selected, shown]);

  const refresh = useCallback(() => {
    void list.refetch();
  }, [list]);

  return (
    <main className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
        <div>
          <p className="text-sm font-semibold text-ink-soft">Pay bills</p>
          <h1 className="text-3xl font-extrabold tracking-tight">{company?.name ?? 'Invoices'}</h1>
          <p className="text-ink-soft">
            Bills your vendors’ agents sent to this company. Each one is checked before it can be paid.
          </p>
        </div>
        <a
          href={`/api/ledger?payer=${encodeURIComponent(company?.id ?? '')}`}
          className="rounded border border-rule px-3 py-2 text-sm font-semibold hover:border-ink"
        >
          Download ledger (CSV)
        </a>
      </div>

      {company?.open ? (
        <Steps
          label="How to try the demo"
          items={[
            ['Send a test bill', 'Press any button under “Send a test invoice”. No wallet needed.'],
            [
              'Read the stamp',
              'Fake bills come back Refused with the rule they broke. The genuine one is Approved.',
            ],
            ['Pay the real one', 'Connect a wallet and press Approve and pay on an approved bill.'],
          ]}
        />
      ) : (
        <Steps
          label="How paying works"
          items={[
            [
              'Approve your vendors',
              'Under Vendors and team: their owner address and the most they may bill.',
            ],
            ['Share your payer ID', 'Vendors’ agents send bills to it. Each is checked on arrival.'],
            ['Pay approved bills', 'Open one, press Approve and pay, and sign once in your wallet.'],
          ]}
        />
      )}

      <CompanyBar me={me.data} current={company} onChoose={choose} active="invoices" />

      {cfg.data?.hspMode === 'mock' ? (
        <p className="mb-4 rounded border border-wait px-3 py-2 text-sm">
          <strong className="text-wait">HSP is simulated on this server.</strong> Checks and refusals are
          real; payments don’t move funds until the server runs on HSP’s allowlisted machine.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className={`flex flex-col gap-6 ${company?.open ? '[&>#try]:order-first' : ''}`}>
          <section className="sheet" aria-label="Invoice list">
            <div className="flex gap-1 border-b border-rule p-2 text-sm" role="tablist">
              {(['all', 'ready', 'refused', 'paid'] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={`rounded px-2.5 py-1 capitalize ${filter === f ? 'bg-ink text-paper' : 'hover:bg-paper'}`}
                >
                  {f === 'ready' ? 'To pay' : f}
                </button>
              ))}
            </div>
            {list.isLoading ? <p className="p-4 text-ink-soft">Loading invoices…</p> : null}
            {list.error ? (
              <p className="p-4 text-refuse">Couldn’t load invoices: {(list.error as Error).message}</p>
            ) : null}
            {!list.isLoading && !list.error && shown.length === 0 ? (
              <p className="p-4 text-ink-soft">
                No invoices here yet. Give your vendors your payer ID; their agents post signed terms to{' '}
                <code>/api/terms</code>
                {cfg.data?.demoEnabled ? ', or send a test invoice below.' : '.'}
              </p>
            ) : null}
            <ul>
              {shown.map((i) => (
                <li key={i.id} className="ledger-row">
                  <button
                    type="button"
                    onClick={() => setSelected(i.id)}
                    aria-current={current?.id === i.id}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left ${
                      current?.id === i.id ? 'bg-paper' : 'hover:bg-paper/60'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">
                        {i.vendorName || 'Unregistered sender'}
                      </span>
                      <span className="block text-sm text-ink-soft">
                        {i.invoiceId}, {ago(i.receivedAt)}
                        {i.source === 'seed' ? ' (sample)' : ''}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="font-bold">{usd(i.amountUsd)}</span>
                      <VerdictStamp invoice={i} size="sm" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <AttackPanel
            payerId={company?.id ?? null}
            onResult={(id) => {
              refresh();
              if (id) {
                setFilter('all');
                setSelected(id);
              }
            }}
          />
        </div>

        <div>{current ? <InvoiceSheet key={current.id} invoice={current} onChanged={refresh} /> : null}</div>
      </div>
    </main>
  );
}
