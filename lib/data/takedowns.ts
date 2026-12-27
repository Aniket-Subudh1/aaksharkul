import 'server-only';
import mongoose from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Complaint } from '@/lib/models/complaint';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { queueCourseCompletion } from '@/lib/queue';
import { workspaceInScope } from '@/lib/tenancy';

// M21 (STO-21; §8.7): what the superadmin takes out of sight after a report, and puts back. Each is one write inside
// the record's workspace, entered in its activity log as the platform's support with the reason, and leaves everything
// else as it was. Whoever calls tells the workspace's owner.

type By = { actorId: string; reason?: string };

// A hidden lesson is unpublished, so no read shows it to anyone, and is no longer a free preview. Its teacher sees
// why and cannot publish it (`setLessonPublished`). What students did in it stays.
export async function hideLesson(
  lessonId: string,
  by: Required<By>,
  now: Date,
): Promise<{ offeringId: string; title: string }> {
  await db();
  const before = await mongoose.connection.transaction(async (session) => {
    const lesson = await Lesson.findOneAndUpdate(
      { _id: lessonId, hiddenByPlatform: null },
      [
        {
          $set: {
            hiddenByPlatform: { reason: by.reason, at: now, published: '$published' },
            published: false,
            preview: false,
          },
        },
      ],
      { session, updatePipeline: true, projection: { offeringId: 1, title: 1, published: 1, preview: 1 } },
    ).lean();
    if (!lesson) return null;
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'lesson.hidden',
        entity: 'lesson',
        entityId: lessonId,
        offeringId: String(lesson.offeringId),
        reason: by.reason,
        before: { published: lesson.published, preview: lesson.preview },
        after: { published: false, preview: false },
      },
      session,
    );
    return lesson;
  });
  if (!before) throw new AppError('CONFLICT', 'This lesson is hidden already, or is gone.');
  const offeringId = String(before.offeringId);
  // One step fewer: whoever had done every other step has finished the course.
  if (before.published) await queueCourseCompletion(offeringId);
  await expire(offeringId, before.preview);
  return { offeringId, title: before.title };
}

// Puts a hidden lesson back as it was: published if it had been. It is a free preview again only if its teacher
// says so.
export async function showLesson(lessonId: string, by: By): Promise<void> {
  await db();
  const before = await mongoose.connection.transaction(async (session) => {
    const lesson = await Lesson.findOneAndUpdate(
      { _id: lessonId, hiddenByPlatform: { $ne: null } },
      [{ $set: { published: { $ifNull: ['$hiddenByPlatform.published', false] }, hiddenByPlatform: '$$REMOVE' } }],
      { session, updatePipeline: true, projection: { offeringId: 1, hiddenByPlatform: 1 } },
    ).lean();
    if (!lesson) return null;
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'lesson.shown',
        entity: 'lesson',
        entityId: lessonId,
        offeringId: String(lesson.offeringId),
        before: { published: false },
        after: { published: lesson.hiddenByPlatform?.published ?? false },
      },
      session,
    );
    return lesson;
  });
  if (!before) throw new AppError('CONFLICT', 'This lesson is not hidden.');
  await expire(String(before.offeringId), false);
}

// The lessons of a run changed for everyone who sees them, and, where one was a free preview, the page that sells it.
async function expire(offeringId: string, preview: boolean): Promise<void> {
  const page = preview ? await Listing.findOne({ offeringId }, { _id: 1 }).lean() : null;
  await expireTags([
    cacheTags.content(offeringId),
    cacheTags.classroom(offeringId),
    ...(page ? [cacheTags.listing(String(page._id))] : []),
  ]);
}

async function expirePage(listingId: string): Promise<void> {
  await expireTags([
    cacheTags.listing(listingId),
    cacheTags.storeWorkspace(await workspaceInScope()),
    cacheTags.market(),
  ]);
}

// Takes a page off sale. Whoever bought it keeps it; nobody buys it, and its workspace cannot publish it again.
export async function removeListing(listingId: string, by: Required<By>, now: Date): Promise<{ title: string }> {
  await db();
  const before = await mongoose.connection.transaction(async (session) => {
    const listing = await Listing.findOneAndUpdate(
      { _id: listingId, status: { $ne: 'removed' } },
      [
        {
          $set: {
            removed: {
              reason: by.reason,
              at: now,
              by: new mongoose.Types.ObjectId(by.actorId),
              was: '$status',
            },
            status: 'removed',
          },
        },
      ],
      { session, updatePipeline: true, projection: { title: 1, status: 1 } },
    ).lean();
    if (!listing) return null;
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'listing.removed',
        entity: 'listing',
        entityId: listingId,
        reason: by.reason,
        before: { status: listing.status },
        after: { status: 'removed' },
      },
      session,
    );
    return listing;
  });
  if (!before) throw new AppError('CONFLICT', 'This page is off sale already, or is gone.');
  await expirePage(listingId);
  return { title: before.title };
}

// Puts a page back as it stood: on sale if it was.
export async function restoreListing(listingId: string, by: By): Promise<void> {
  await db();
  const before = await mongoose.connection.transaction(async (session) => {
    const listing = await Listing.findOneAndUpdate(
      { _id: listingId, status: 'removed' },
      [{ $set: { status: { $ifNull: ['$removed.was', 'draft'] }, removed: '$$REMOVE' } }],
      { session, updatePipeline: true, projection: { removed: 1 } },
    ).lean();
    if (!listing) return null;
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'listing.restored',
        entity: 'listing',
        entityId: listingId,
        before: { status: 'removed' },
        after: { status: listing.removed?.was ?? 'draft' },
      },
      session,
    );
    return listing;
  });
  if (!before) throw new AppError('CONFLICT', 'This page is not off sale by us.');
  await expirePage(listingId);
}

// What was done about a report, kept with it; it is settled from then. False for a complaint about a purchase, which
// its answer settles, and for a report that is settled already.
export async function settleReport(
  complaintId: string,
  done: { outcome: 'hidden' | 'nothing'; reason: string },
  by: string,
  now: Date,
): Promise<boolean> {
  await db();
  const settled = await Complaint.updateOne(
    { _id: complaintId, kind: { $ne: 'sale' }, status: 'open' },
    { $set: { done: { ...done, at: now, by }, status: 'resolved', resolvedAt: now } },
  );
  return settled.modifiedCount === 1;
}
