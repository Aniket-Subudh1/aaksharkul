'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudits } from '@/lib/audit';
import { requireInstructor, requireTeach } from '@/lib/auth/access';
import { assertUnlocked } from '@/lib/data/offerings';
import { db } from '@/lib/db';
import { savedGrid } from '@/lib/domain/evaluation';
import { markingOf, partsOf } from '@/lib/domain/marking';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import { RubricMark } from '@/lib/models/rubric-mark';
import { queueInternalMarks } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { OfferingRef, SaveEnteredMarks } from '@/lib/schemas/marks';

// M06 T3 (Q-41): one page of the marks a teacher types for a component; a blank box takes its mark away. Only students
// whose marks changed are written and audited.
export const saveEnteredMarks = action(
  { input: SaveEnteredMarks, can: 'member', module: 'evaluation' },
  async (input, viewer) => {
    const { offeringId, component } = input;
    await requireTeach(viewer, offeringId);
    await db();
    const offering = await Offering.findById(offeringId, { category: 1, credits: 1, policy: 1 }).lean();
    const rules = offering?.category === 'ugc' ? markingOf(offering) : null;
    const typed = offering && rules ? partsOf(rules, offering.credits) : [];
    const parts = typed.filter((part) => part.component === component && part.source === 'entered');
    await assertUnlocked(offeringId);
    const students = input['student[]'];
    const [enrolled, stored] = await Promise.all([
      Enrollment.countDocuments({ offeringId, status: 'active', studentId: { $in: students } }),
      RubricMark.find({ offeringId, component, studentId: { $in: students } }, { studentId: 1, criteria: 1 }).lean(),
    ]);
    if (enrolled !== students.length) {
      throw new AppError(
        'VALIDATION',
        'The class list has changed since you opened it. Reload the page and try again.',
      );
    }
    const before = new Map(stored.map((row) => [String(row.studentId), row.criteria]));
    const saved = savedGrid(input, parts, before);
    if ('refused' in saved) {
      throw new AppError('VALIDATION', saved.refused, saved.box ? { [saved.box]: [saved.refused] } : undefined);
    }
    const changed = saved.rows.filter(
      ({ studentId, criteria }) => !isDeepStrictEqual(before.get(studentId) ?? {}, criteria),
    );
    if (changed.length === 0) return refresh();
    await mongoose.connection.transaction(async (session) => {
      await RubricMark.bulkWrite(
        changed.map(({ studentId, criteria }) => ({
          updateOne: {
            filter: { offeringId, studentId, component },
            update: { $set: { criteria, updatedBy: viewer.id } },
            upsert: true,
          },
        })),
        { session },
      );
      await writeAudits(
        changed.map(({ studentId, criteria }) => ({
          actorId: viewer.id,
          action: 'marks.rubric_saved',
          entity: 'student',
          entityId: studentId,
          offeringId,
          before: { component, criteria: before.get(studentId) ?? {} },
          after: { component, criteria },
        })),
        session,
      );
    });
    await queueInternalMarks(offeringId);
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
