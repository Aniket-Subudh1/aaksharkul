import 'server-only';
import { addressUrl, ownUrl } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// A workspace as a link names it: its address and, while one is connected, its own domain (M25, SIT-03).
export type Place = { slug: string; domain?: string | null };

// M19 T7b (§8.8): a page of a workspace, for every link a student follows (a test's link, an invitation, a course's
// plan, a meeting they take part in): on its own domain while that is connected, else on its address. The worker builds
// its e-mails with it too.
export function workspaceUrl(place: Place, path: string): string {
  const { APP_URL, SITE_DOMAIN } = env();
  return place.domain ? ownUrl(place.domain, path, APP_URL) : addressUrl(place.slug, path, APP_URL, SITE_DOMAIN);
}
