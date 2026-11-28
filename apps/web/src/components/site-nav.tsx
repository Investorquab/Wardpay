'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { WalletButton } from './wallet-button';

/** Named by who you are: a business paying bills, or a vendor getting paid. */
const LINKS: Array<{ href: string; label: string; match: (p: string) => boolean }> = [
  { href: '/app', label: 'Pay bills', match: (p) => p.startsWith('/app') },
  { href: '/vendor', label: 'Get paid', match: (p) => p.startsWith('/vendor') },
  { href: '/registry', label: 'Look up a vendor', match: (p) => p.startsWith('/registry') },
];

export function SiteNav() {
  const path = usePathname() ?? '/';
  return (
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
      <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
        <WardMark />
        Wardpay
      </Link>
      <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium">
        {LINKS.map((l) => {
          const active = l.match(path);
          return (
            <Link
              key={l.href}
              href={l.href}
              aria-current={active ? 'page' : undefined}
              className={
                active ? 'font-bold underline decoration-2 underline-offset-[6px]' : 'hover:underline'
              }
            >
              {l.label}
            </Link>
          );
        })}
        <WalletButton />
      </nav>
    </header>
  );
}

/** A lock's ward plate, seen from the front. */
function WardMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="11" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
      <path
        d="M11 5v7m-3-3h6m-3 3v5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
