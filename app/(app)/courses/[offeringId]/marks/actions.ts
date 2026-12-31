'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudits } from '@/lib/audit';
import { requireInstructor, requireTeach } from '@/lib/auth/access';
import { assertUnlocked } from '@/lib/data/offerings';
import { db } from '@/lib/db';
import { savedGrid, typedMark } from '@/lib/domain/evaluation';
import { markingOf, partsOf } from '@/lib/domain/marking';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import { RubricMark } from '@/lib/models/rubric-mark';
import { queueInternalMarks } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { OfferingRef, SaveEnteredMarks } from '@/lib/schemas/marks';

// M06 T3 (Q-41): one page of the marks a teacher types for a component. Only students whose marks changed are written and
// audited.
export const saveEnteredMarks = action(
  { input: SaveEnteredMarks, can: 'member', module: 'evaluation' },
  async (input, viewer) => {
    const { offeringId, component, 'student[]': students } = input;
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { category: 1, credits: 1, policy: 1 }).lean();
    const rules = offering?.category === 'ugc' ? markingOf(offering) : null;
    const typed = offering && rules ? partsOf(rules, offering.credits) : [];
    const parts = typed.filter((part) => part.component === component && part.source === 'entered');
    await assertUnlocked(offeringId);
    if (
      (await Enrollment.countDocuments({ offeringId, status: 'active', studentId: { $in: students } })) !==
      students.length
    ) {
      throw new AppError(
        'VALIDATION',
        'The class list has changed since you opened it. Reload the page and try again.',
      );
    }
    const written = await mongoose.connection.transaction(async (session) => {
      const stored = await RubricMark.find(
        { offeringId, component, studentId: { $in: students } },
        { studentId: 1, criteria: 1 },
      )
        .session(session)
        .lean();
      const before = new Map(stored.map((row) => [String(row.studentId), row.criteria]));
      const saved = savedGrid(input, parts, before, typedMark);
      if ('refused' in saved) throw new AppError('VALIDATION', saved.refused, saved.wrong);
      const changed = saved.rows.filter(
        ({ studentId, marks }) => !isDeepStrictEqual(before.get(studentId) ?? {}, marks),
      );
      if (changed.length === 0) return 0;
      await RubricMark.bulkWrite(
        changed.map(({ studentId, marks }) => ({
          updateOne: {
            filter: { offeringId, studentId, component },
            update: { $set: { criteria: marks, updatedBy: viewer.id } },
            upsert: true,
          },
        })),
        { session },
      );
      await writeAudits(
        changed.map(({ studentId, marks }) => ({
          actorId: viewer.id,
          action: 'marks.rubric_saved',
          entity: 'student',
          entityId: studentId,
          offeringId,
          before: { component, criteria: before.get(studentId) ?? {} },
          after: { component, criteria: marks },
        })),
        session,
      );
      return changed.length;
    });
    if (written > 0) await queueInternalMarks(offeringId);
    refresh();
  },
);

// "Work them out again" (M06 T3): the recompute queued by hand, once a minute per class at most.
export const requestRecompute = action(
  { input: OfferingRef, can: 'member', module: 'evaluation' },
  async ({ offeringId }, viewer) => {
    await requireInstructor(viewer, offeringId);
    await limit('internal-marks', offeringId, 1, 60_000);
    await queueInternalMarks(offeringId);
    refresh();
  },
);
