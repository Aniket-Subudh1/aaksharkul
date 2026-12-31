import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types, type QueryFilter } from 'mongoose';
import { intakeInScope, scopeDepartments } from '@/lib/auth/access';
import { requireMarks, requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { incompleteByOffering, type Incomplete } from '@/lib/data/locks';
import { asPerson } from '@/lib/data/members';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import type { Below } from '@/lib/domain/grades';
import { examCredits, partsOf, markingOf } from '@/lib/domain/marking';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { GradeSheet, type GradeSheetDoc } from '@/lib/models/grade-sheet';
import { InternalMark } from '@/lib/models/internal-mark';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { COMPONENTS, type Component, type GradeSheetStatus } from '@/lib/schemas/exams';

// M08 pages: the term's batches (/admin/exams), one batch's four steps (/admin/exams/<intakeId>), one student's sheet,
// and a student's own Results. All but the last are for whoever sees the university's marks: a Dean those of their school,
// a Head of department those of their department.

// A run that has not moved for this long has stopped (the worker restarted mid-run); a new one may start.
export const STALE_RUN_MS = 2 * 60 * 60_000;

type Option = { id: string; label: string };

// A term's credit courses that have started, the whole university's or one batch's.
const creditCourses = (termId: Types.ObjectId, intakeId?: Types.ObjectId): QueryFilter<OfferingDoc> => ({
  termId,
  category: 'ugc',
  status: { $ne: 'draft' },
  ...(intakeId ? { intakeId } : {}),
});

// Of these classes, those an exam is held for, by their own marking rules.
const examined = (offeringIds: readonly Types.ObjectId[]) =>
  Offering.find(
    {
      _id: { $in: offeringIds },
      $or: COMPONENTS.map((component) => ({
        [`credits.${component}`]: { $gt: 0 },
        [`policy.rules.${component}.externalMax`]: { $ne: 0 },
      })),
    },
    { _id: 1 },
  )
    .lean()
    .then((rows) => rows.map((row) => row._id));

async function countBy(
  model: typeof Enrollment | typeof EndSemMark,
  offeringIds: readonly Types.ObjectId[],
  match: Record<string, unknown> = {},
) {
  const rows = await model.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { offeringId: { $in: offeringIds }, ...match } },
    { $group: { _id: '$offeringId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

async function sheetCounts(termId: Types.ObjectId, intakeIds: readonly Types.ObjectId[]) {
  const rows = await GradeSheet.aggregate<{ _id: { b: Types.ObjectId; s: GradeSheetStatus }; n: number }>([
    { $match: { termId, intakeId: { $in: intakeIds } } },
    { $group: { _id: { b: '$intakeId', s: '$status' }, n: { $sum: 1 } } },
  ]);
  const out = new Map<string, Record<GradeSheetStatus, number>>();
  for (const row of rows) {
    const counts = out.get(String(row._id.b)) ?? { incomplete: 0, draft: 0, published: 0 };
    counts[row._id.s] = row.n;
    out.set(String(row._id.b), counts);
  }
  return out;
}

export type ExamsTerm = {
  // Whether the viewer keeps these marks, or only sees them.
  canManage: boolean;
  terms: Option[];
  termId: string | null;
  totals: { intakes: number; courses: number; locked: number; ready: number; published: number };
  rows: {
    id: string;
    name: string;
    students: number;
    courses: number;
    locked: number;
    marks: { done: number; of: number };
    sheets: Record<GradeSheetStatus, number>;
  }[];
  total: number;
};

// /admin/exams: every batch with credit courses in the term, ten a page by name.
export async function getExamsTerm(termId: string | undefined, page: number): Promise<ExamsTerm> {
  const { viewer, permission, canManage } = await requireMarks();
  await db();
  const [{ options, term }, departments] = await Promise.all([
    termChoices(termId),
    scopeDepartments(viewer, permission),
  ]);
  const empty = { canManage, terms: options, termId: term ? String(term._id) : null, rows: [], total: 0 };
  if (!term) return { ...empty, totals: { intakes: 0, courses: 0, locked: 0, ready: 0, published: 0 } };
  // A class lies in its batch's department, so the batches are those of the classes the viewer reaches.
  const theirs = departments ? { departmentId: { $in: departments } } : {};
  const offerings = await Offering.find({ ...creditCourses(term._id), ...theirs }, { intakeId: 1, lockedAt: 1 }).lean();
  const intakeIds = [...new Set(offerings.map((o) => String(o.intakeId)))];
  const [intakes, ready, published] = await Promise.all([
    Intake.find({ _id: { $in: intakeIds } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
    GradeSheet.countDocuments({ termId: term._id, intakeId: { $in: intakeIds }, status: 'draft' }),
    GradeSheet.countDocuments({ termId: term._id, intakeId: { $in: intakeIds }, status: 'published' }),
  ]);
  const shown = intakes.slice((page - 1) * pageSize, page * pageSize);
  const shownOfferings = offerings.filter((o) => shown.some((b) => b._id.equals(o.intakeId)));
  const ids = await examined(shownOfferings.map((o) => o._id));
  const [students, enrolled, marked, sheets] = await Promise.all([
    Membership.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { intakeId: { $in: shown.map((b) => b._id) }, status: 'active' } },
      { $group: { _id: '$intakeId', n: { $sum: 1 } } },
    ]),
    countBy(Enrollment, ids, { status: 'active' }),
    countBy(EndSemMark, ids),
    sheetCounts(
      term._id,
      shown.map((b) => b._id),
    ),
  ]);
  const studentsOf = new Map(students.map((s) => [String(s._id), s.n]));
  return {
    ...empty,
    totals: {
      intakes: intakes.length,
      courses: offerings.length,
      locked: offerings.filter((o) => o.lockedAt).length,
      ready,
      published,
    },
    rows: shown.map((b) => {
      const mine = shownOfferings.filter((o) => b._id.equals(o.intakeId));
      const sum = (counts: Map<string, number>) => mine.reduce((n, o) => n + (counts.get(String(o._id)) ?? 0), 0);
      return {
        id: String(b._id),
        name: b.name,
        students: studentsOf.get(String(b._id)) ?? 0,
        courses: mine.length,
        locked: mine.filter((o) => o.lockedAt).length,
        marks: { done: sum(marked), of: sum(enrolled) },
        sheets: sheets.get(String(b._id)) ?? { incomplete: 0, draft: 0, published: 0 },
      };
    }),
    total: intakes.length,
  };
}

type Run = {
  status: 'running' | 'stopped' | 'succeeded' | 'partial' | 'failed';
  at: Date;
  by: string;
  stats: { rows: number | null; applied: number; skipped: number; failed: number };
  failures: { row: number | null; key: string | null; message: string }[];
  failureCount: number;
};

export type IntakeCourse = {
  id: string;
  code: string;
  title: string;
  section: string | null;
  credits: string;
  faculty: string[];
  students: number;
  complete: number;
  incomplete: Incomplete[];
  // Attendance is a part of its marks and no class is recorded in the LMS, so nobody has marks for it (Q-58).
  noClasses: boolean;
  // Whether it is examined: a class without an exam waits for no marks of one.
  exam: boolean;
  locked: { at: Date; by: string } | null;
  endSem: number;
};

export type SheetRow = {
  studentId: string;
  name: string;
  rollNo: string;
  credits: number;
  sgpa: number | null;
  flags: string[];
  missing: string[];
};

export type ExamIntake = {
  canManage: boolean;
  intake: { id: string; name: string; sections: string[] };
  terms: Option[];
  term: { id: string; code: string; name: string };
  students: number;
  courses: IntakeCourse[];
  lockRun: Run | null;
  exportRun: Run | null;
  importRun: Run | null;
  sheetRun: Run | null;
  sheets: { counts: Record<GradeSheetStatus, number>; status: GradeSheetStatus; rows: SheetRow[]; total: number };
};

// /admin/exams/<intakeId>: the batch's credit courses this term, the last run of each kind, and a page of its sheets.
export async function getExamIntake(
  intakeId: string,
  filter: { termId?: string; status?: GradeSheetStatus; page: number },
): Promise<ExamIntake> {
  const { viewer, permission, canManage } = await requireMarks();
  const [intake, { options, term }] = await Promise.all([
    intakeInScope(viewer, permission, intakeId),
    termChoices(filter.termId),
  ]);
  if (!intake || !term) notFound();
  const offerings = await Offering.find(creditCourses(term._id, intake._id), {
    courseId: 1,
    section: 1,
    credits: 1,
    policy: 1,
    facultyIds: 1,
    lockedAt: 1,
    lockedBy: 1,
    title: 1,
  })
    .sort({ title: 1 })
    .limit(200)
    .lean();
  const ids = offerings.map((o) => o._id);
  const [courses, people, enrolled, completes, marked, students, runs] = await Promise.all([
    Course.find({ _id: { $in: offerings.map((o) => o.courseId) } }, { code: 1, title: 1 }).lean(),
    User.find(
      { _id: { $in: offerings.flatMap((o) => [...o.facultyIds, ...(o.lockedBy ? [o.lockedBy] : [])]) } },
      { name: 1 },
    ).lean(),
    countBy(Enrollment, ids, { status: 'active' }),
    InternalMark.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { offeringId: { $in: ids }, complete: true } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
    countBy(EndSemMark, ids),
    Membership.countDocuments({ intakeId: intake._id, status: 'active' }),
    Promise.all(
      (['marks_lock', 'exam_push_csv', 'exam_pull_csv', 'grade_sheets'] as const).map((kind) =>
        SyncRun.findOne({ kind, termId: term._id, intakeId: intake._id })
          .sort({ startedAt: -1 })
          .lean()
          .then(
            (run) =>
              run && {
                status: run.status,
                startedAt: run.startedAt,
                updatedAt: run.updatedAt,
                actorId: run.actorId ?? null,
                stats: {
                  rows: run.stats.rows ?? null,
                  applied: run.stats.applied,
                  skipped: run.stats.skipped,
                  failed: run.stats.failed,
                },
                failureCount: run.failures.length,
                failures: run.failures
                  .slice(0, 20)
                  .map((f) => ({ row: f.row ?? null, key: f.key ?? null, message: f.message })),
              },
          ),
      ),
    ),
  ]);
  const courseOf = new Map(courses.map((c) => [String(c._id), c]));
  const nameOf = new Map(people.map((p) => [String(p._id), p.name]));
  const completeOf = new Map(completes.map((c) => [String(c._id), c.n]));
  // M18 (04 S4): the open courses' gaps in three reads for the batch, not four per course.
  const open = offerings.filter(
    (o) => !o.lockedAt && (completeOf.get(String(o._id)) ?? 0) < (enrolled.get(String(o._id)) ?? 0),
  );
  const byAttendance = open.filter((o) => {
    const rules = markingOf(o);
    return rules && partsOf(rules, o.credits).some((part) => part.source === 'attendance');
  });
  const [gapsOf, attended] = await Promise.all([
    incompleteByOffering(open, 20),
    InternalMark.distinct('offeringId', {
      offeringId: { $in: byAttendance.map((o) => o._id) },
      attendancePct: { $ne: null },
    }),
  ]);
  const hadClasses = new Set(attended.map(String));
  const rows = offerings.map((o): IntakeCourse => {
    const students = enrolled.get(String(o._id)) ?? 0;
    const complete = completeOf.get(String(o._id)) ?? 0;
    const noClasses = byAttendance.includes(o) && !hadClasses.has(String(o._id));
    const course = courseOf.get(String(o.courseId));
    return {
      id: String(o._id),
      code: course?.code ?? '—',
      title: course?.title ?? o.title,
      section: o.section ?? null,
      credits: formatCredits(o.credits),
      faculty: o.facultyIds.flatMap((id) => nameOf.get(String(id)) ?? []),
      students,
      complete,
      incomplete: gapsOf.get(String(o._id)) ?? [],
      noClasses,
      exam: creditTotal(examCredits(o.credits, markingOf(o))) > 0,
      locked: o.lockedAt ? { at: o.lockedAt, by: nameOf.get(String(o.lockedBy)) ?? 'an administrator' } : null,
      endSem: marked.get(String(o._id)) ?? 0,
    };
  });
  const [lockRun, exportRun, importRun, sheetRun] = await Promise.all(runs.map((run) => runOf(run)));
  const counts = (await sheetCounts(term._id, [intake._id])).get(String(intake._id)) ?? {
    incomplete: 0,
    draft: 0,
    published: 0,
  };
  // Ready first, then whatever there is.
  const status =
    filter.status ??
    (['draft', 'incomplete', 'published'] as const).find((s) => counts[s] > 0) ??
    ('draft' satisfies GradeSheetStatus);
  return {
    canManage,
    intake: { id: String(intake._id), name: intake.name, sections: intake.sections },
    terms: options,
    term: { id: String(term._id), code: term.code, name: term.name },
    students,
    courses: rows,
    lockRun,
    exportRun,
    importRun,
    sheetRun,
    sheets: { counts, status, ...(await sheetPage(term._id, intake._id, status, filter.page)) },
  };
}

async function runOf(
  run: {
    status: Run['status'];
    startedAt: Date;
    updatedAt: Date;
    actorId?: Types.ObjectId | null;
    stats: Run['stats'];
    failures: Run['failures'];
    failureCount: number;
  } | null,
): Promise<Run | null> {
  if (!run) return null;
  const by = run.actorId ? (await User.findById(run.actorId, { name: 1 }).lean())?.name : null;
  return {
    status: run.status === 'running' && Date.now() - run.updatedAt.getTime() > STALE_RUN_MS ? 'stopped' : run.status,
    at: run.startedAt,
    by: by ?? 'an administrator',
    stats: run.stats,
    failures: run.failures,
    failureCount: run.failureCount,
  };
}

// One page of the batch's sheets in one state, by roll number.
async function sheetPage(termId: Types.ObjectId, intakeId: Types.ObjectId, status: GradeSheetStatus, page: number) {
  const ids = await GradeSheet.distinct('studentId', { termId, intakeId, status });
  const students = await Membership.find({ userId: { $in: ids } }, { userId: 1, name: 1, rollNo: 1 })
    .sort({ rollNo: 1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .lean()
    .then((members) => members.map(asPerson));
  const sheets = await GradeSheet.find(
    { termId, studentId: { $in: students.map((s) => s._id) } },
    { studentId: 1, credits: 1, sgpa: 1, rows: 1, missing: 1 },
  ).lean();
  const sheetOf = new Map(sheets.map((s) => [String(s.studentId), s]));
  return {
    total: ids.length,
    rows: students.map((s) => {
      const sheet = sheetOf.get(String(s._id));
      return {
        studentId: String(s._id),
        name: s.name,
        rollNo: s.rollNo ?? '—',
        credits: sheet?.credits ?? 0,
        sgpa: sheet?.sgpa ?? null,
        // What a checker looks at first: a failed or absent course.
        flags: (sheet?.rows ?? []).flatMap((row) =>
          row.gradePoint === 0 || row.components.some((c) => c.absent) ? [`${row.grade} in ${row.courseCode}`] : [],
        ),
        missing: sheet?.missing ?? [],
      };
    }),
  };
}

export type SheetView = {
  term: { code: string; name: string };
  student: { name: string; rollNo: string; batch: string };
  status: GradeSheetStatus;
  publishedAt: Date | null;
  credits: number;
  sgpa: number | null;
  missing: string[];
  rows: {
    code: string;
    title: string;
    credits: string;
    creditTotal: number;
    pct: number;
    grade: string;
    gradePoint: number;
    components: {
      component: Component;
      internal: number;
      internalMax: number;
      external: number | null;
      externalMax: number;
      absent: boolean;
      marks: number;
    }[];
    // The least marks not reached, which is why the grade is the last one.
    below: Below[];
  }[];
};

function viewOf(
  sheet: Pick<GradeSheetDoc, 'status' | 'publishedAt' | 'credits' | 'sgpa' | 'missing' | 'rows'>,
  term: { code: string; name: string },
  student: SheetView['student'],
): SheetView {
  return {
    term,
    student,
    status: sheet.status,
    publishedAt: sheet.publishedAt ?? null,
    credits: sheet.credits,
    sgpa: sheet.sgpa ?? null,
    missing: sheet.missing,
    rows: sheet.rows.map((row) => ({
      code: row.courseCode,
      title: row.courseTitle,
      credits: formatCredits(row.credits),
      creditTotal: creditTotal(row.credits),
      pct: row.pct,
      grade: row.grade,
      gradePoint: row.gradePoint,
      components: row.components.map((c) => ({
        component: c.component,
        internal: c.internal,
        internalMax: c.internalMax,
        external: c.external ?? null,
        externalMax: c.externalMax,
        absent: c.absent,
        marks: c.marks,
      })),
      // A sheet from before M24 has none.
      below: (row.below ?? []).map(({ component, on, least }) => ({ component, on, least })),
    })),
  };
}

// One student's sheet in any state, laid out as the student will see it (mock-up E4 → E5).
export async function getIntakeSheet(
  intakeId: string,
  studentId: string,
  termId: string | undefined,
): Promise<SheetView> {
  const { viewer, permission } = await requireMarks();
  if (!isValidObjectId(intakeId) || !isValidObjectId(studentId) || !termId || !isValidObjectId(termId)) notFound();
  await db();
  const [sheet, term, student, intake] = await Promise.all([
    GradeSheet.findOne({ termId, studentId, intakeId }).lean(),
    Term.findById(termId, { code: 1, name: 1 }).lean(),
    Membership.findOne({ userId: studentId }, { name: 1, rollNo: 1 }).lean(),
    intakeInScope(viewer, permission, intakeId),
  ]);
  if (!sheet || !term || !student || !intake) notFound();
  return viewOf(sheet, term, { name: student.name, rollNo: student.rollNo ?? '—', batch: intake.name });
}

// DSH-07: a student's own published sheets, newest term first (`studentId = me`, `published`).
export async function getMyResults(): Promise<SheetView[]> {
  const viewer = await requireViewer('member');
  await requireModule('evaluation');
  await db();
  const sheets = await GradeSheet.find({ studentId: viewer.id, status: 'published' }).limit(20).lean();
  const [found, me, intakes] = await Promise.all([
    Term.find({ _id: { $in: sheets.map((s) => s.termId) } }, { code: 1, name: 1, startsOn: 1 }).lean(),
    Membership.findOne({ userId: viewer.id }, { rollNo: 1 }).lean(),
    Intake.find({ _id: { $in: sheets.map((s) => s.intakeId) } }, { name: 1 }).lean(),
  ]);
  const termOf = new Map(found.map((t) => [String(t._id), t]));
  const intakeOf = new Map(intakes.map((b) => [String(b._id), b.name]));
  return sheets
    .flatMap((sheet) => {
      const term = termOf.get(String(sheet.termId));
      return term ? [{ sheet, term }] : [];
    })
    .sort((a, b) => b.term.startsOn.getTime() - a.term.startsOn.getTime())
    .map(({ sheet, term }) =>
      viewOf(sheet, term, {
        name: viewer.name,
        rollNo: me?.rollNo ?? '—',
        batch: intakeOf.get(String(sheet.intakeId)) ?? '',
      }),
    );
}
