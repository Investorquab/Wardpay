'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useConnection } from 'wagmi';
import { api } from '@/lib/api';
import { short } from '@/lib/format';
import { type Company, type Me, useSignIn } from '@/lib/session';

/**
 * Which company you're looking at, who you're signed in as, and how to get your own company.
 * Signing in is a free message signature; it never moves funds.
 */
export function CompanyBar({
  me,
  current,
  onChoose,
  active,
}: {
  me: Me | undefined;
  current: Company | null;
  onChoose: (id: string) => void;
  active: 'invoices' | 'vendors';
}) {
  const { address, isConnected } = useConnection();
  const { signIn, signOut, error, pending } = useSignIn();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const qc = useQueryClient();
  const signedIn = Boolean(me?.wallet);
  const mismatch = signedIn && address && me?.wallet && address.toLowerCase() !== me.wallet.toLowerCase();

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    try {
      const r = await api<{ payer: Company }>('/api/payers', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      setName('');
      setCreating(false);
      await qc.invalidateQueries({ queryKey: ['me'] });
      onChoose(r.payer.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="sheet mb-6 p-4" aria-label="Company and sign-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="company" className="text-sm text-ink-soft">
            Company
          </label>
          <select
            id="company"
            value={current?.id ?? ''}
            onChange={(e) => onChoose(e.target.value)}
            className="rounded border border-rule bg-sheet px-2 py-1.5 font-semibold"
          >
            {(me?.payers ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.open ? ' (open demo)' : ''}
              </option>
            ))}
          </select>
          {current ? (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(current.id).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
              className="rounded border border-rule px-2 py-1 text-sm hover:border-ink"
              title="Vendors put this on their invoices so they reach you"
            >
              Payer ID <code>{current.id}</code> {copied ? '(copied)' : ''}
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {signedIn ? (
            <>
              <span className="text-ink-soft">Signed in as {short(me?.wallet ?? '')}</span>
              <button
                type="button"
                onClick={() => void signOut()}
                className="rounded border border-rule px-2 py-1 hover:border-ink"
              >
                Sign out
              </button>
            </>
          ) : isConnected ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => void signIn()}
              className="rounded bg-ink px-3 py-1.5 font-semibold text-paper disabled:opacity-50"
            >
              {pending ? 'Check your wallet…' : 'Sign in with this wallet'}
            </button>
          ) : (
            <span className="text-ink-soft">Connect a wallet to sign in.</span>
          )}
        </div>
      </div>

      <nav className="mt-3 flex flex-wrap gap-4 text-sm font-semibold" aria-label="Company pages">
        <Link
          href={`/app${current ? `?company=${encodeURIComponent(current.id)}` : ''}`}
          aria-current={active === 'invoices' ? 'page' : undefined}
          className={active === 'invoices' ? 'underline underline-offset-4' : 'text-ink-soft hover:text-ink'}
        >
          Invoices
        </Link>
        <Link
          href={`/app/vendors${current ? `?company=${encodeURIComponent(current.id)}` : ''}`}
          aria-current={active === 'vendors' ? 'page' : undefined}
          className={active === 'vendors' ? 'underline underline-offset-4' : 'text-ink-soft hover:text-ink'}
        >
          Vendors and team
        </Link>
      </nav>

      {current?.open ? (
        <p className="mt-3 text-sm text-ink-soft">
          This is the open demo company: anyone can see and pay its invoices, so it’s safe to experiment.{' '}
          {signedIn
            ? 'Create your own company to keep invoices private.'
            : 'Sign in to create a private company of your own.'}
        </p>
      ) : null}
      {mismatch ? (
        <p className="mt-2 text-sm text-wait">
          Your wallet now shows {short(address ?? '')}, but you signed in as {short(me?.wallet ?? '')}.
          Payments for a private company must come from the signed-in wallet.
        </p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-refuse">{error}</p> : null}

      {signedIn ? (
        creating ? (
          <form onSubmit={create} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="flex flex-col text-sm">
              <span className="text-ink-soft">Company name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={64}
                className="rounded border border-rule bg-sheet px-2 py-1.5"
              />
            </label>
            <button type="submit" className="rounded bg-ink px-3 py-1.5 text-sm font-semibold text-paper">
              Create company
            </button>
            <button type="button" onClick={() => setCreating(false)} className="px-2 py-1.5 text-sm">
              Cancel
            </button>
            {createError ? <p className="w-full text-sm text-refuse">{createError}</p> : null}
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="mt-3 text-sm font-semibold text-approve underline-offset-4 hover:underline"
          >
            Create a company
          </button>
        )
      ) : null}
    </section>
  );
}
