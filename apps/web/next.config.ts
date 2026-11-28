import type { NextConfig } from 'next';

/**
 * Content-Security-Policy: scripts, styles and fonts from this site only; network calls to this site
 * and the public RPCs the browser wallet code reads; no framing, plugins or foreign form targets.
 * 'unsafe-inline' is needed for Next.js's inline bootstrap scripts (no per-request nonces here).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https://testnet.hsk.xyz https://mainnet.hsk.xyz https://ethereum-sepolia-rpc.publicnode.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  // One self-contained Node server for the VPS (HSP only accepts calls from its allowlisted IP).
  output: 'standalone',
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  poweredByHeader: false,
  async headers() {
    return process.env.NODE_ENV === 'production'
      ? [{ source: '/:path*', headers: [{ key: 'Content-Security-Policy', value: CSP }] }]
      : [];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
