import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { workspaceUrl } from '@/lib/auth/address';
import { slugAt } from '@/lib/auth/host';
import { requireModule, requireOneOf } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { getSiteCards, listOnSale, newestOnSale, type PublicReview, type StoreCard } from '@/lib/data/store-public';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { brandOf, type Brand } from '@/lib/domain/brand';
import { addressUrl, ownUrl } from '@/lib/domain/hosts';
import { connectName, defaultSiteConfig, sitePictures } from '@/lib/domain/sites';
import { fileUuid } from '@/lib/domain/uploads';
import { env } from '@/lib/env';
import { Listing } from '@/lib/models/listing';
import { Site } from '@/lib/models/site';
import { SiteDomain } from '@/lib/models/site-domain';
import { Workspace } from '@/lib/models/workspace';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { SiteConfig, type DomainStatus } from '@/lib/schemas/sites';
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
  // Its landing page (SIT-04): whether the address shows one, and since when.
  page: { on: boolean; publishedAt: Date | null };
  // What this viewer may do here: ask for the add-on, and set the domain and the site up.
  may: { ask: boolean; manage: boolean };
};

export async function getSiteSection(): Promise<SiteSection> {
  const { viewer } = await requireOneOf(['workspace.settings', 'site.manage']);
  await db();
  const { APP_URL, SITE_DOMAIN } = env();
  const [workspace, domain, addon, page] = await Promise.all([
    Workspace.findById(viewer.workspace?.id, { slug: 1, modules: 1, siteRequestedAt: 1, sitePaidUntil: 1 }).lean(),
    SiteDomain.findOne({}, { host: 1, token: 1, status: 1, reason: 1, checkedAt: 1, seenAt: 1 }).lean(),
    getPlatformSetting('addon'),
    Site.findOne({}, { on: 1, publishedAt: 1 }).lean(),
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
    page: { on: (on && page?.on) ?? false, publishedAt: page?.publishedAt ?? null },
    may: { ask: viewer.permissions.has('workspace.settings'), manage: viewer.permissions.has('site.manage') },
  };
}

// The kept read of a workspace's own domain forgets what it knew: after the workspace's address or its modules changed.
export async function expireOwnHost(workspaceId: string): Promise<void> {
  const domain = await withWorkspace(workspaceId, () => SiteDomain.findOne({}, { host: 1 }).lean());
  if (domain) await expireTags([cacheTags.siteHost(domain.host)]);
}

// M25 (SIT-04): a workspace's landing page as its editor opens it.
export type SiteEditor = {
  // The draft; before anything was saved, the page a workspace starts from.
  config: SiteConfig;
  // Whether the address shows a published page, and since when the one it shows.
  on: boolean;
  publishedAt: Date | null;
  // The draft is not what the address shows: nothing is published, or it was changed since.
  changed: boolean;
  // Its logo by its key, which its members read through `/api/files`; null while it shows its building.
  workspace: { name: string; kind: WorkspaceKind; logoKey: string | null };
  // Where the page opens: the workspace's own domain while one is connected, else its address.
  url: string;
  // What its Courses section names, as the editor lists it. One no longer on sale stays on the list, and is not shown.
  chosen: { id: string; title: string; onSale: boolean }[];
};

export async function getSiteEditor(): Promise<SiteEditor> {
  const viewer = await requireViewer('site.manage');
  await requireModule('site');
  await db();
  const [site, workspace] = await Promise.all([
    Site.findOne({}, { draft: 1, published: 1, on: 1, publishedAt: 1 }).lean(),
    Workspace.findById(viewer.workspace?.id, { name: 1, slug: 1, domain: 1, kind: 1, brand: 1 }).lean(),
  ]);
  const name = workspace?.name ?? '';
  const kept = SiteConfig.safeParse(site?.draft);
  const config = kept.success ? kept.data : defaultSiteConfig(name, await newestOnSale());
  const ids = config.sections.courses.listingIds;
  const listings = await Listing.find({ _id: { $in: ids } }, { title: 1, status: 1, workspaceActive: 1 }).lean();
  const byId = new Map(listings.map((listing) => [String(listing._id), listing]));
  const on = site?.on ?? false;
  return {
    config,
    on,
    publishedAt: site?.publishedAt ?? null,
    changed: !on || JSON.stringify(SiteConfig.safeParse(site?.published).data) !== JSON.stringify(config),
    workspace: { name, kind: workspace?.kind ?? 'individual', logoKey: workspace?.brand?.logoKey ?? null },
    url: workspace ? workspaceUrl(workspace, '/') : '',
    chosen: ids.flatMap((id) => {
      const listing = byId.get(id);
      return listing
        ? [{ id, title: listing.title, onSale: listing.status === 'published' && listing.workspaceActive }]
        : [];
    }),
  };
}

// The draft as the page it would be, for the editor's preview: the same parts the address shows, read now.
export async function getSitePreview(): Promise<{
  workspace: SiteEditor['workspace'];
  config: SiteConfig;
  cards: StoreCard[];
  reviews: PublicReview[];
  onSale: number;
}> {
  const { config, workspace } = await getSiteEditor();
  const workspaceId = (await requireViewer('site.manage')).workspace?.id ?? '';
  const { courses, reviews } = config.sections;
  const [shown, all] = await Promise.all([
    courses.on ? getSiteCards(workspaceId, courses.listingIds) : { cards: [], reviews: [] },
    listOnSale('', 1),
  ]);
  return { workspace, config, cards: shown.cards, reviews: reviews.on ? shown.reviews : [], onSale: all.total };
}

// What the workspace has on sale, for the editor's list to choose its Courses section from.
export async function findSiteListings(q: string, page: number) {
  await requireViewer('site.manage');
  await requireModule('site');
  await db();
  return listOnSale(q, page);
}

// The landing page an address shows: the workspace's, while it is active, has the add-on and has one published.
// `at` is the address's name or the workspace's own domain, as for what it sells. Kept, and forgotten with the
// workspace's own page: at Publish site and Take site offline, and whenever what it sells or how it looks changes.
export type PublishedSite = {
  workspace: { id: string; slug: string; domain: string | null; kind: WorkspaceKind; brand: Brand };
  config: SiteConfig;
};

async function readSite(at: string): Promise<PublishedSite | null> {
  'use cache';
  cacheLife('public');
  const slug = await slugAt(at);
  if (!slug) return null;
  await db();
  const workspace = await Workspace.findOne(
    { slug },
    { name: 1, kind: 1, brand: 1, domain: 1, status: 1, modules: 1 },
  ).lean();
  if (!workspace) return null;
  const id = String(workspace._id);
  // Tagged before anything is answered: "no page here" is forgotten too when the workspace gets the add-on, comes back
  // from a suspension, or publishes.
  cacheTag(cacheTags.storeWorkspace(id));
  if (workspace.status !== 'active' || !workspace.modules.includes('site')) return null;
  const site = await withWorkspace(id, () => Site.findOne({ on: true }, { published: 1 }).lean());
  const config = SiteConfig.safeParse(site?.published);
  if (!config.success) return null;
  const { name, kind, brand } = workspace;
  const domain = workspace.domain ?? null;
  return {
    workspace: {
      id,
      slug,
      domain,
      kind,
      brand: brandOf({ name, kind, brand, ownerEmail: null }, workspaceUrl({ slug, domain }, '')),
    },
    config: config.data,
  };
}

// With what its Courses and Reviews sections show now: the chosen pages still on sale, and the newest good reviews of
// them.
export async function getPublishedSite(
  at: string,
): Promise<(PublishedSite & { cards: StoreCard[]; reviews: PublicReview[] }) | null> {
  const site = await readSite(at);
  if (!site) return null;
  const { courses, reviews } = site.config.sections;
  const shown = courses.on ? await getSiteCards(site.workspace.id, courses.listingIds) : { cards: [], reviews: [] };
  return { ...site, cards: shown.cards, reviews: reviews.on ? shown.reviews : [] };
}

// A picture of the page published at an address, by the file's own id: its key, or null for any other file.
export async function sitePictureAt(at: string, id: string): Promise<string | null> {
  const site = await readSite(at);
  return site ? (sitePictures(site.config).find((key) => fileUuid(key) === id) ?? null) : null;
}
