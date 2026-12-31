'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { requireWhole } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { classesUnder } from '@/lib/data/classes';
import { startClassRun } from '@/lib/data/offerings';
import { db, isDuplicateKey } from '@/lib/db';
import { partsOf, sameClasses } from '@/lib/domain/marking';
import { AppError } from '@/lib/errors';
import { Course } from '@/lib/models/course';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Program } from '@/lib/models/program';
import {
  GiveMarkingPolicy,
  MARKING_LIMITS,
  MarkingPolicyRef,
  SaveMarkingPolicy,
  type PartSource,
} from '@/lib/schemas/marking';
import type { ModuleKey } from '@/lib/schemas/modules';

// M24 (UNI-09): the university's marking policies. A change reaches no class that exists until someone gives it to them:
// each keeps the copy it has.

const invalid = (box: string, message: string) => new AppError('VALIDATION', message, { [box]: [message] });
const CHANGED = 'Someone else changed this policy just now. Reload the page to see it.';
const GONE = 'This policy is no longer there.';

// Where a part's marks come from is there only with its module.
const SOURCES: Record<PartSource, { module: ModuleKey; missing: string }> = {
  assessments: { module: 'assessments', missing: 'This workspace has no tests or assignments.' },
  entered: { module: 'evaluation', missing: 'This workspace keeps no marks.' },
  attendance: { module: 'live', missing: 'Attendance comes from live classes, which this workspace does not have.' },
  reviews: { module: 'projects', missing: 'This workspace keeps no projects, so there are no reviews.' },
};

export const saveMarkingPolicy = action(
  { input: SaveMarkingPolicy, can: 'evaluation.manage', module: 'evaluation' },
  async ({ policyId, version, rules, sourceBoxes, ...head }, viewer) => {
    requireWhole(viewer, 'change how it marks');
    await db();
    const { name, programIds, courseIds } = head;
    const [policies, programs, courses] = await Promise.all([
      MarkingPolicy.find({}).lean(),
      Program.countDocuments({ _id: { $in: programIds } }),
      Course.countDocuments({ _id: { $in: courseIds } }),
    ]);
    const before = policies.find((one) => String(one._id) === policyId);
    if (policyId && !before) throw new AppError('NOT_FOUND', GONE);
    if (before && before.version !== version) throw new AppError('CONFLICT', CHANGED);
    const others = policies.filter((one) => one !== before);
    if (!before && others.length >= MARKING_LIMITS.policies) {
      throw new AppError('CONFLICT', `There are ${MARKING_LIMITS.policies} policies already. Take one away first.`);
    }
    if (others.some((one) => one.name.toLowerCase() === name.toLowerCase())) {
      throw invalid('name', 'Another policy has this name already.');
    }
    if (programs < programIds.length) throw invalid('programIds[]', 'A programme you chose is gone. Choose again.');
    if (courses < courseIds.length) throw invalid('courseIds[]', 'A course you chose is gone. Choose again.');
    const same = others.find((one) =>
      sameClasses(head, {
        fromYear: one.fromYear ?? null,
        programIds: one.programIds.map(String),
        courseIds: one.courseIds.map(String),
      }),
    );
    if (same) {
      throw invalid('fromYear', `“${same.name}” is for the same batches already. Choose another year or programme.`);
    }
    const wrong = partsOf(rules).filter((part) => !viewerHas(viewer, SOURCES[part.source].module));
    if (wrong.length > 0) {
      throw new AppError(
        'VALIDATION',
        'Please correct the highlighted fields.',
        Object.fromEntries(wrong.map((part) => [sourceBoxes[part.key], [SOURCES[part.source].missing]])),
      );
    }

    const after = { ...head, rules };
    const was = before && {
      name: before.name,
      fromYear: before.fromYear ?? null,
      programIds: before.programIds.map(String),
      courseIds: before.courseIds.map(String),
      rules: before.rules,
    };
    const changed = (['name', 'fromYear', 'programIds', 'courseIds', 'rules'] as const).filter(
      (field) => !was || !isDeepStrictEqual(was[field], after[field]),
    );
    if (changed.length === 0) return { message: 'Nothing has changed.' };
    const only = (from: typeof after) => Object.fromEntries(changed.map((field) => [field, from[field]]));
    try {
      await mongoose.connection.transaction(async (session) => {
        const now = { ...after, updatedBy: viewer.id };
        if (before) {
          const { matchedCount } = await MarkingPolicy.updateOne(
            { _id: before._id, version: before.version, updatedAt: before.updatedAt },
            { $set: now, ...(changed.includes('rules') && { $inc: { version: 1 } }) },
            { session },
          );
          if (matchedCount === 0) throw new AppError('CONFLICT', CHANGED);
        }
        const id = before ? before._id : (await MarkingPolicy.create([now], { session }))[0]._id;
        await writeAudit(
          {
            actorId: viewer.id,
            action: before ? 'policy.changed' : 'policy.added',
            entity: 'marking_policy',
            entityId: String(id),
            ...(was && { before: only(was) }),
            after: only(after),
          },
          session,
        );
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw invalid('name', 'Another policy has this name already.');
      throw error;
    }
    refresh();
    return { message: 'Saved. Classes made from now on are marked by it.' };
  },
);

// Classes keep the copy they have; the batches it was for get another policy, or no new class with credits.
export const deleteMarkingPolicy = action(
  { input: MarkingPolicyRef, can: 'evaluation.manage', module: 'evaluation' },
  async ({ policyId }, viewer) => {
    requireWhole(viewer, 'change how it marks');
    await db();
    await mongoose.connection.transaction(async (session) => {
      const gone = await MarkingPolicy.findByIdAndDelete(policyId, { session }).lean();
      if (!gone) throw new AppError('NOT_FOUND', GONE);
      const { name, fromYear, programIds, courseIds, rules } = gone;
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'policy.removed',
          entity: 'marking_policy',
          entityId: policyId,
          before: {
            name,
            fromYear: fromYear ?? null,
            programIds: programIds.map(String),
            courseIds: courseIds.map(String),
            rules,
          },
        },
        session,
      );
    });
    refresh();
    return { message: 'The policy is gone. Classes that have it keep their copy.' };
  },
);

// A term's classes that a policy counts for and that are marked by other rules get its copy, one after the other in the
// worker. Those whose marks are locked keep their own, and so does one that has marks the policy has no place for.
export const giveMarkingPolicy = action(
  { input: GiveMarkingPolicy, can: 'evaluation.manage', module: ['structure', 'evaluation'] },
  async ({ policyId, termId }, viewer) => {
    requireWhole(viewer, 'change how it marks');
    await db();
    const found = await classesUnder(policyId, [termId]);
    if (!found) throw new AppError('NOT_FOUND', GONE);
    const waiting = found.classes.filter((one) => !one.same && !one.locked).length;
    if (waiting === 0) {
      throw new AppError('CONFLICT', 'Every class of this term that can have it is marked by it already.');
    }
    await startClassRun({ kind: 'policy_give', termId, policyId }, viewer.id, { departments: null, batches: [] });
    refresh();
    const classes = `${waiting.toLocaleString('en-IN')} class${waiting === 1 ? '' : 'es'}`;
    return { message: `Giving it to ${classes}. You can leave this page: it goes on by itself.` };
  },
);
