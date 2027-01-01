import path from 'node:path';
import type { NextConfig } from 'next';
import { DEPLOY_TAG } from './lib/schemas/common';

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

// M19b (EDG-02, 02 §6.5): files of public/ that keep their name from build to build. A browser keeps one a day; the
// CDN keeps it until a deploy clears the tag. Every address loads them, and the build's own files, from one host
// (`NEXT_PUBLIC_ASSET_URL`), so a font or a wasm file must say that another host may read it.
const SHARED_FILES = ['/mediapipe/:path*', '/excalidraw/:path*'];
const ANY_HOST = { key: 'Access-Control-Allow-Origin', value: '*' };

const nextConfig: NextConfig = {
  // The school artwork is the one picture still resized, being shown at many widths. With a host for static files, the
  // build names it by that host, which the resizer must be told it may fetch from.
  ...(process.env.NEXT_PUBLIC_ASSET_URL && {
    assetPrefix: process.env.NEXT_PUBLIC_ASSET_URL,
    images: { remotePatterns: [new URL(`${process.env.NEXT_PUBLIC_ASSET_URL}/_next/static/media/**`)] },
  }),
  cacheComponents: true,
  partialPrefetching: true,
  // M18: how long a browser may keep a page region it has loaded, and so may load it ahead of a click. Thirty
  // seconds is the least a prefetch may live; the server keeps nothing under this name (`'use cache: private'`).
  cacheLife: {
    screen: { stale: 60 },
    // M18 T2: the server-side cached reads. A tag expires an entry the moment its data changes; if that is
    // ever missed, an entry is refreshed in the background after five minutes and is gone after an hour.
    facts: { stale: 300, revalidate: 300, expire: 3600 },
    // M21: the reads behind the pages that sell, the same for everyone and read signed out. A tag expires an entry when
    // a page, a price or a review changes; what no tag tells of (a workspace's new name or logo) shows within a minute.
    public: { stale: 300, revalidate: 60, expire: 3600 },
  },
  // M18 T2: `'use cache'` entries stay in each process's memory, and a tag's expiry reaches every process through Redis.
  cacheHandlers: { default: path.join(process.cwd(), 'cache-handler.mjs') },
  output: 'standalone',
  // bullmq loads ioredis with a dynamic require that the bundler cannot follow.
  serverExternalPackages: ['bullmq', 'ioredis'],
  // The types are checked by `npm run typecheck`, before every push and on GitHub at every push, never by the build: that
  // check needs 3 GB of memory, and the server that builds has 3.8 GB in all and serves the site from it meanwhile.
  typescript: { ignoreBuildErrors: true },
  // CSV imports (5,000 rows at most) post the file inside the action request; files themselves never do.
  // The icon package is a barrel of every icon; Next rewrites its imports to per-icon modules (lucide was on Next's default list, Phosphor is not).
  // M18: pages hold the current screen until the next one is ready and show no skeleton of their own, which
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
  headers: async () => [
    { source: '/:path*', headers: SECURITY_HEADERS },
    // M25 (SIT-04): the landing page's editor shows the draft as the real page, in a frame of its own. The last rule
    // for a header wins, so this path alone may be framed, and only by a page of the same site.
    {
      source: '/site/preview',
      headers: [
        {
          key: 'Content-Security-Policy',
          value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'",
        },
      ],
    },
    { source: '/_next/static/:path*', headers: [ANY_HOST] },
    // M20c: the page a test at the edge is taken on, the same for everyone, names this build's scripts.
    { source: '/take', headers: [{ key: 'Cache-Tag', value: DEPLOY_TAG }] },
    // M19b (02 §6.5): so does a route's frame loaded ahead of a click, which the CDN keeps too. A browser on the new
    // build takes no frame of an older one, so one that outlived a deploy would cost every visitor the quick navigation.
    {
      source: '/:path*',
      has: [{ type: 'header', key: 'next-router-segment-prefetch' }],
      headers: [{ key: 'Cache-Tag', value: DEPLOY_TAG }],
    },
    ...SHARED_FILES.map((source) => ({
      source,
      headers: [
        ANY_HOST,
        { key: 'Cache-Control', value: 'public, max-age=86400, s-maxage=31536000' },
        { key: 'Cache-Tag', value: DEPLOY_TAG },
      ],
    })),
  ],
};

export default nextConfig;
