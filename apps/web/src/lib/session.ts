'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useConnection, useSignMessage } from 'wagmi';
import { api } from './api';

export interface Company {
  id: string;
  name: string;
  open: boolean;
  member: boolean;
}

export interface Me {
  wallet: `0x${string}` | null;
  payers: Company[];
}

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me') });
}

/** Sign in with the connected wallet: sign a free message, get an HttpOnly session cookie. */
export function useSignIn() {
  const { address } = useConnection();
  const sign = useSignMessage();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const signIn = useCallback(async () => {
    if (!address) return;
    setError(null);
    setPending(true);
    try {
      const { message } = await api<{ message: string }>('/api/auth/challenge', {
        method: 'POST',
        body: JSON.stringify({ address }),
      });
      const signature = await sign.mutateAsync({ message });
      await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ message, signature }) });
      await qc.invalidateQueries();
    } catch (e) {
      setError(e instanceof Error ? (e.message.split('\n')[0] ?? 'Sign-in failed.') : String(e));
    } finally {
      setPending(false);
    }
  }, [address, sign, qc]);

  const signOut = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    await qc.invalidateQueries();
  }, [qc]);

  return { signIn, signOut, error, pending };
}

const KEY = 'wardpay.company';

/** The company being viewed: ?company= in the URL, else the last one picked, else the first. */
export function useCompany(payers: Company[] | undefined) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    let id: string | null = null;
    try {
      id = new URLSearchParams(window.location.search).get('company') ?? localStorage.getItem(KEY);
    } catch {
      // storage can be unavailable; fall back to the first company
    }
    setPicked(id);
  }, []);
  const current = payers?.find((p) => p.id === picked) ?? payers?.[0] ?? null;
  const choose = useCallback((id: string) => {
    setPicked(id);
    try {
      localStorage.setItem(KEY, id);
      const url = new URL(window.location.href);
      url.searchParams.set('company', id);
      window.history.replaceState(null, '', url);
    } catch {
      // ignore
    }
  }, []);
  return { current, choose };
}
