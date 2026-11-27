import Link from 'next/link';
import { WalletButton } from './wallet-button';

export function SiteNav() {
  return (
    <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
      <Link href="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
        <WardMark />
        Wardpay
      </Link>
      <nav className="flex flex-wrap items-center gap-4 text-sm font-medium">
        <Link href="/app" className="hover:underline">
          Invoices
        </Link>
        <Link href="/vendor" className="hover:underline">
          For vendors
        </Link>
        <Link href="/registry" className="hover:underline">
          Registry
        </Link>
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
