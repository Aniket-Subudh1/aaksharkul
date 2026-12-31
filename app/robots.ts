import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { workspaceUrl } from '@/lib/auth/address';
import { requestHost } from '@/lib/auth/host';
import { getStoreState } from '@/lib/data/platform-settings';
import { getSitemap } from '@/lib/data/store-public';
import { env } from '@/lib/env';

// M25 (SIT-05): what a search engine may read, by the host it asks. Nothing on a host that is no address of ours, on an
// address that sells nothing, and anywhere while selling is not open. Else the pages that are the same for everyone and
// what they are drawn with; never a page that needs a session, nor a checkout.
const NOTHING: MetadataRoute.Robots = { rules: { userAgent: '*', disallow: '/' } };
const DRAWN_WITH = ['/_next/', '/api/covers/', '/api/address/logo', '/api/address/icon', '/icon.png', '/favicon.ico'];

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  const place = await requestHost();
  if (!place || !(await getStoreState()).open) return NOTHING;
  if (place.kind.at === 'main') {
    return {
      rules: { userAgent: '*', allow: ['/explore', '/legal/', ...DRAWN_WITH], disallow: '/' },
      sitemap: new URL('/sitemap.xml', env().APP_URL).href,
    };
  }
  const { slug } = place.kind;
  if (!(await getSitemap(slug))?.length) return NOTHING;
  return {
    rules: { userAgent: '*', allow: ['/$', '/?page=', '/c/', ...DRAWN_WITH], disallow: ['/', '/c/*/buy'] },
    sitemap: workspaceUrl(slug, '/sitemap.xml'),
  };
}
