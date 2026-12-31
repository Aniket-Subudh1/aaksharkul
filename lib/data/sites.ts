import 'server-only';
import { requireOneOf } from '@/lib/auth/modules';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { addressUrl, ownUrl } from '@/lib/domain/hosts';
import { connectName } from '@/lib/domain/sites';
import { env } from '@/lib/env';
import { SiteDomain } from '@/lib/models/site-domain';
import { Workspace } from '@/lib/models/workspace';
import type { DomainStatus } from '@/lib/schemas/sites';
import { withWorkspace } from '@/lib/tenancy';

// M25 (SIT-01, SIT-02): the own-domain add-on as its workspace's Settings show it.
export type SiteSection = {
  // Whether the workspace has the add-on, when its Owner asked for it, and its last paid day.
  on: boolean;
  requestedAt: Date | null;
  paidUntil: Date | null;
  // What the add-on costs a year, in paise and before GST; null while the platform has named no price.
  price: number | null;
  // The free address, as its students type it.
  address: string;
  domain: {
    host: string;
    // Where it opens once it is connected.
    url: string;
    status: DomainStatus;
    // The one record its provider needs: the domain points to this name.
    pointsTo: string;
    // Whether its record was found: what it then waits for is its certificate, not anything its owner does.
    seen: boolean;
    // What is wrong, in words for whoever set it up.
    reason: string | null;
    checkedAt: Date | null;
  } | null;
  // What this viewer may do here: ask for the add-on, and set the domain up.
  may: { ask: boolean; manage: boolean };
};

export async function getSiteSection(): Promise<SiteSection> {
  const { viewer } = await requireOneOf(['workspace.settings', 'site.manage']);
  await db();
  const { APP_URL, SITE_DOMAIN } = env();
  const [workspace, domain, addon] = await Promise.all([
    Workspace.findById(viewer.workspace?.id, { slug: 1, modules: 1, siteRequestedAt: 1, sitePaidUntil: 1 }).lean(),
    SiteDomain.findOne({}, { host: 1, token: 1, status: 1, reason: 1, checkedAt: 1, seenAt: 1 }).lean(),
    getPlatformSetting('addon'),
  ]);
  const on = workspace?.modules.includes('site') ?? false;
  return {
    on,
    requestedAt: workspace?.siteRequestedAt ?? null,
    paidUntil: workspace?.sitePaidUntil ?? null,
    price: addon.price,
    address: workspace ? new URL(addressUrl(workspace.slug, '/', APP_URL, SITE_DOMAIN)).host : '',
    domain:
      on && domain
        ? {
            host: domain.host,
            url: ownUrl(domain.host, '/', APP_URL),
            status: domain.status,
            pointsTo: connectName(domain.token, SITE_DOMAIN),
            seen: Boolean(domain.seenAt),
            reason: domain.reason ?? null,
            checkedAt: domain.checkedAt ?? null,
          }
        : null,
    may: { ask: viewer.permissions.has('workspace.settings'), manage: viewer.permissions.has('site.manage') },
  };
}

// The kept read of a workspace's own domain forgets what it knew: after the workspace's address or its modules changed.
export async function expireOwnHost(workspaceId: string): Promise<void> {
  const domain = await withWorkspace(workspaceId, () => SiteDomain.findOne({}, { host: 1 }).lean());
  if (domain) await expireTags([cacheTags.siteHost(domain.host)]);
}
