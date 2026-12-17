'use server';

import { refresh } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { instructs, leads, offeringAccess, requireInstructor } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Announcement } from '@/lib/models/announcement';
import { Offering } from '@/lib/models/offering';
import { mailQueue } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { AnnouncementRef, PostAnnouncement } from '@/lib/schemas/course';

const DAY = 24 * 60 * 60_000;

// M20 (SMP-06): an announcement to a published course's students, in the app and by e-mail (the worker sends it).
// Never edited: a correction is a new post. Ten a day a course.
export const postAnnouncement = action(
  { input: PostAnnouncement, can: 'member', module: 'courses' },
  async ({ offeringId, title, body }, viewer) => {
    await requireInstructor(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { status: 1 }).lean();
    if (!offering) throw new AppError('NOT_FOUND', 'Course not found.');
    if (offering.status === 'draft') throw new AppError('CONFLICT', 'Publish the course first.');
    await limit('announce', offeringId, 10, DAY);
    const announcementId = new Types.ObjectId();
    await mongoose.connection.transaction(async (session) => {
      await Announcement.create([{ _id: announcementId, offeringId, authorId: viewer.id, title, body }], { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'announcement.posted',
          entity: 'announcement',
          entityId: String(announcementId),
          offeringId,
          after: { title },
        },
        session,
      );
    });
    await mailQueue().add(
      'fanout',
      { kind: 'announcement', announcementId: String(announcementId) },
      { jobId: `announce-${String(announcementId)}` },
    );
    refresh();
  },
);

// Its author, while they still teach or assist in the course, or whoever teaches or runs it.
async function ownAnnouncement(viewer: Viewer, announcementId: string) {
  await db();
  const post = await Announcement.findById(announcementId, { offeringId: 1, authorId: 1 }).lean();
  if (!post?.offeringId) throw new AppError('NOT_FOUND', 'Announcement not found.');
  const access = await offeringAccess(viewer, String(post.offeringId));
  if (!leads(access) && !(instructs(access) && post.authorId.equals(viewer.id))) {
    throw new AppError('NOT_FOUND', 'Announcement not found.');
  }
  return { ...post, offeringId: String(post.offeringId) };
}

// Delete hides it; Undo brings it back as it was.
export const deleteAnnouncement = action(
  { input: AnnouncementRef, can: 'member', module: 'courses' },
  async ({ announcementId }, viewer) => {
    const post = await ownAnnouncement(viewer, announcementId);
    await mongoose.connection.transaction(async (session) => {
      const hidden = await Announcement.updateOne(
        { _id: announcementId, deletedAt: null },
        { $set: { deletedAt: new Date(), deletedBy: viewer.id } },
        { session },
      );
      if (hidden.modifiedCount === 0) return;
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'announcement.deleted',
          entity: 'announcement',
          entityId: announcementId,
          offeringId: post.offeringId,
        },
        session,
      );
    });
    refresh();
  },
);

export const restoreAnnouncement = action(
  { input: AnnouncementRef, can: 'member', module: 'courses' },
  async ({ announcementId }, viewer) => {
    const post = await ownAnnouncement(viewer, announcementId);
    await mongoose.connection.transaction(async (session) => {
      const back = await Announcement.updateOne(
        { _id: announcementId, deletedAt: { $ne: null } },
        { $set: { deletedAt: null, deletedBy: null } },
        { session },
      );
      if (back.modifiedCount === 0) return;
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'announcement.restored',
          entity: 'announcement',
          entityId: announcementId,
          offeringId: post.offeringId,
        },
        session,
      );
    });
    refresh();
  },
);
