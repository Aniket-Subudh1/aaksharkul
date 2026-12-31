import 'server-only';
import mongoose, { Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { asPerson } from '@/lib/data/members';
import { db } from '@/lib/db';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { barred, papersOf } from '@/lib/domain/grades';
import { markingOf } from '@/lib/domain/marking';
import { AppError } from '@/lib/errors';
import { COMPONENT_LABEL } from '@/lib/format';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { InternalMark, type InternalMarkDoc } from '@/lib/models/internal-mark';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { SyncRun } from '@/lib/models/sync-run';
import { Membership } from '@/lib/models/membership';
import { COMPONENTS, type Component } from '@/lib/schemas/exams';
import type { LockOfferingJob } from '@/lib/schemas/jobs';
import type { MarkingRules } from '@/lib/schemas/marking';

// M08 T3 (CE-12): locking a course's internal marks. The worker calls this too, so it imports nothing from next/* or
// the session.

// Each component a student's internal marks are still open in, with the names of the parts that are missing: none where
// the class was locked before M24, which kept those of its theory alone.
export function notesOf(
  rules: MarkingRules | null,
  row: Pick<InternalMarkDoc, 'parts' | 'components'>,
): Partial<Record<Component, string>> {
  const missing = new Set(row.parts.flatMap((part) => ((part.marks ?? null) === null ? [part.key] : [])));
  return Object.fromEntries(
    COMPONENTS.filter((component) => row.components[component] === null).map((component) => [
      component,
      (rules?.[component].parts ?? []).flatMap((part) => (missing.has(part.key) ? [part.name] : [])).join(', '),
    ]),
  );
}

export type Incomplete = { studentId: string; name: string; rollNo: string; why: string };

// The students whose internal marks are not complete: how many, and the first `limit` by roll number with why.
export async function incompleteStudents(
  offeringId: string,
  limit: number,
): Promise<{ total: number; students: Incomplete[] }> {
  const [offering, total, rows] = await Promise.all([
    Offering.findById(offeringId, { policy: 1 }).lean(),
    InternalMark.countDocuments({ offeringId, complete: false }),
    InternalMark.find({ offeringId, complete: false }, { studentId: 1, parts: 1, components: 1 }).limit(limit).lean(),
  ]);
  const users = await Membership.find(
    { userId: { $in: rows.map((r) => r.studentId) } },
    { userId: 1, name: 1, rollNo: 1 },
  )
    .lean()
    .then((members) => members.map(asPerson));
  return { total, students: named(offering && markingOf(offering), rows, users) };
}

type OpenRow = Pick<InternalMarkDoc, 'studentId' | 'parts' | 'components'>;

function named(
  rules: MarkingRules | null,
  rows: OpenRow[],
  users: { _id: Types.ObjectId; name: string; rollNo?: string | null }[],
): Incomplete[] {
  const who = new Map(users.map((u) => [String(u._id), u]));
  return rows
    .map((row) => {
      const notes = notesOf(rules, row);
      return {
        studentId: String(row.studentId),
        name: who.get(String(row.studentId))?.name ?? 'Unknown student',
        rollNo: who.get(String(row.studentId))?.rollNo ?? '—',
        why: COMPONENTS.flatMap((component) => {
          const note = notes[component];
          return note === undefined ? [] : [`${COMPONENT_LABEL[component]} internal missing${note && `: ${note}`}`];
        }).join('; '),
      };
    })
    .sort((a, b) => a.rollNo.localeCompare(b.rollNo));
}

// M18 (04 S4): the same lists for a batch's courses in two reads, where the exam page asked three times per course.
export async function incompleteByOffering(
  offerings: readonly (Pick<OfferingDoc, 'policy'> & { _id: Types.ObjectId })[],
  limit: number,
): Promise<Map<string, Incomplete[]>> {
  const groups = await InternalMark.aggregate<{ _id: Types.ObjectId; rows: OpenRow[] }>([
    { $match: { offeringId: { $in: offerings.map((o) => o._id) }, complete: false } },
    {
      $group: {
        _id: '$offeringId',
        rows: {
          $firstN: { n: limit, input: { studentId: '$studentId', parts: '$parts', components: '$components' } },
        },
      },
    },
  ]);
  const users = await Membership.find(
    { userId: { $in: groups.flatMap((g) => g.rows.map((r) => r.studentId)) } },
    { userId: 1, name: 1, rollNo: 1 },
  )
    .lean()
    .then((members) => members.map(asPerson));
  const rules = new Map(offerings.map((offering) => [String(offering._id), markingOf(offering)]));
  return new Map(groups.map((g) => [String(g._id), named(rules.get(String(g._id)) ?? null, g.rows, users)]));
}

export type LockResult =
  | { outcome: 'locked'; incomplete: number }
  | { outcome: 'already' }
  | { outcome: 'no policy' }
  | { outcome: 'incomplete'; total: number; students: Incomplete[] };

export const NO_POLICY = 'This class has no marking policy yet, so it has no marks to lock.';

// The marks are worked out again, then locked with the audit entry in one transaction. Incomplete marks need a
// reason (M08 decision 2); those students get no grade sheet until the course is unlocked and fixed. A last recompute
// straight after the lock catches a change made between the check and the lock; anything later is refused. A class given
// another marking policy meanwhile is looked at again from the start, as other marks may be missing by it.
export async function lockOffering(
  offeringId: string,
  actorId: string,
  now: Date,
  overrideReason?: string,
): Promise<LockResult> {
  await db();
  const offering = await Offering.findById(offeringId, {
    category: 1,
    status: 1,
    lockedAt: 1,
    credits: 1,
    policy: 1,
  }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Course not found.');
  if (offering.category !== 'ugc' || offering.status === 'draft') {
    throw new AppError('VALIDATION', 'Only a credit course that has started has marks to lock.');
  }
  if (offering.lockedAt) return { outcome: 'already' };
  const { policy } = offering;
  if (!policy) return { outcome: 'no policy' };
  await recomputeInternalMarks(offeringId, now);
  const incomplete = await incompleteStudents(offeringId, 20);
  if (incomplete.total > 0 && !overrideReason) return { outcome: 'incomplete', ...incomplete };
  const locked = await mongoose.connection.transaction(async (session) => {
    const written = await Offering.updateOne(
      {
        _id: offeringId,
        lockedAt: null,
        'policy.policyId': policy.policyId ?? null,
        'policy.version': policy.version,
      },
      { $set: { lockedAt: now, lockedBy: new Types.ObjectId(actorId) } },
      { session },
    );
    if (written.modifiedCount === 0) return false;
    await writeAudit(
      {
        actorId,
        action: 'marks.locked',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        ...(incomplete.total > 0 && overrideReason ? { reason: overrideReason } : {}),
        before: { lockedAt: null },
        after: { lockedAt: now, incomplete: incomplete.total },
      },
      session,
    );
    return true;
  });
  if (!locked) {
    const open = await Offering.exists({ _id: offeringId, lockedAt: null });
    return open ? lockOffering(offeringId, actorId, now, overrideReason) : { outcome: 'already' };
  }
  await recomputeInternalMarks(offeringId, now, now);
  await settleExams(offering);
  return { outcome: 'locked', incomplete: incomplete.total };
}

// A class that was unlocked may have exam marks already. By the internal marks it is locked with now, whoever may not sit
// the exam has none to come, and everyone else's that is missing is waited for.
async function settleExams({
  _id: offeringId,
  credits,
  policy,
}: Pick<OfferingDoc, 'credits' | 'policy'> & { _id: Types.ObjectId }) {
  const rules = markingOf({ policy });
  if (!rules) return;
  const some = await EndSemMark.distinct('studentId', {
    offeringId,
    externals: { $not: { $size: papersOf(credits, rules).length } },
  });
  if (some.length === 0) return;
  const internals = await InternalMark.find(
    { offeringId, studentId: { $in: some } },
    { studentId: 1, components: 1 },
  ).lean();
  const kept = internals.filter((row) => barred(credits, rules, row.components)).map((row) => row.studentId);
  await EndSemMark.updateMany({ offeringId, studentId: { $in: kept } }, { $set: { whole: true } });
  await EndSemMark.updateMany({ offeringId, studentId: { $in: some, $nin: kept } }, { $set: { whole: false } });
}

// `compute/lockOffering`: one course of a "Lock the complete courses" run, locked only when every student's
// marks are complete. Counting the course and finishing the run is one update, so the run finishes exactly once.
export async function lockForRun(job: LockOfferingJob, now: Date): Promise<void> {
  const result = await lockOffering(job.offeringId, job.actorId, now);
  const why =
    result.outcome === 'incomplete'
      ? `${result.total} student${result.total === 1 ? '’s' : 's’'} internal marks are incomplete. Lock it on its own with a reason, or fill in the marks first.`
      : result.outcome === 'no policy'
        ? NO_POLICY
        : null;
  const failure = why && {
    row: null,
    key: (await Offering.findById(job.offeringId, { title: 1 }).lean())?.title ?? job.offeringId,
    message: why,
  };
  const finished = { $gte: [{ $add: ['$stats.applied', '$stats.skipped', '$stats.failed'] }, '$stats.rows'] };
  await SyncRun.updateOne(
    { _id: job.syncRunId, status: 'running' },
    [
      {
        $set: {
          'stats.applied': { $add: ['$stats.applied', failure ? 0 : 1] },
          'stats.failed': { $add: ['$stats.failed', failure ? 1 : 0] },
          failures: failure ? { $concatArrays: ['$failures', [{ $literal: failure }]] } : '$failures',
        },
      },
      {
        $set: {
          finishedAt: { $cond: [finished, now, null] },
          status: {
            $cond: [
              finished,
              {
                $cond: [
                  { $eq: ['$stats.failed', 0] },
                  'succeeded',
                  { $cond: [{ $eq: ['$stats.applied', 0] }, 'failed', 'partial'] },
                ],
              },
              'running',
            ],
          },
        },
      },
    ],
    { updatePipeline: true },
  );
}
