'use client';

import { useEffect, useState } from 'react';
import {
  useChainId,
  useConnect,
  useConnection,
  useConnectors,
  useSignTypedData,
  useSwitchChain,
} from 'wagmi';
import { api } from '@/lib/api';
import { tokenAmount, usd } from '@/lib/format';
import type { InvoiceView, PaymentView, StartPaymentResponse } from '@/lib/types';
import { SUCCESS } from '@/lib/types';

type Step =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'confirm'; start: StartPaymentResponse }
  | { kind: 'signing'; start: StartPaymentResponse }
  | { kind: 'submitting'; start: StartPaymentResponse }
  | { kind: 'tracking'; start: StartPaymentResponse; payment: PaymentView }
  | { kind: 'error'; message: string };

const STATUS_WORDS: Record<string, string> = {
  'payment-submitted': 'HSP received the signed payment',
  'payment-verified': 'HSP verified the signature',
  'payment-processing': 'Broadcast, waiting for a block',
  'payment-included': 'In a block, waiting for safe confirmations',
  'payment-safe': 'Confirmed: safe',
  'payment-finalized': 'Final',
  'payment-timeout': 'Slow to confirm; HSP keeps reconciling',
  'payment-failed': 'Failed',
};

export function PayPanel({ invoice, onChanged }: { invoice: InvoiceView; onChanged: () => void }) {
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const connectors = useConnectors();
  const connect = useConnect();
  const switchChain = useSwitchChain();
  const sign = useSignTypedData();
  const [step, setStep] = useState<Step>({ kind: 'idle' });

  // Follow HSP's status until the payment is safe or failed.
  useEffect(() => {
    if (step.kind !== 'tracking') return;
    if (SUCCESS.has(step.payment.status) && step.payment.status === 'payment-finalized') return;
    if (step.payment.status === 'payment-failed') return;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ payment: PaymentView }>(`/api/pay/status?paymentId=${step.payment.id}`);
        setStep({ ...step, payment: r.payment });
        if (SUCCESS.has(r.payment.status) || r.payment.status === 'payment-failed') onChanged();
      } catch {
        // keep polling
      }
    }, 2500);
    return () => clearTimeout(t);
  }, [step, onChanged]);

  if (!isConnected || !address) {
    const first = connectors[0];
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!first}
          onClick={() => first && connect.mutate({ connector: first })}
          className="rounded bg-ink px-4 py-2.5 font-semibold text-paper disabled:opacity-50"
        >
          Connect wallet to pay
        </button>
        <p className="text-sm text-ink-soft">You pay from your own wallet. Wardpay never holds keys.</p>
      </div>
    );
  }

  async function prepare() {
    if (!address) return;
    setStep({ kind: 'preparing' });
    try {
      const start = await api<StartPaymentResponse>('/api/pay/start', {
        method: 'POST',
        body: JSON.stringify({ invoiceId: invoice.id, payer: address }),
      });
      setStep({ kind: 'confirm', start });
    } catch (e) {
      setStep({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
      onChanged();
    }
  }

  async function signAndSubmit(start: StartPaymentResponse) {
    try {
      if (chainId !== start.signable.domain.chainId) {
        await switchChain.mutateAsync({ chainId: start.signable.domain.chainId as 133 | 177 | 11155111 });
      }
      setStep({ kind: 'signing', start });
      const m = start.signable.message;
      const signature = await sign.mutateAsync({
        domain: start.signable.domain,
        types: { TransferWithAuthorization: start.signable.types.TransferWithAuthorization ?? [] },
        primaryType: 'TransferWithAuthorization',
        message: {
          from: m.from as `0x${string}`,
          to: m.to as `0x${string}`,
          value: BigInt(m.value ?? '0'),
          validAfter: BigInt(m.validAfter ?? '0'),
          validBefore: BigInt(m.validBefore ?? '0'),
          nonce: m.nonce as `0x${string}`,
        },
      });
      setStep({ kind: 'submitting', start });
      const r = await api<{ payment: PaymentView }>('/api/pay/finish', {
        method: 'POST',
        body: JSON.stringify({ paymentId: start.paymentId, signature }),
      });
      setStep({ kind: 'tracking', start, payment: r.payment });
      onChanged();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setStep({
        kind: 'error',
        message: /reject|denied/i.test(message) ? 'You declined in your wallet. Nothing was paid.' : message,
      });
    }
  }

  switch (step.kind) {
    case 'idle':
      return (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={prepare}
            className="rounded bg-approve px-4 py-2.5 font-semibold text-white"
          >
            Approve and pay {usd(invoice.amountUsd)}
          </button>
          <p className="text-sm text-ink-soft">
            Wardpay checks the registry again, then HSP prepares the payment.
          </p>
        </div>
      );
    case 'preparing':
      return <p role="status">Checking the registry again and asking HSP to prepare the payment…</p>;
    case 'confirm':
    case 'signing':
    case 'submitting': {
      const s = step.start;
      const amount = `${tokenAmount(s.totalRaw, s.token.decimals)} ${s.token.symbol}`;
      return (
        <div>
          <h3 className="font-bold">Confirm before you sign</h3>
          <p className="mt-1 text-sm text-ink-soft">
            HSP prepared this transfer and Wardpay checked it against the invoice and the registry (rule R9).
            Your wallet will show the same three values.
          </p>
          <dl className="mt-3 grid gap-1.5 rounded border border-rule p-3 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-ink-soft">Pay to</dt>
            <dd className="addr font-semibold">{s.payTo}</dd>
            <dt className="text-ink-soft">From</dt>
            <dd className="addr font-semibold">{s.payer}</dd>
            <dt className="text-ink-soft">Amount</dt>
            <dd className="font-semibold">
              {amount} <span className="font-normal text-ink-soft">({s.totalRaw} base units)</span>
            </dd>
            <dt className="text-ink-soft">Credited to</dt>
            <dd>{s.merchantName} (HSP merchant)</dd>
          </dl>
          {s.hspMode === 'mock' ? (
            <p className="mt-2 text-sm font-semibold text-wait">
              Simulated HSP: your wallet signs for real, but no funds move.
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={step.kind !== 'confirm'}
              onClick={() => signAndSubmit(s)}
              className="rounded bg-approve px-4 py-2.5 font-semibold text-white disabled:opacity-60"
            >
              {step.kind === 'signing'
                ? 'Waiting for your wallet…'
                : step.kind === 'submitting'
                  ? 'Sending to HSP…'
                  : 'Sign and pay'}
            </button>
            <button
              type="button"
              onClick={() => setStep({ kind: 'idle' })}
              className="rounded border border-rule px-4 py-2.5"
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }
    case 'tracking':
      return (
        <div role="status">
          <h3 className="font-bold">{STATUS_WORDS[step.payment.status] ?? step.payment.status}</h3>
          <p className="mt-1 text-sm text-ink-soft">HSP request {step.payment.paymentRequestId}</p>
        </div>
      );
    case 'error':
      return (
        <div role="alert">
          <p className="font-semibold text-refuse">{step.message}</p>
          <button
            type="button"
            onClick={() => setStep({ kind: 'idle' })}
            className="mt-3 rounded border border-rule px-4 py-2"
          >
            Back
          </button>
        </div>
      );
  }
}

/** Keeps asking HSP (through Wardpay) for the status while a payment is on its way. */
export function PaymentTracker({
  paymentId,
  status,
  onChanged,
}: {
  paymentId: string;
  status: string;
  onChanged: () => void;
}) {
  useEffect(() => {
    if (SUCCESS.has(status) || status === 'payment-failed') return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ payment: PaymentView }>(`/api/pay/status?paymentId=${paymentId}`);
        if (r.payment.status !== status) onChanged();
      } catch {
        // keep trying
      }
    }, 2500);
    return () => clearInterval(t);
  }, [paymentId, status, onChanged]);
  return (
    <p role="status" className="mt-4 text-sm font-semibold text-wait">
      {STATUS_WORDS[status] ?? status}. This page updates by itself.
    </p>
  );
}
