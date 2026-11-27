import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // One self-contained Node server for the VPS (HSP only accepts calls from its allowlisted IP).
  output: 'standalone',
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  poweredByHeader: false,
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
