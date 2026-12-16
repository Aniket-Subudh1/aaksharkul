import path from 'node:path';
import type { NextConfig } from 'next';

const SECURITY_HEADERS = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()',
  },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // M18 (02 §5.5): how long a browser may keep a page region it has loaded, and so may load it ahead of a click. Thirty
  // seconds is the least a prefetch may live; the server keeps nothing under this name (`'use cache: private'`).
  cacheLife: {
    screen: { stale: 60 },
    // M18 T2 (02 §5.3): the server-side cached reads. A tag expires an entry the moment its data changes; if that is
    // ever missed, an entry is refreshed in the background after five minutes and is gone after an hour.
    facts: { stale: 300, revalidate: 300, expire: 3600 },
  },
  // M18 T2: `'use cache'` entries stay in each process's memory, and a tag's expiry reaches every process through Redis.
  cacheHandlers: { default: path.join(process.cwd(), 'cache-handler.mjs') },
  output: 'standalone',
  // bullmq loads ioredis with a dynamic require that the bundler cannot follow.
  serverExternalPackages: ['bullmq', 'ioredis'],
  // CSV imports (06 §8: 5,000 rows) post the file inside the action request; files themselves never do (04 §3 S6).
  // The icon package is a barrel of every icon; Next rewrites its imports to per-icon modules (lucide was on Next's default list, Phosphor is not).
  // M18 (02 §5.1): pages hold the current screen until the next one is ready and show no skeleton of their own, which
  // Next's development checks would report on every page as a navigation that blocks. Only a segment that exports
  // `instant` is checked.
  experimental: {
    serverActions: { bodySizeLimit: '2mb' },
    optimizePackageImports: ['@phosphor-icons/react'],
    instantInsights: { validationLevel: 'manual-warning' },
    // `instant()` in tests/e2e/navigation.spec.ts needs Next's testing API in the build it runs against. Only a build
    // made for the browser tests asks for it (`npm run build:e2e`); a deployed build never has it.
    exposeTestingApiInProductionBuild: process.env.EXPOSE_TESTING_API === '1',
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  headers: async () => [{ source: '/:path*', headers: SECURITY_HEADERS }],
};

export default nextConfig;
