import 'server-only';
import { addressUrl } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// M19 T7b (§8.8): a page on a workspace's address, for every link a student follows (a test's link, an invitation, a
// course's plan, a meeting they take part in). The worker builds its e-mails with it too.
export function workspaceUrl(slug: string, path: string): string {
  const { APP_URL, SITE_DOMAIN } = env();
  return addressUrl(slug, path, APP_URL, SITE_DOMAIN);
}
