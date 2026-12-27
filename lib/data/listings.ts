import 'server-only';
import { notFound } from 'next/navigation';
import { requireManage, requireSeries, requireTeach } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { TestSeries } from '@/lib/models/test-series';
import type { SaleItem } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-01, STO-15): what a page that sells is of, for someone who may sell it. A course is named by its run, and
// whoever teaches or runs it sells it; a test on its own and a series by whoever manages them. `live` says whether
// students can already open the thing: a page goes on sale only then.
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
    return {
      item: 'course',
      itemId: String(run.courseId),
      courseId: String(run.courseId),
      offeringId: ref.id,
      title: run.title,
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
  // Every page of the workspace carries its tag, so none need be named one by one.
  if (changed.some((update) => update.modifiedCount > 0)) {
    await expireTags([cacheTags.storeWorkspace(workspaceId), cacheTags.market()]);
  }
}
