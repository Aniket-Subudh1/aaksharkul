import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import { workspaceUrl } from '@/lib/auth/address';
import { requestHost } from '@/lib/auth/host';
import { getStoreState } from '@/lib/data/platform-settings';
import { getSitemap } from '@/lib/data/store-public';
import { env } from '@/lib/env';
import { POLICIES } from '@/lib/schemas/store';

// M25 (SIT-05): the pages a search engine may list, by the host it asks: the marketplace and the legal pages on the main
// site, a workspace's page and what it sells on its address. Empty wherever `robots.txt` lets it read nothing.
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
  const pages = await getSitemap(slug);
  if (!pages?.length) return [];
  return [
    { url: workspaceUrl(slug, '/') },
    ...pages.map((page) => ({ url: workspaceUrl(slug, `/c/${page.slug}`), lastModified: page.changedAt })),
  ];
}
