import 'server-only';
import { notFound } from 'next/navigation';
import { requireManage, requireSeries, requireTeach } from '@/lib/auth/access';
import { workspaceUrl } from '@/lib/auth/address';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { getPlatformSetting, getStoreState } from '@/lib/data/platform-settings';
import type { StoreCard } from '@/lib/data/store-public';
import { db } from '@/lib/db';
import { accessFrom } from '@/lib/domain/store';
import { slugFromName } from '@/lib/domain/workspace';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { TestSeries } from '@/lib/models/test-series';
import { Workspace } from '@/lib/models/workspace';
import type { Access, ListingStatus, SaleItem } from '@/lib/schemas/store';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

// M21 (STO-01, STO-15): what a page that sells is of, for someone who may sell it. A course is named by its run, and
// whoever teaches or runs it sells it; a test on its own and a series by whoever manages them. `live` says whether
// students can already open the thing: a page goes on sale only then. M23: a course has one page, whichever of its
// batches it is asked from, and the page carries the course's title, not a batch's.
export type Sellable = {
  item: SaleItem;
  itemId: string;
  courseId: string | null;
  offeringId: string | null;
  title: string;
  coverKey: string | null;
  live: boolean;
};

export async function sellableFor(viewer: Viewer, ref: { item: SaleItem; id: string }): Promise<Sellable> {
  if (ref.item === 'course') {
    await requireTeach(viewer, ref.id);
    await db();
    const run = await Offering.findById(ref.id, { courseId: 1, title: 1, coverKey: 1, status: 1 }).lean();
    if (!run) notFound();
    const course = await Course.findById(run.courseId, { title: 1 }).lean();
    return {
      item: 'course',
      itemId: String(run.courseId),
      courseId: String(run.courseId),
      offeringId: ref.id,
      title: course?.title ?? run.title,
      coverKey: run.coverKey ?? null,
      live: run.status === 'active',
    };
  }
  const none = { courseId: null, offeringId: null, coverKey: null };
  if (ref.item === 'test') {
    // A course's quiz is part of its course, and sold with it.
    if ((await requireManage(viewer, ref.id)).offeringId) notFound();
    const test = await Assessment.findById(ref.id, { title: 1, status: 1 }).lean();
    if (!test) notFound();
    return { ...none, item: 'test', itemId: ref.id, title: test.title, live: test.status !== 'draft' };
  }
  await requireSeries(viewer, ref.id);
  const series = await TestSeries.findById(ref.id, { title: 1, status: 1 }).lean();
  if (!series) notFound();
  return { ...none, item: 'series', itemId: ref.id, title: series.title, live: series.status === 'published' };
}

// M21 §7.3 (STO-01, STO-15; J1): everything the Selling screen of a course, a test or a series shows, for whoever
// may sell it: the page as it is saved (or what a new one would start from), a course's free previews, its link, and
// what stands in the way of publishing.
export type SellingTab = {
  title: string;
  // Students can already open it: a page goes on sale only then.
  live: boolean;
  workspace: { slug: string; name: string };
  storeOpen: boolean;
  // Publishing asks first for the teacher terms as they stand now.
  asksTerms: boolean;
  fees: { ownPct: number; marketPct: number };
  // The page that sells it, once saved; `card` is how it shows in the marketplace.
  page: { status: ListingStatus; access: Access; card: StoreCard } | null;
  // The web address a page has, or the one a new page would be given.
  slug: string;
  link: string;
  previews: { id: string; title: string; durationSec: number | null }[];
  // M23: the batch of the course that the page sells (the one asked from, until there is a page), whose lessons these are;
  // null for a test and a series.
  sells: { id: string; title: string } | null;
};

export async function getSellingTab(ref: { item: SaleItem; id: string }): Promise<SellingTab> {
  await requireViewer('member');
  await requireModule('store');
  const thing = await sellableFor(await requireViewer('store.manage'), ref);
  await db();
  const listing = await Listing.findOne({ itemId: thing.itemId }).lean();
  const [run, previews, workspace, store, policies, fees] = await Promise.all([
    // Only a course has lessons to show before buying.
    ref.item === 'course' ? Offering.findById(listing?.offeringId ?? ref.id, { title: 1, status: 1 }).lean() : null,
    ref.item === 'course'
      ? Lesson.find(
          { offeringId: listing?.offeringId ?? ref.id, preview: true, published: true },
          { title: 1, durationSec: 1 },
        )
          .sort({ order: 1 })
          .limit(50)
          .lean()
      : [],
    Workspace.findById(await workspaceInScope(), { slug: 1, name: 1, teacherTerms: 1, domain: 1 }).lean(),
    getStoreState(),
    getPlatformSetting('policies'),
    getPlatformSetting('fees'),
  ]);
  if (!workspace) notFound();
  const slug = listing?.slug ?? slugFromName(thing.title) ?? '';
  return {
    title: thing.title,
    live: run ? run.status === 'active' : thing.live,
    workspace: { slug: workspace.slug, name: workspace.name },
    storeOpen: store.open,
    asksTerms: workspace.teacherTerms?.version !== policies.teachers.version,
    fees,
    page: listing
      ? {
          status: listing.status,
          access: accessFrom(listing.access),
          card: {
            id: String(listing._id),
            item: listing.item,
            slug: listing.slug,
            title: listing.title,
            summary: listing.summary ?? '',
            pricing: listing.pricing,
            price: listing.price,
            cover: Boolean(listing.coverKey),
            rating: { avg: listing.ratingAvg, count: listing.ratingCount },
          },
        }
      : null,
    slug,
    link: workspaceUrl(workspace, `/c/${slug}`),
    previews: previews.map((lesson) => ({
      id: String(lesson._id),
      title: lesson.title,
      durationSec: lesson.durationSec ?? null,
    })),
    sells: run && { id: String(run._id), title: run.title },
  };
}

// M21 §6.2: a page that sells is there while its workspace is active, sells, and still has the kind of thing the
// page is of (a workspace may turn courses or tests off, M20b). Otherwise it is out of sight, and comes back as it was.
// Called by whatever changes a workspace's status, kind or modules.
export async function setWorkspaceListings(
  workspaceId: string,
  workspace: { status: string; modules: readonly string[] },
): Promise<void> {
  const sells = workspace.status === 'active' && workspace.modules.includes('store');
  const courses = sells && workspace.modules.includes('courses');
  const tests = sells && workspace.modules.includes('tests');
  await db();
  const changed = await withWorkspace(workspaceId, () =>
    Promise.all([
      Listing.updateMany({ item: 'course', workspaceActive: !courses }, { $set: { workspaceActive: courses } }),
      Listing.updateMany({ item: { $ne: 'course' }, workspaceActive: !tests }, { $set: { workspaceActive: tests } }),
    ]),
  );
  // Every page of the workspace carries its tag, so none need be named one by one. Its landing page (M25) may stand
  // where nothing is on sale, so its tag goes with every such change; the marketplace's only when it lists another set.
  const listed = changed.some((update) => update.modifiedCount > 0);
  await expireTags([cacheTags.storeWorkspace(workspaceId), ...(listed ? [cacheTags.market()] : [])]);
}
