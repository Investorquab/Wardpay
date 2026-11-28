import type { Metadata } from 'next';
import { Public_Sans } from 'next/font/google';
import { Providers } from '@/components/providers';
import { SiteFooter } from '@/components/site-footer';
import { SiteNav } from '@/components/site-nav';
import './globals.css';

const publicSans = Public_Sans({
  subsets: ['latin'],
  variable: '--font-public-sans',
  weight: ['400', '500', '600', '800'],
});

export const metadata: Metadata = {
  title: 'Wardpay: pay the vendor, not the impostor',
  description:
    'A payment agent for HSP on HSK Chain. It pays other agents’ invoices only to payout addresses vendors registered on chain, where any change waits 72 hours in public.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={publicSans.variable}>
      <body className="antialiased">
        {/* Rough edge for the rubber stamps. */}
        <svg width="0" height="0" aria-hidden="true" className="absolute">
          <filter id="stamp-ink">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="2.2" />
          </filter>
        </svg>
        <Providers>
          <SiteNav />
          {children}
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
