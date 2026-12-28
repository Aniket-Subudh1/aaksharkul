'use server';

import { refresh, updateTag } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { requireKeeper, requireWhole } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import type { Viewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { newRun } from '@/lib/data/runs';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Course } from '@/lib/models/course';
import { Offering } from '@/lib/models/offering';
import { CreateRun, UpdateRun } from '@/lib/schemas/runs';

// M23 (INS-01; J1, §8.1): a batch is a run of a course for one group, with its own dates.

const MODULES = ['courses', 'batches'] as const;

const wrong = (field: string, message: string) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', { [field]: [message] });

// A university's classes have a term, a batch and a section, and are made and named from those.
function assertOwnNames(viewer: Viewer): void {
  if (viewerHas(viewer, 'structure')) {
    throw new AppError('CONFLICT', 'In this workspace, classes are set up in Course offerings.');
  }
}

// One course's batches are told apart by their names. Capitals make no difference.
async function assertFree(courseId: string | Types.ObjectId, title: string, except?: string): Promise<void> {
  const taken = await Offering.exists({ courseId, title, ...(except && { _id: { $ne: except } }) }).collation({
    locale: 'en',
    strength: 2,
  });
  if (taken) throw wrong('title', 'A batch of this course already has this name.');
}

export const createRun = action(
  { input: CreateRun, can: 'batches.manage', module: MODULES },
  async ({ courseId, title, startsOn, endsOn }, viewer) => {
    assertOwnNames(viewer);
    requireWhole(viewer, 'make a batch');
    await db();
    const course = await Course.findOne({ _id: courseId, status: { $ne: 'archived' } }, { _id: 1 }).lean();
    if (!course) throw wrong('courseId', 'Choose a course.');
    await assertFree(courseId, title);
    const teaches = viewer.permissions.has('courses.create');
    const run = newRun({
      courseId: course._id,
      title,
      facultyIds: teaches ? [viewer.staffId] : [],
      startsOn: istDateToDate(startsOn),
      ...(endsOn && { endsOn: istDateToDate(endsOn) }),
    });
    const offeringId = String(run._id);
    await mongoose.connection.transaction(async (session) => {
      await Offering.create([run], { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.created',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          after: { courseId, title, startsOn, endsOn: endsOn ?? null },
        },
        session,
      );
    });
    refresh();
    // Someone at the front desk keeps batches without opening their lessons: they stay on the list, with it open.
    const opens = teaches || viewer.permissions.has('courses.view') || viewer.permissions.has('courses.manage');
    return { next: opens ? `/courses/${offeringId}` : `/batches?batch=${offeringId}`, offeringId };
  },
);

// The dates move either way: a batch that ended runs again with a later last day, and what is planned outside its dates
// (a live class, a test) stays as it is.
export const updateRun = action(
  { input: UpdateRun, can: 'member', module: MODULES },
  async ({ offeringId, title, startsOn, endsOn = null }, viewer) => {
    assertOwnNames(viewer);
    await requireKeeper(viewer, offeringId);
    await db();
    const run = await Offering.findById(offeringId, { courseId: 1, title: 1, startsOn: 1, endsOn: 1 }).lean();
    if (!run) notFound();
    await assertFree(run.courseId, title, offeringId);
    const before = {
      title: run.title,
      startsOn: run.startsOn ? istDayKey(run.startsOn) : null,
      endsOn: run.endsOn ? istDayKey(run.endsOn) : null,
    };
    if (before.title === title && before.startsOn === startsOn && before.endsOn === endsOn) return;
    await mongoose.connection.transaction(async (session) => {
      await Offering.updateOne(
        { _id: offeringId },
        { $set: { title, startsOn: istDateToDate(startsOn), endsOn: endsOn ? istDateToDate(endsOn) : null } },
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'offering.dates_changed',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          before,
          after: { title, startsOn, endsOn },
        },
        session,
      );
    });
    updateTag(cacheTags.classroom(offeringId));
    refresh();
  },
);
