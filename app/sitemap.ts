import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { hereUrl, requestHost, schoolOf } from '@/lib/auth/host';
import { getStoreState } from '@/lib/data/platform-settings';
import { getSitemap } from '@/lib/data/store-public';
import { env } from '@/lib/env';
import { POLICIES } from '@/lib/schemas/store';

// M25 (SIT-05): the pages a search engine may list, by the host it asks: the marketplace and the legal pages on the main
// site, a workspace's page and what it sells on its address, or on its own domain once it has one. Empty wherever
// `robots.txt` lets it read nothing.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const place = await requestHost();
  if (!place || !(await getStoreState()).open) return [];
  if (place.kind.at === 'main') {
    const { APP_URL } = env();
    return ['/explore', ...POLICIES.map((policy) => `/legal/${policy}`), '/legal/contact'].map((path) => ({
      url: new URL(path, APP_URL).href,
    }));
  }
  const { slug } = place.kind;
  // At an address whose workspace has its own domain every page leads there: the list is the domain's.
  const domain = (await schoolOf(slug))?.domain;
  if (domain && domain !== place.host) return [];
  const pages = await getSitemap(slug);
  if (!pages?.length) return [];
  return [
    { url: hereUrl(place, '/') },
    ...pages.map((page) => ({ url: hereUrl(place, `/c/${page.slug}`), lastModified: page.changedAt })),
  ];
}
