'use client';

import { explorerFor } from '@/lib/chains';
import { ago, short, usd } from '@/lib/format';
import type { InvoiceView } from '@/lib/types';
import { SUCCESS } from '@/lib/types';
import { PaymentTracker, PayPanel } from './pay-panel';
import { Stamp } from './stamp';

export function VerdictStamp({
  invoice,
  size = 'md',
  fresh = false,
}: {
  invoice: InvoiceView;
  size?: 'sm' | 'md' | 'lg';
  fresh?: boolean;
}) {
  if (invoice.status === 'refused') {
    return (
      <Stamp
        tone="refuse"
        size={size}
        fresh={fresh}
        detail={size === 'sm' ? invoice.refusal?.rule : `Rule ${invoice.refusal?.rule ?? ''}`}
      >
        Refused
      </Stamp>
    );
  }
  if (invoice.status === 'paid') {
    return (
      <Stamp
        tone="approve"
        size={size}
        fresh={fresh}
        detail={invoice.payment?.hspMode === 'mock' ? 'simulated' : 'via HSP'}
      >
        Paid
      </Stamp>
    );
  }
  if (invoice.status === 'paying') {
    return (
      <Stamp tone="wait" size={size} fresh={fresh}>
        Paying
      </Stamp>
    );
  }
  return (
    <Stamp tone="approve" size={size} fresh={fresh} detail="payee verified">
      Approved
    </Stamp>
  );
}

export function InvoiceSheet({ invoice, onChanged }: { invoice: InvoiceView; onChanged: () => void }) {
  const registered = invoice.route?.payTo ?? null;
  const explorer = explorerFor(invoice.chainId);
  const mismatch = invoice.refusal && ['R1', 'R2', 'R3', 'R4'].includes(invoice.refusal.rule ?? '');
  return (
    <article className="sheet relative p-5 sm:p-7" aria-labelledby="sheet-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-ink-soft">Invoice from</p>
          <h2 id="sheet-title" className="text-xl font-extrabold">
            {invoice.vendorName || 'Unregistered sender'}
          </h2>
          <p className="addr text-sm text-ink-soft">
            Owner{' '}
            <a
              className="underline"
              href={`${explorer}/address/${invoice.vendor}`}
              target="_blank"
              rel="noreferrer"
            >
              {short(invoice.vendor)}
            </a>
          </p>
        </div>
        <div className="text-right text-sm text-ink-soft">
          <p className="font-semibold text-ink">{invoice.invoiceId}</p>
          <p>Received {ago(invoice.receivedAt)}</p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm text-ink-soft">{invoice.memo || 'No description'}</p>
          <p className="mt-1 text-4xl font-extrabold">{usd(invoice.amountUsd)}</p>
        </div>
        <VerdictStamp invoice={invoice} size="lg" />
      </div>

      <dl className="mt-6 grid gap-2 rounded border border-rule p-3 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-ink-soft">Invoice says pay</dt>
        <dd className={`addr font-semibold ${mismatch ? 'text-refuse' : ''}`}>
          {invoice.payTo} on chain {invoice.chainId}
        </dd>
        <dt className="text-ink-soft">Registry says pay</dt>
        <dd className="addr font-semibold">{registered ?? 'no matching registered address'}</dd>
        <dt className="text-ink-soft">Signed by</dt>
        <dd className="addr">{invoice.signer}</dd>
      </dl>

      <h3 className="mt-6 font-bold">Checks</h3>
      <ul className="mt-2">
        {invoice.checks.map((c) => (
          <li key={c.code} className="ledger-row flex gap-3 py-2 text-[15px]">
            <span
              aria-hidden="true"
              className={`w-5 shrink-0 font-extrabold ${c.ok ? 'text-approve' : 'text-refuse'}`}
            >
              {c.ok ? '✓' : '✗'}
            </span>
            <span className="sr-only">{c.ok ? 'Passed:' : 'Failed:'}</span>
            <span className="leading-snug">
              {c.rule ? <strong className="mr-1 text-refuse">{c.rule}</strong> : null}
              {c.message}
            </span>
          </li>
        ))}
      </ul>

      {invoice.payment ? <PaymentRecord invoice={invoice} /> : null}
      {invoice.status === 'paying' && invoice.payment ? (
        <PaymentTracker
          paymentId={invoice.payment.id}
          status={invoice.payment.status}
          onChanged={onChanged}
        />
      ) : null}

      {invoice.status === 'ready' ? (
        <div className="mt-6 border-t border-rule pt-5">
          <PayPanel invoice={invoice} onChanged={onChanged} />
        </div>
      ) : null}
    </article>
  );
}

function PaymentRecord({ invoice }: { invoice: InvoiceView }) {
  const p = invoice.payment;
  if (!p) return null;
  const explorer = explorerFor(invoice.chainId);
  return (
    <div className="mt-6 border-t border-rule pt-4 text-sm">
      <h3 className="font-bold">Payment</h3>
      <dl className="mt-2 grid gap-1.5 sm:grid-cols-[10rem_1fr]">
        <dt className="text-ink-soft">HSP status</dt>
        <dd className={SUCCESS.has(p.status) ? 'font-semibold text-approve' : 'font-semibold'}>
          {p.status}
          {p.hspMode === 'mock' ? ' (simulated, no funds moved)' : ''}
        </dd>
        <dt className="text-ink-soft">HSP request</dt>
        <dd className="addr">{p.paymentRequestId}</dd>
        {p.txHash ? (
          <>
            <dt className="text-ink-soft">Transaction</dt>
            <dd className="addr">
              {p.hspMode === 'live' ? (
                <a className="underline" href={`${explorer}/tx/${p.txHash}`} target="_blank" rel="noreferrer">
                  {short(p.txHash)}
                </a>
              ) : (
                short(p.txHash)
              )}
            </dd>
          </>
        ) : null}
        <dt className="text-ink-soft">Checked on chain</dt>
        <dd>
          {p.hspMode === 'mock'
            ? 'Not applicable in simulation'
            : p.onchainVerified
              ? 'Yes: the transfer to the registered address is in the block'
              : 'Not yet'}
        </dd>
        <dt className="text-ink-soft">Credited to team</dt>
        <dd>{p.attributionVerified ? 'Yes' : 'Not confirmed yet'}</dd>
      </dl>
    </div>
  );
}
