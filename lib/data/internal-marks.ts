import 'server-only';
import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { countedScore } from '@/lib/domain/attempts';
import {
  computeInternalMarks,
  reviewAverages,
  type InternalMarksInput,
  type PartValues,
} from '@/lib/domain/evaluation';
import { reviewParts, markingOf } from '@/lib/domain/marking';
import { computeTrend } from '@/lib/domain/trend';
import { Assessment } from '@/lib/models/assessment';
import { Attendance } from '@/lib/models/attendance';
import { Enrollment } from '@/lib/models/enrollment';
import { InternalMark } from '@/lib/models/internal-mark';
import { Offering } from '@/lib/models/offering';
import { ProjectReview } from '@/lib/models/project-review';
import { RubricMark } from '@/lib/models/rubric-mark';
import { Setting } from '@/lib/models/setting';
import { Submission } from '@/lib/models/submission';
import { ASSESSMENT_LIMITS, type AttemptPolicy } from '@/lib/schemas/assessment';
import { COMPONENTS } from '@/lib/schemas/exams';
import { PROJECT_LIMITS } from '@/lib/schemas/projects';
import { SETTINGS } from '@/lib/schemas/settings';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';

// Each active student's finalized live classes in an offering (A-72), by student id.
export async function classesOf(
  offeringId: Types.ObjectId | string,
): Promise<Map<string, { attended: number; held: number }>> {
  const rows = await Attendance.aggregate<{ _id: Types.ObjectId; attended: number; held: number }>([
    { $match: { offeringId: new Types.ObjectId(offeringId), status: { $in: ['present', 'absent'] } } },
    {
      $group: {
        _id: '$studentId',
        attended: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
        held: { $sum: 1 },
      },
    },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

type Published = { _id: Types.ObjectId; maxMarks: number; attemptPolicy: AttemptPolicy };

// Each student's graded attempts at the given assessments, by `<assessmentId>:<studentId>`, for `countedScore`.
export async function gradedAttempts(
  assessments: readonly Published[],
  studentIds: readonly Types.ObjectId[],
): Promise<Map<string, { attemptNo: number; status: string; total: number | null }[]>> {
  if (assessments.length === 0 || studentIds.length === 0) return new Map();
  const groups = await Submission.aggregate<{
    _id: { a: Types.ObjectId; s: Types.ObjectId };
    attempts: { attemptNo: number; status: string; total: number | null }[];
  }>([
    {
      $match: {
        assessmentId: { $in: assessments.map((a) => a._id) },
        status: 'graded',
        studentId: { $in: studentIds },
      },
    },
    {
      $group: {
        _id: { a: '$assessmentId', s: '$studentId' },
        attempts: { $push: { attemptNo: '$attemptNo', status: '$status', total: '$total' } },
      },
    },
  ]);
  return new Map(groups.map((g) => [`${String(g._id.a)}:${String(g._id.s)}`, g.attempts]));
}

// What people gave a student: the marks typed for them, by component, and what each review of their projects gave, the
// first held first.
export type GivenMarks = { entered: InternalMarksInput['entered']; reviews: PartValues[] };

// Of the whole class, or of the students asked for. Someone nobody has marked yet is not in it.
export async function givenMarks(
  offeringId: Types.ObjectId | string,
  studentIds?: readonly Types.ObjectId[],
): Promise<Map<string, GivenMarks>> {
  const [typed, reviews] = await Promise.all([
    RubricMark.find(
      { offeringId, ...(studentIds && { studentId: { $in: studentIds } }) },
      { studentId: 1, component: 1, criteria: 1 },
    )
      .limit(COMPONENTS.length * MAX_ENROLLMENTS)
      .lean(),
    ProjectReview.find({ offeringId, ...(studentIds && { 'marks.studentId': { $in: studentIds } }) }, { marks: 1 })
      .sort({ heldOn: 1, _id: 1 })
      .limit(PROJECT_LIMITS.perOffering * PROJECT_LIMITS.reviews)
      .lean(),
  ]);
  const given = new Map<string, GivenMarks>();
  const of = (studentId: Types.ObjectId): GivenMarks => {
    const mine = given.get(String(studentId)) ?? { entered: {}, reviews: [] };
    given.set(String(studentId), mine);
    return mine;
  };
  for (const row of typed) of(row.studentId).entered[row.component] = row.criteria;
  for (const review of reviews) {
    for (const mark of review.marks) of(mark.studentId).reviews.push(mark.criteria ?? {});
  }
  return given;
}

// All that a student's internal marks are worked out from.
export type BehindMarks = GivenMarks &
  Pick<InternalMarksInput, 'counted' | 'attendance'> & {
    studentId: Types.ObjectId;
    // Their percentage in every test with results, counted toward a part or not, the oldest first.
    percentages: number[];
  };

// Of every active student: their counted score in each test with results, their finalized classes, and what people gave.
export async function behindMarks(offeringId: Types.ObjectId): Promise<BehindMarks[]> {
  const [assessments, enrolments, given, classes] = await Promise.all([
    Assessment.find(
      { offeringId, status: 'results_published' },
      { maxMarks: 1, attemptPolicy: 1, countsToward: 1, closesAt: 1 },
    )
      .sort({ closesAt: 1, _id: 1 })
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean(),
    Enrollment.find({ offeringId, status: 'active' }, { studentId: 1 }).limit(MAX_ENROLLMENTS).lean(),
    givenMarks(offeringId),
    classesOf(offeringId),
  ]);
  const studentIds = enrolments.map((e) => e.studentId);
  const attempts = await gradedAttempts(assessments, studentIds);
  return studentIds.map((studentId) => {
    const key = String(studentId);
    const scores = assessments.map(({ _id, maxMarks, attemptPolicy, countsToward }) => ({
      part: countsToward,
      counted: countedScore(attempts.get(`${String(_id)}:${key}`) ?? [], attemptPolicy),
      maxMarks,
    }));
    return {
      studentId,
      ...(given.get(key) ?? { entered: {}, reviews: [] }),
      counted: scores.flatMap(({ part, ...score }) => (part ? [{ part, ...score }] : [])),
      attendance: classes.get(key) ?? { attended: 0, held: 0 },
      percentages: scores.map(({ counted, maxMarks }) => (100 * counted) / maxMarks),
    };
  });
}

// T2: every active student's internal marks in a credit offering, worked out again from the published
// results, the finalized classes and what people gave, by the class's own rules, and written whole. Safe to run in the
// worker and to run twice. `lockedAt` (M08) is the lock this run closes: locking runs it once more straight after, for a
// change made between its check and the lock.
export async function recomputeInternalMarks(
  offeringId: string,
  now: Date,
  lockedAt?: Date,
): Promise<{ skipped: 'missing' | 'skill' | 'locked' | 'no policy' } | { students: number }> {
  await db();
  const offering = await Offering.findById(offeringId, { category: 1, credits: 1, policy: 1, lockedAt: 1 }).lean();
  if (!offering) return { skipped: 'missing' };
  if (offering.category === 'skill') return { skipped: 'skill' };
  // Nothing moves while marks are locked.
  if (offering.lockedAt && offering.lockedAt.getTime() !== lockedAt?.getTime()) return { skipped: 'locked' };
  const rules = markingOf(offering);
  if (!rules) return { skipped: 'no policy' };
  const [students, trend] = await Promise.all([
    behindMarks(offering._id),
    // The worker reads settings without Next's cache (that cache exists in the web process only).
    Setting.findOne({ key: 'ceTrend' }, { value: 1 }).lean(),
  ]);
  const trendSettings = SETTINGS.ceTrend.schema.parse(trend?.value ?? {});
  const reviewed = reviewParts(rules).map((part) => part.key);
  const writes = students.map(({ studentId, counted, attendance, entered, reviews, percentages }) => {
    const marks = computeInternalMarks({
      credits: offering.credits,
      rules,
      counted,
      attendance,
      entered,
      reviewed: reviewAverages(reviews, reviewed),
    });
    const points = percentages.slice(-trendSettings.window);
    return {
      updateOne: {
        filter: { offeringId: offering._id, studentId },
        update: { $set: { ...marks, ...computeTrend(percentages, trendSettings), points, computedAt: now } },
        upsert: true,
      },
    };
  });
  if (writes.length > 0) await InternalMark.bulkWrite(writes, { ordered: false });
  await InternalMark.deleteMany({ offeringId: offering._id, studentId: { $nin: students.map((s) => s.studentId) } });
  return { students: writes.length };
}
