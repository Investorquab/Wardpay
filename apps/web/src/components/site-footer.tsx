import Link from 'next/link';

export function SiteFooter() {
  return (
    <footer className="mx-auto mt-8 flex max-w-6xl flex-wrap gap-x-6 gap-y-2 border-t border-rule px-4 py-6 text-sm text-ink-soft sm:px-6">
      <Link href="/#how" className="hover:text-ink hover:underline">
        How it works
      </Link>
      <Link href="/setup" className="hover:text-ink hover:underline">
        Run your own Wardpay
      </Link>
      <a href="https://github.com/Investorquab/Wardpay" className="hover:text-ink hover:underline">
        Source code
      </a>
      <span>Testnet only. Not audited by a third party.</span>
    </footer>
  );
}
