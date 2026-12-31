import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { workspaceUrl } from '@/lib/auth/address';
import { requestHost } from '@/lib/auth/host';
import { getStoreState } from '@/lib/data/platform-settings';
import { getSitemap } from '@/lib/data/store-public';
import { env } from '@/lib/env';

// M25 (SIT-05): what a search engine may read, by the host it asks. Nothing on a host that is no address of ours, on an
// address that sells nothing, and anywhere while selling is not open. Else the pages that are the same for everyone,
// what they are drawn with, and the list of them, which is read only where it is allowed; never a page that needs a
// session, nor a checkout.
const NOTHING: MetadataRoute.Robots = { rules: { userAgent: '*', disallow: '/' } };
const BESIDE_PAGES = [
  '/sitemap.xml',
  '/_next/',
  '/api/covers/',
  '/api/address/logo',
  '/api/address/icon',
  '/icon.png',
  '/favicon.ico',
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const place = await requestHost();
  if (!place || !(await getStoreState()).open) return NOTHING;
  if (place.kind.at === 'main') {
    return {
      rules: { userAgent: '*', allow: ['/explore', '/legal/', ...BESIDE_PAGES], disallow: '/' },
      sitemap: new URL('/sitemap.xml', env().APP_URL).href,
    };
  }
  const { slug } = place.kind;
  if (!(await getSitemap(slug))?.length) return NOTHING;
  return {
    // An address's own page with whatever a link added to it (`/?page=2`, a campaign's mark); the tab's icon there is
    // its kind's building.
    rules: {
      userAgent: '*',
      allow: ['/$', '/?', '/c/', '/art/tile-', ...BESIDE_PAGES],
      disallow: ['/', '/c/*/buy'],
    },
    sitemap: workspaceUrl(slug, '/sitemap.xml'),
  };
}
