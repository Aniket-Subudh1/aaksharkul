import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { isValidObjectId, type Types } from 'mongoose';
import { workspaceUrl } from '@/lib/auth/address';
import { slugAt } from '@/lib/auth/host';
import { cacheTags } from '@/lib/cache-tags';
import { readLessonTree } from '@/lib/data/content';
import { roomFor } from '@/lib/data/enrolment';
import { getStoreState } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { brandOf, type Brand } from '@/lib/domain/brand';
import type { JoinState } from '@/lib/domain/runs';
import { accessFrom } from '@/lib/domain/store';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Review } from '@/lib/models/review';
import { Workspace } from '@/lib/models/workspace';
import type { LessonKind } from '@/lib/schemas/content';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { SITE_LIMITS } from '@/lib/schemas/sites';
import type { Access, Pricing, SaleItem } from '@/lib/schemas/store';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M21 (STO-02, STO-03): what anyone may read signed out: the marketplace, a workspace's page and the page that sells
// one thing. Nothing here reads a session or a cookie, so each read is the same for everybody and is cached; only a
// page on sale, of a workspace that is active and sells, is ever answered.

// Twelve a page (the owner, 27 Dec 2026): four across on a laptop, three on a tablet, slim rows on a phone, so the
// page stays within two screens on each (UX-23).
export const MARKET_PAGE = 12;
export const REVIEWS_PAGE = 10;
export type MarketOrder = 'newest' | 'rated';

const ON_SALE = { status: 'published', workspaceActive: true } as const;
const CARD = {
  workspaceId: 1,
  item: 1,
  slug: 1,
  title: 1,
  summary: 1,
  pricing: 1,
  price: 1,
  coverKey: 1,
  ratingAvg: 1,
  ratingCount: 1,
} as const;

export type StoreCard = {
  id: string;
  item: SaleItem;
  slug: string;
  title: string;
  summary: string;
  pricing: Pricing;
  // Paise.
  price: number;
  cover: boolean;
  rating: { avg: number; count: number };
};
export type MarketCard = StoreCard & { workspace: { slug: string; name: string } };

type CardDoc = {
  _id: unknown;
  item: SaleItem;
  slug: string;
  title: string;
  summary?: string | null;
  pricing: Pricing;
  price: number;
  coverKey?: string | null;
  ratingAvg: number;
  ratingCount: number;
};
const card = (listing: CardDoc): StoreCard => ({
  id: String(listing._id),
  item: listing.item,
  slug: listing.slug,
  title: listing.title,
  summary: listing.summary ?? '',
  pricing: listing.pricing,
  price: listing.price,
  cover: Boolean(listing.coverKey),
  rating: { avg: listing.ratingAvg, count: listing.ratingCount },
});

// One page of the marketplace. With words to search for, the best match first; else the newest, or the best rated
// among those with at least five ratings.
async function readMarket(q: string, order: MarketOrder, page: number): Promise<{ rows: MarketCard[]; total: number }> {
  'use cache';
  cacheLife('public');
  cacheTag(cacheTags.market());
  await db();
  return acrossWorkspaces(async () => {
    const filter = q
      ? { ...ON_SALE, $text: { $search: q } }
      : order === 'rated'
        ? { ...ON_SALE, ratingCount: { $gte: 5 } }
        : ON_SALE;
    const found = q
      ? Listing.find(filter, { ...CARD, score: { $meta: 'textScore' } }).sort({ score: { $meta: 'textScore' } })
      : Listing.find(filter, CARD).sort(order === 'rated' ? { ratingAvg: -1, _id: -1 } : { publishedAt: -1, _id: -1 });
    const [listings, total] = await Promise.all([
      found
        .skip((page - 1) * MARKET_PAGE)
        .limit(MARKET_PAGE)
        .lean(),
      Listing.countDocuments(filter),
    ]);
    const workspaces = await Workspace.find(
      { _id: { $in: listings.map((listing) => listing.workspaceId) } },
      { slug: 1, name: 1 },
    ).lean();
    const byId = new Map(workspaces.map((workspace) => [String(workspace._id), workspace]));
    const rows = listings.flatMap((listing) => {
      const workspace = byId.get(String(listing.workspaceId));
      return workspace ? [{ ...card(listing), workspace: { slug: workspace.slug, name: workspace.name } }] : [];
    });
    return { rows, total };
  });
}

export async function getMarketplace(ask: {
  q: string;
  order: MarketOrder;
  page: number;
}): Promise<{ open: boolean; rows: MarketCard[]; total: number }> {
  if (!(await getStoreState()).open) return { open: false, rows: [], total: 0 };
  return { open: true, ...(await readMarket(ask.q.trim().slice(0, 80), ask.order, ask.page)) };
}

// `domain` is its own domain while one is connected: every address of its pages is built from the two. `ownName` is a
// workspace with the add-on, whose pages do not name us but as the seller (M25, SIT-06).
export type StoreWorkspace = {
  id: string;
  slug: string;
  domain: string | null;
  ownName: boolean;
  kind: WorkspaceKind;
  brand: Brand;
};

// The workspace at an address, if it is active and sells. `at` is what `proxy.ts` put in the path: the address's name
// or (M25) the workspace's own domain, which is served only while the workspace has the add-on. Its Owner's e-mail is no
// part of a public page: only what the workspace itself gave for questions.
async function readWorkspace(at: string): Promise<StoreWorkspace | null> {
  'use cache';
  cacheLife('public');
  const slug = await slugAt(at);
  if (!slug) return null;
  await db();
  const workspace = await Workspace.findOne(
    { slug, status: 'active', modules: 'store' },
    { name: 1, kind: 1, brand: 1, domain: 1, modules: 1 },
  ).lean();
  if (!workspace) return null;
  const id = String(workspace._id);
  cacheTag(cacheTags.storeWorkspace(id));
  const { name, kind, brand } = workspace;
  const domain = workspace.domain ?? null;
  return {
    id,
    slug,
    domain,
    ownName: workspace.modules.includes('site'),
    kind,
    brand: brandOf({ name, kind, brand, ownerEmail: null }, workspaceUrl({ slug, domain }, '')),
  };
}

async function readStore(workspaceId: string, page: number): Promise<{ rows: StoreCard[]; total: number }> {
  'use cache';
  cacheLife('public');
  cacheTag(cacheTags.storeWorkspace(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const [listings, total] = await Promise.all([
      Listing.find(ON_SALE, CARD)
        .sort({ publishedAt: -1, _id: -1 })
        .skip((page - 1) * MARKET_PAGE)
        .limit(MARKET_PAGE)
        .lean(),
      Listing.countDocuments(ON_SALE),
    ]);
    return { rows: listings.map(card), total };
  });
}

// A workspace's own page: what it sells, newest first. Null where no workspace sells at this address.
export async function getWorkspaceStore(
  at: string,
  page: number,
): Promise<{ workspace: StoreWorkspace; rows: StoreCard[]; total: number } | null> {
  const workspace = await readWorkspace(at);
  return workspace && { workspace, ...(await readStore(workspace.id, page)) };
}

// M25 (SIT-05): how many pages a workspace's sitemap names: the newest of what it sells.
const SITEMAP_PAGES = 1_000;
type SitemapPage = { slug: string; changedAt: Date };

async function readSitemap(workspaceId: string): Promise<SitemapPage[]> {
  'use cache';
  cacheLife('public');
  cacheTag(cacheTags.storeWorkspace(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const listings = await Listing.find(ON_SALE, { slug: 1, updatedAt: 1 })
      .sort({ publishedAt: -1, _id: -1 })
      .limit(SITEMAP_PAGES)
      .lean();
    return listings.map(({ slug, updatedAt }) => ({ slug, changedAt: updatedAt }));
  });
}

// What a search engine may list of a workspace's address: every page on sale, newest first, each with the day it last
// changed. Null where no workspace sells at this address.
export async function getSitemap(slug: string): Promise<SitemapPage[] | null> {
  const workspace = await readWorkspace(slug);
  return workspace && readSitemap(workspace.id);
}

export type PublicReview = { id: string; name: string; rating: number; text: string; postedAt: Date };
export type OutlineLesson = {
  id: string;
  kind: LessonKind;
  title: string;
  durationSec: number | null;
  preview: boolean;
};
export type CoursePage = StoreCard & {
  access: Access;
  // A course's modules with their published lessons; a test and a series have none.
  outline: { title: string; lessons: OutlineLesson[] }[];
  teachers: string[];
  reviews: PublicReview[];
  // M23: whether the batch it sells still takes anyone, as of the last minute; checkout asks again.
  joining: JoinState;
};

const review = (doc: { _id: unknown; name: string; rating: number; text?: string | null; postedAt: Date }) => ({
  id: String(doc._id),
  name: doc.name,
  rating: doc.rating,
  text: doc.text ?? '',
  postedAt: doc.postedAt,
});
const newest = (listingId: Types.ObjectId) =>
  Review.find({ listingId, status: 'published' }, { name: 1, rating: 1, text: 1, postedAt: 1 }).sort({ postedAt: -1 });

async function readCoursePage(workspaceId: string, slug: string): Promise<CoursePage | null> {
  'use cache';
  cacheLife('public');
  cacheTag(cacheTags.storeWorkspace(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const listing = await Listing.findOne({ slug, ...ON_SALE }, { ...CARD, access: 1, offeringId: 1 }).lean();
    if (!listing) return null;
    cacheTag(cacheTags.listing(String(listing._id)));
    const runId = listing.offeringId ? String(listing.offeringId) : null;
    if (runId) cacheTag(cacheTags.content(runId));
    const [tree, run, reviews, room] = await Promise.all([
      runId ? readLessonTree(workspaceId, runId) : null,
      runId ? Offering.findById(runId, { facultyIds: 1 }).lean() : null,
      newest(listing._id).limit(REVIEWS_PAGE).lean(),
      runId ? roomFor(runId, { known: [], strangers: 1, now: new Date() }) : null,
    ]);
    const teachers = run
      ? await Membership.find({ userId: { $in: run.facultyIds } }, { name: 1 })
          .limit(20)
          .lean()
      : [];
    return {
      ...card(listing),
      access: accessFrom(listing.access),
      outline: (tree?.modules ?? []).flatMap((module) => {
        const lessons = tree?.lessons
          .filter((lesson) => lesson.moduleId === module.id && lesson.published && !lesson.hidden)
          // A free preview is a video, offered once it can play.
          .map(({ id, kind, title, durationSec, preview, stream }) => ({
            ...{ id, kind, title, durationSec },
            preview: preview && stream === 'ready',
          }));
        return lessons?.length ? [{ title: module.title, lessons }] : [];
      }),
      teachers: teachers.map((teacher) => teacher.name),
      reviews: reviews.map(review),
      joining: room?.state ?? 'open',
    };
  });
}

// The page that sells one thing, at its workspace's address. Null for a page that is not on sale.
export async function getCoursePage(
  workspaceSlug: string,
  slug: string,
): Promise<{ workspace: StoreWorkspace; page: CoursePage } | null> {
  const workspace = await readWorkspace(workspaceSlug);
  const page = workspace && SLUG_PATTERN.test(slug) ? await readCoursePage(workspace.id, slug) : null;
  return workspace && page && { workspace, page };
}

// Finds a page on sale by its id, across workspaces, and reads inside its own workspace only.
async function onSale(listingId: string) {
  if (!isValidObjectId(listingId)) return null;
  await db();
  return acrossWorkspaces(() =>
    Listing.findOne({ _id: listingId, ...ON_SALE }, { workspaceId: 1, coverKey: 1, slug: 1 }).lean(),
  );
}

// Every published review of a page, ten at a time, newest first. Live: a review shows the moment it is posted.
export async function listCourseReviews(
  listingId: string,
  page: number,
): Promise<{ rows: PublicReview[]; total: number } | null> {
  const listing = await onSale(listingId);
  if (!listing) return null;
  return withWorkspace(String(listing.workspaceId), async () => {
    const [reviews, total] = await Promise.all([
      newest(listing._id)
        .skip((page - 1) * REVIEWS_PAGE)
        .limit(REVIEWS_PAGE)
        .lean(),
      Review.countDocuments({ listingId: listing._id, status: 'published' }),
    ]);
    return { rows: reviews.map(review), total };
  });
}

// Where a marketplace card leads: the page on its workspace's own address. The address is the workspace's stored one,
// never anything the request named.
export async function marketLink(
  listingId: string,
): Promise<{ workspaceId: string; workspace: string; domain: string | null; page: string } | null> {
  const listing = await onSale(listingId);
  if (!listing) return null;
  const workspace = await Workspace.findOne(
    { _id: listing.workspaceId, status: 'active' },
    { slug: 1, domain: 1 },
  ).lean();
  return (
    workspace && {
      workspaceId: String(workspace._id),
      workspace: workspace.slug,
      domain: workspace.domain ?? null,
      page: listing.slug,
    }
  );
}

// M25 (SIT-04): the newest of what the workspace in scope has on sale, by id: what its landing page starts with.
export async function newestOnSale(): Promise<string[]> {
  const listings = await Listing.find(ON_SALE, { _id: 1 })
    .sort({ publishedAt: -1, _id: -1 })
    .limit(SITE_LIMITS.listings)
    .lean();
  return listings.map(({ _id }) => String(_id));
}

// M25 (SIT-04): what the workspace in scope has on sale, by title, twenty at a time, newest first: the list its landing
// page's Courses section is chosen from. `q` narrows it to titles that hold those words.
export const ON_SALE_PAGE = 20;
export async function listOnSale(
  q: string,
  page: number,
): Promise<{ rows: { id: string; title: string; item: SaleItem }[]; total: number }> {
  const words = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filter = { ...ON_SALE, ...(words && { title: { $regex: words, $options: 'i' } }) };
  const [listings, total] = await Promise.all([
    Listing.find(filter, { title: 1, item: 1 })
      .sort({ publishedAt: -1, _id: -1 })
      .skip((page - 1) * ON_SALE_PAGE)
      .limit(ON_SALE_PAGE)
      .lean(),
    Listing.countDocuments(filter),
  ]);
  return { rows: listings.map(({ _id, title, item }) => ({ id: String(_id), title, item })), total };
}

// M25 (SIT-04): the pages a workspace's landing page names that are on sale now, in the order it chose, and the six
// newest reviews of four or five stars of them. Kept as the workspace's own page is, so a price is what that page says.
const SITE_REVIEWS = 6;
export async function getSiteCards(
  workspaceId: string,
  ids: readonly string[],
): Promise<{ cards: StoreCard[]; reviews: PublicReview[] }> {
  'use cache';
  cacheLife('public');
  cacheTag(cacheTags.storeWorkspace(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const listings = await Listing.find({ _id: { $in: ids }, ...ON_SALE }, CARD).lean();
    const byId = new Map(listings.map((listing) => [String(listing._id), card(listing)]));
    const reviews = await Review.find(
      { listingId: { $in: listings.map(({ _id }) => _id) }, status: 'published', rating: { $gte: 4 } },
      { name: 1, rating: 1, text: 1, postedAt: 1 },
    )
      .sort({ postedAt: -1 })
      .limit(SITE_REVIEWS)
      .lean();
    return { cards: ids.flatMap((id) => byId.get(id) ?? []), reviews: reviews.map(review) };
  });
}

// The file behind a card's picture: the cover of a page on sale.
export async function coverFor(listingId: string): Promise<string | null> {
  return (await onSale(listingId))?.coverKey ?? null;
}

// The video a free preview plays: a published lesson marked as one, of the run a page on sale sells.
export async function previewFor(lessonId: string) {
  if (!isValidObjectId(lessonId)) return null;
  await db();
  return acrossWorkspaces(async () => {
    const lesson = await Lesson.findOne(
      { _id: lessonId, published: true, preview: true, hiddenByPlatform: null },
      { workspaceId: 1, offeringId: 1, fileKey: 1, frameKey: 1, thumbKey: 1, stream: 1, durationSec: 1 },
    ).lean();
    if (!lesson?.fileKey) return null;
    const sold = await Listing.exists({ workspaceId: lesson.workspaceId, offeringId: lesson.offeringId, ...ON_SALE });
    if (!sold) return null;
    const { fileKey, stream, durationSec } = lesson;
    const picture = lesson.thumbKey ?? lesson.frameKey ?? null;
    return { workspaceId: String(lesson.workspaceId), fileKey, picture, stream, durationSec };
  });
}
