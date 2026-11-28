'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { InvoiceView } from '@/lib/types';

interface Attack {
  id: string;
  title: string;
  blurb: string;
}

type Result = { invoice?: InvoiceView; gateway?: { refused: boolean; rule: string; message: string } };

/** Send forged invoices through the same intake real invoices use, and watch them get stamped. */
export function AttackPanel({
  payerId,
  onResult,
}: {
  payerId: string | null;
  onResult: (invoiceId: string | null) => void;
}) {
  const { data } = useQuery({
    queryKey: ['attacks'],
    queryFn: () => api<{ enabled: boolean; attacks: Attack[] }>('/api/demo/attack'),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'refuse' | 'approve'; text: string } | null>(null);

  if (!data?.enabled || !payerId) return null;

  async function run(id: string) {
    setBusy(id);
    setNote(null);
    try {
      const r = await api<Result>('/api/demo/attack', {
        method: 'POST',
        body: JSON.stringify({ kind: id, payer: payerId }),
      });
      if (r.gateway) {
        setNote({ tone: 'refuse', text: `Refused before signing (${r.gateway.rule}): ${r.gateway.message}` });
        onResult(null);
      } else if (r.invoice) {
        setNote(
          r.invoice.ok
            ? { tone: 'approve', text: `${r.invoice.invoiceId} passed every check. You can pay it.` }
            : {
                tone: 'refuse',
                text: `${r.invoice.invoiceId} refused (${r.invoice.refusal?.rule}): ${r.invoice.refusal?.message}`,
              },
        );
        onResult(r.invoice.id);
      }
    } catch (e) {
      setNote({ tone: 'refuse', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="try" className="sheet scroll-mt-6 p-4" aria-labelledby="attack-title">
      <h2 id="attack-title" className="font-bold">
        Send a test invoice
      </h2>
      <p className="mt-1 text-sm text-ink-soft">
        Each button sends terms from the demo vendor, Studio Hosting, through the same intake real vendor
        agents use. In your own company, approve Studio Hosting under Vendors first, or every invoice is
        refused (R10).
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {data.attacks.map((a) => (
          <button
            key={a.id}
            type="button"
            disabled={busy !== null}
            onClick={() => run(a.id)}
            title={a.blurb}
            className={`rounded border px-3 py-2 text-left text-sm disabled:opacity-60 ${
              a.id === 'genuine' ? 'border-approve' : 'border-rule hover:border-refuse'
            }`}
          >
            <span className="font-semibold">{busy === a.id ? 'Sending…' : a.title}</span>
            <span className="block text-ink-soft">{a.blurb}</span>
          </button>
        ))}
      </div>
      {note ? (
        <p
          role="status"
          className={`mt-3 text-sm font-semibold ${note.tone === 'refuse' ? 'text-refuse' : 'text-approve'}`}
        >
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
