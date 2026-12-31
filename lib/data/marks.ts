import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types, type QueryFilter } from 'mongoose';
import { departmentScope, leads, offeringAccess, type DepartmentScope } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { escapeRegex } from '@/lib/data/courses';
import { asPerson } from '@/lib/data/members';
import { classesOf, givenMarks, gradedAttempts, type GivenMarks } from '@/lib/data/internal-marks';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { countedAttempt } from '@/lib/domain/attempts';
import { componentsOf, type Credits } from '@/lib/domain/catalog';
import { reviewAverages } from '@/lib/domain/evaluation';
import { internalMaxima } from '@/lib/domain/grades';
import { partsOf, markingOf, testParts, type ClassPart } from '@/lib/domain/marking';
import { Assessment } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { InternalMark, type InternalMarkDoc } from '@/lib/models/internal-mark';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { User } from '@/lib/models/user';
import { ASSESSMENT_LIMITS, type AssessmentMode, type AttemptPolicy } from '@/lib/schemas/assessment';
import { pageSize } from '@/lib/schemas/common';
import type { Component } from '@/lib/schemas/exams';
import type { MarkingKind, MarkingRules } from '@/lib/schemas/marking';
import type { Trend } from '@/lib/schemas/marks';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';

// A component of a class by its marking rules, and the most its parts add up to.
export type MarkedIn = MarkingKind & { key: Component; max: number };
const markedIn = (rules: MarkingRules, credits: Credits): MarkedIn[] =>
  componentsOf(credits).map((key) => ({ ...rules[key], key, max: internalMaxima(rules)[key] }));

async function creditOffering(offeringId: string) {
  const offering = await Offering.findById(offeringId, {
    category: 1,
    credits: 1,
    policy: 1,
    lockedAt: 1,
    lockedBy: 1,
  }).lean();
  if (!offering || offering.category !== 'ugc') notFound();
  return { offering, rules: markingOf(offering) };
}

// The active students of an offering, a page at a time by roll number, optionally searched and narrowed (A-83 bounds it).
async function studentPage(ids: Types.ObjectId[], q: string | undefined, page: number) {
  const query = q?.trim();
  const filter: QueryFilter<{ userId: Types.ObjectId }> = {
    userId: { $in: ids },
    ...(query
      ? {
          $or: [
            { rollNo: { $regex: `^${escapeRegex(query)}`, $options: 'i' } },
            { name: { $regex: escapeRegex(query), $options: 'i' } },
          ],
        }
      : {}),
  };
  const [students, total] = await Promise.all([
    Membership.find(filter, { userId: 1, name: 1, rollNo: 1 })
      .sort({ rollNo: 1, _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean()
      .then((members) => members.map(asPerson)),
    Membership.countDocuments(filter),
  ]);
  return { students, total };
}

const activeIds = (offeringId: string) =>
  Enrollment.find({ offeringId, status: 'active' }, { studentId: 1 })
    .limit(MAX_ENROLLMENTS)
    .lean()
    .then((rows) => rows.map((row) => row.studentId));

// A student's marks by the key of each part. What people gave is read where they gave it, so a mark shows the moment it is
// saved; the rest is as it was last worked out.
function byPart(
  parts: readonly ClassPart[],
  row: Pick<InternalMarkDoc, 'parts'> | null | undefined,
  given: GivenMarks | undefined,
): Partial<Record<string, number | null>> {
  const reviewed = reviewAverages(
    given?.reviews ?? [],
    parts.flatMap((part) => (part.source === 'reviews' ? [part.key] : [])),
  );
  const marksIn = ({ key, component, source }: ClassPart) => {
    if (source === 'entered') return given?.entered[component]?.[key];
    if (source === 'reviews') return reviewed[key];
    return row?.parts.find((part) => part.key === key)?.marks;
  };
  return Object.fromEntries(parts.map((part) => [part.key, marksIn(part) ?? null]));
}

// `state`: a draft, published with no results yet, or with its results out (only those count, A-20).
export type CountingAssessment = {
  id: string;
  title: string;
  mode: AssessmentMode;
  maxMarks: number;
  state: 'draft' | 'published' | 'results';
};

export type MarksSheet = {
  canTeach: boolean;
  locked: { at: Date; by: string } | null;
  computedAt: Date | null;
  // The policy the class is marked by, and whether the viewer may open it.
  policy: { id: string | null; name: string; opens: boolean };
  components: MarkedIn[];
  // What feeds each part made of tests, by its key: those set to count toward it (drafts too, so a teacher sees their
  // choice).
  counting: Partial<Record<string, CountingAssessment[]>>;
  notCounted: number;
  classesHeld: number;
  counts: { students: number; complete: number; dropping: number; averagePct: number | null };
  rows: {
    id: string;
    name: string;
    rollNo: string;
    parts: Partial<Record<string, number | null>>;
    components: Partial<Record<Component, number | null>>;
    internalPct: number | null;
    complete: boolean;
    trend: Trend | null;
    points: number[];
    // REC-04, while practical marks are typed: the mean percentage of the student's lab records with results.
    labRecordPct: number | null;
  }[];
  total: number;
};

export type MarksFilter = { q?: string; show?: 'dropping' | 'incomplete'; enter?: Component };

// M06 T4 (CE-09, DSH-02): the class's internal marks for whoever teaches or oversees it, ten students a page. Null while
// the class has no marking policy.
export async function getMarksSheet(offeringId: string, filter: MarksFilter, page: number): Promise<MarksSheet | null> {
  const viewer = await requireViewer('member');
  await requireModule('evaluation');
  const access = await offeringAccess(viewer, offeringId);
  if (access === 'learn') notFound();
  await db();
  const { offering, rules } = await creditOffering(offeringId);
  if (!rules) return null;
  const id = new Types.ObjectId(offeringId);
  const [ids, assessments, summary, held] = await Promise.all([
    activeIds(offeringId),
    Assessment.find({ offeringId }, { title: 1, mode: 1, maxMarks: 1, status: 1, countsToward: 1, attemptPolicy: 1 })
      .sort({ closesAt: 1, _id: 1 })
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean(),
    InternalMark.aggregate<{ complete: number; dropping: number; averagePct: number | null; computedAt: Date }>([
      { $match: { offeringId: id } },
      {
        $group: {
          _id: null,
          complete: { $sum: { $cond: ['$complete', 1, 0] } },
          dropping: { $sum: { $cond: [{ $eq: ['$trend', 'dropping'] }, 1, 0] } },
          averagePct: { $avg: '$internalPct' },
          computedAt: { $max: '$computedAt' },
        },
      },
    ]),
    classesOf(offeringId).then((rows) => Math.max(0, ...[...rows.values()].map((row) => row.held))),
  ]);
  const narrowed = filter.show
    ? await InternalMark.distinct('studentId', {
        offeringId: id,
        ...(filter.show === 'dropping' ? { trend: 'dropping' } : { complete: true }),
      })
    : null;
  // "Not complete" also takes students the recompute has not reached yet.
  const shown = !narrowed
    ? ids
    : filter.show === 'dropping'
      ? ids.filter((s) => narrowed.some((n) => n.equals(s)))
      : ids.filter((s) => !narrowed.some((n) => n.equals(s)));
  const { students, total } = await studentPage(shown, filter.q, page);
  const studentIds = students.map((s) => s._id);
  const labRecords =
    filter.enter === 'practice'
      ? assessments.filter((a) => a.mode === 'lab_record' && a.status === 'results_published')
      : [];
  const [marks, given, attempts] = await Promise.all([
    InternalMark.find({ offeringId: id, studentId: { $in: studentIds } }).lean(),
    givenMarks(id, studentIds),
    gradedAttempts(labRecords, studentIds),
  ]);
  const markOf = new Map(marks.map((row) => [String(row.studentId), row]));
  const parts = partsOf(rules, offering.credits);
  const counting: Partial<Record<string, CountingAssessment[]>> = Object.fromEntries(
    testParts(rules, offering.credits).map((part) => [part.key, []]),
  );
  let notCounted = 0;
  for (const a of assessments) {
    const toward = a.countsToward ? counting[a.countsToward] : undefined;
    if (!toward) {
      if (a.status === 'results_published') notCounted++;
      continue;
    }
    toward.push({
      id: String(a._id),
      title: a.title,
      mode: a.mode,
      maxMarks: a.maxMarks,
      state: a.status === 'results_published' ? 'results' : a.status,
    });
  }
  const s = summary[0];
  const by = offering.lockedAt && (await User.findById(offering.lockedBy, { name: 1 }).lean());
  const sees = viewer.permissions.has('evaluation.view') || viewer.permissions.has('evaluation.manage');
  return {
    canTeach: leads(access),
    locked: offering.lockedAt ? { at: offering.lockedAt, by: by ? by.name : 'an administrator' } : null,
    computedAt: s?.computedAt ?? null,
    policy: {
      id: offering.policy?.policyId ? String(offering.policy.policyId) : null,
      name: offering.policy?.name ?? '',
      opens: sees,
    },
    components: markedIn(rules, offering.credits),
    counting,
    notCounted,
    classesHeld: held,
    counts: {
      students: ids.length,
      complete: s?.complete ?? 0,
      dropping: s?.dropping ?? 0,
      averagePct: s?.averagePct ?? null,
    },
    rows: students.map((student) => {
      const key = String(student._id);
      const row = markOf.get(key);
      const records = labRecords.map(
        (a) =>
          (100 * (countedAttempt(attempts.get(`${String(a._id)}:${key}`) ?? [], a.attemptPolicy)?.total ?? 0)) /
          a.maxMarks,
      );
      return {
        id: key,
        name: student.name,
        rollNo: student.rollNo ?? '—',
        parts: byPart(parts, row, given.get(key)),
        components: row?.components ?? {},
        internalPct: row?.internalPct ?? null,
        complete: row?.complete ?? false,
        trend: row?.trend ?? null,
        points: row?.points ?? [],
        labRecordPct: records.length > 0 ? records.reduce((sum, pct) => sum + pct, 0) / records.length : null,
      };
    }),
    total,
  };
}

export type MyMarks = {
  computedAt: Date | null;
  components: (Omit<MarkedIn, 'parts'> & {
    marks: number | null;
    parts: (Pick<ClassPart, 'key' | 'name' | 'max' | 'source' | 'best'> & {
      marks: number | null;
      // The tests with results behind it; `counted` null when the student did not hand one in (it counts 0).
      assessments: { title: string; counted: number | null; maxMarks: number }[];
    })[];
  })[];
  attendance: { attended: number; held: number; pct: number | null };
  internalPct: number | null;
  complete: boolean;
  trend: Trend | null;
  points: number[];
};

// M06 T4 (M3): a student's own internal marks, with the assessments and classes behind each part (their own only). Null
// while the class has no marking policy.
export async function getMyMarks(offeringId: string): Promise<MyMarks | null> {
  const viewer = await requireViewer('member');
  await requireModule('evaluation');
  if ((await offeringAccess(viewer, offeringId)) !== 'learn') notFound();
  await db();
  return marksWithTheirTests(offeringId, viewer.id);
}

export type StudentMarks = MyMarks & { name: string; rollNo: string };

// The same of one of its students, for whoever teaches or oversees the class. Null for someone who is not in it.
export async function getStudentMarks(offeringId: string, studentId: string): Promise<StudentMarks | null> {
  const viewer = await requireViewer('member');
  await requireModule('evaluation');
  if ((await offeringAccess(viewer, offeringId)) === 'learn') notFound();
  if (!isValidObjectId(studentId)) return null;
  await db();
  const [there, student, marks] = await Promise.all([
    Enrollment.exists({ offeringId, studentId, status: 'active' }),
    Membership.findOne({ userId: studentId }, { name: 1, rollNo: 1 }).lean(),
    marksWithTheirTests(offeringId, studentId),
  ]);
  return there && student && marks && { ...marks, name: student.name, rollNo: student.rollNo ?? '—' };
}

async function marksWithTheirTests(offeringId: string, studentId: string): Promise<MyMarks | null> {
  const { offering, rules } = await creditOffering(offeringId);
  if (!rules) return null;
  const me = new Types.ObjectId(studentId);
  const [row, published, given, classes] = await Promise.all([
    InternalMark.findOne({ offeringId, studentId: me }).lean(),
    Assessment.find(
      { offeringId, status: 'results_published', countsToward: { $ne: null } },
      { title: 1, maxMarks: 1, attemptPolicy: 1, countsToward: 1 },
    )
      .sort({ closesAt: 1, _id: 1 })
      .limit(ASSESSMENT_LIMITS.perOffering)
      .lean(),
    givenMarks(offeringId, [me]),
    classesOf(offeringId),
  ]);
  const attempts = await gradedAttempts(published, [me]);
  const counted = (a: { _id: Types.ObjectId; attemptPolicy: AttemptPolicy }) =>
    countedAttempt(attempts.get(`${String(a._id)}:${studentId}`) ?? [], a.attemptPolicy)?.total ?? null;
  const mine = classes.get(studentId) ?? { attended: 0, held: 0 };
  const marks = byPart(partsOf(rules, offering.credits), row, given.get(studentId));
  return {
    computedAt: row?.computedAt ?? null,
    components: markedIn(rules, offering.credits).map((component) => ({
      ...component,
      marks: row?.components?.[component.key] ?? null,
      parts: component.parts.map(({ key, name, max, source, best }) => ({
        key,
        name,
        max,
        source,
        best,
        marks: marks[key] ?? null,
        assessments: published
          .filter((a) => source === 'assessments' && a.countsToward === key)
          .map((a) => ({ title: a.title, counted: counted(a), maxMarks: a.maxMarks })),
      })),
    })),
    attendance: { ...mine, pct: row?.attendancePct ?? null },
    internalPct: row?.internalPct ?? null,
    complete: row?.complete ?? false,
    trend: row?.trend ?? null,
    points: row?.points ?? [],
  };
}

export type CeReport = {
  // M14 (ROL-03): every department (admin), a school's (dean) or one (head of department).
  scope: DepartmentScope['scope'];
  terms: { id: string; label: string }[];
  termId: string | null;
  departments: { id: string; label: string }[];
  departmentId: string | null;
  totals: { offerings: number; students: number; averagePct: number | null; dropping: number };
  rows: {
    id: string;
    title: string;
    faculty: string[];
    students: number;
    averagePct: number | null;
    completePct: number | null;
    dropping: number;
  }[];
  total: number;
};

type Totals = {
  _id: Types.ObjectId | null;
  students: number;
  complete: number;
  dropping: number;
  averagePct: number | null;
};
const totalsBy = (offeringIds: Types.ObjectId[], perOffering: boolean) =>
  InternalMark.aggregate<Totals>([
    { $match: { offeringId: { $in: offeringIds } } },
    {
      $group: {
        _id: perOffering ? '$offeringId' : null,
        students: { $sum: 1 },
        complete: { $sum: { $cond: ['$complete', 1, 0] } },
        dropping: { $sum: { $cond: [{ $eq: ['$trend', 'dropping'] }, 1, 0] } },
        averagePct: { $avg: '$internalPct' },
      },
    },
  ]);

// M06 T4 (DSH-02, M5): internal marks across a term's credit offerings — a head of department's own department, or
// any for an admin. Ten offerings a page; the tiles count the whole selection (A-80).
export async function getCeReport(filter: { termId?: string; departmentId?: string }, page: number): Promise<CeReport> {
  const viewer = await requireViewer('reports.view');
  await requireModule('evaluation');
  await db();
  const [terms, scope] = await Promise.all([termChoices(filter.termId), departmentScope(viewer, filter.departmentId)]);
  const termId = terms.term?._id ?? null;
  const base = {
    scope: scope.scope,
    terms: terms.options,
    termId: termId ? String(termId) : null,
    departments: scope.departments,
    departmentId: scope.departmentId ? String(scope.departmentId) : null,
  };
  // A head of department without a department, or a dean whose school has none, oversees nothing.
  if (!termId || !scope.filter) {
    return { ...base, totals: { offerings: 0, students: 0, averagePct: null, dropping: 0 }, rows: [], total: 0 };
  }
  const query: QueryFilter<OfferingDoc> = {
    termId,
    category: 'ugc',
    status: { $ne: 'draft' },
    ...scope.filter,
  };
  // One term's credit offerings, the department's or the university's (index { departmentId, termId } / { termId, status }).
  const [ids, offerings] = await Promise.all([
    Offering.find(query, { _id: 1 })
      .lean()
      .then((rows) => rows.map((row) => row._id)),
    Offering.find(query, { title: 1, facultyIds: 1 })
      .sort({ title: 1, _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
  ]);
  const [all, perOffering, faculty] = await Promise.all([
    totalsBy(ids, false),
    totalsBy(
      offerings.map((o) => o._id),
      true,
    ),
    User.find({ _id: { $in: offerings.flatMap((o) => o.facultyIds) } }, { name: 1 }).lean(),
  ]);
  const nameOf = new Map(faculty.map((f) => [String(f._id), f.name]));
  const totalsOf = new Map(perOffering.map((t) => [String(t._id), t]));
  return {
    ...base,
    totals: {
      offerings: ids.length,
      students: all[0]?.students ?? 0,
      averagePct: all[0]?.averagePct ?? null,
      dropping: all[0]?.dropping ?? 0,
    },
    rows: offerings.map((o) => {
      const t = totalsOf.get(String(o._id));
      return {
        id: String(o._id),
        title: o.title,
        faculty: o.facultyIds.flatMap((f) => nameOf.get(String(f)) ?? []),
        students: t?.students ?? 0,
        averagePct: t?.averagePct ?? null,
        completePct: t && t.students > 0 ? (100 * t.complete) / t.students : null,
        dropping: t?.dropping ?? 0,
      };
    }),
    total: ids.length,
  };
}
