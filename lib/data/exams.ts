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
import { barred, examMarksOf, papersOf, type Below, type Paper } from '@/lib/domain/grades';
import { examCredits, markingOf, partsOf } from '@/lib/domain/marking';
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

// M08 pages: the term's batches (/exams), one batch's four steps (/exams/<intakeId>), one student's sheet,
// and a student's own Results. All but the last are for whoever sees the university's marks: a Dean those of their school,
// a Head of department those of their department.

// A run that has not moved for this long has stopped (the worker restarted mid-run); a new one may start.
export const STALE_RUN_MS = 2 * 60 * 60_000;

type Option = { id: string; label: string };

// A term's credit courses that have started, every batch's or one batch's.
const creditCourses = (termId: Types.ObjectId, intakeId?: Types.ObjectId): QueryFilter<OfferingDoc> => ({
  termId,
  category: 'ugc',
  status: { $ne: 'draft' },
  intakeId: intakeId ?? { $ne: null },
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

// Whether a class's marks are in a file made since it was locked.
const isSent = ({ lockedAt, lastPushedAt }: Pick<OfferingDoc, 'lockedAt' | 'lastPushedAt'>) =>
  Boolean(lockedAt && lastPushedAt && lastPushedAt >= lockedAt);

// The students whose exam marks are all here. Rows from before M24 do not say it, and are.
const WHOLE = { whole: { $ne: false } };

// A term as its chooser names it.
const called = ({ id, name }: { id: string; name: string }) => ({ id, label: name });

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

// How many students of each class have all their exam marks here. Whoever has left a class keeps their row in it, and is
// not one of them.
async function marksBack(offeringIds: readonly Types.ObjectId[]) {
  const back = await countBy(EndSemMark, offeringIds, WHOLE);
  const inTheirs = { offeringId: { $in: [...back.keys()] } };
  const left = await Enrollment.find({ ...inTheirs, status: 'dropped' }, { offeringId: 1, studentId: 1 }).lean();
  if (left.length === 0) return back;
  const placeOf = (one: { offeringId: Types.ObjectId; studentId: Types.ObjectId }) =>
    `${String(one.offeringId)}:${String(one.studentId)}`;
  const places = new Set(left.map(placeOf));
  const rows = await EndSemMark.find(
    { ...inTheirs, ...WHOLE, studentId: { $in: left.map((one) => one.studentId) } },
    { offeringId: 1, studentId: 1 },
  ).lean();
  for (const row of rows.filter((one) => places.has(placeOf(one)))) {
    const id = String(row.offeringId);
    back.set(id, (back.get(id) ?? 0) - 1);
  }
  return back;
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

// How many grade sheets a batch has to publish: those worked out, and until then one for each of its students. Whoever is
// in no class with credits this term gets none.
const dueOf = (counts: Record<GradeSheetStatus, number>, students: number) =>
  counts.incomplete + counts.draft + counts.published || students;

export type ExamsTerm = {
  // Whether the viewer keeps these marks, or only sees them.
  canManage: boolean;
  terms: Option[];
  termId: string | null;
  // `sent`, `back`: the batches whose marks are all with the exam section, and whose exam marks are all here, or that have
  // all their classes locked and no exam; `due`: the grade sheets there are to publish.
  totals: {
    intakes: number;
    classes: number;
    locked: number;
    sent: number;
    back: number;
    published: number;
    due: number;
  };
  rows: {
    id: string;
    name: string;
    students: number;
    classes: number;
    locked: number;
    sent: boolean;
    back: boolean;
    marks: { done: number; of: number };
    sheets: Record<GradeSheetStatus, number>;
    due: number;
  }[];
  total: number;
};

// /exams: every batch with credit courses in the term, ten a page by name.
export async function getExamsTerm(termId: string | undefined, page: number): Promise<ExamsTerm> {
  const { viewer, permission, canManage } = await requireMarks();
  await db();
  const [{ options, term }, departments] = await Promise.all([
    termChoices(termId),
    scopeDepartments(viewer, permission),
  ]);
  const empty = { canManage, terms: options.map(called), termId: term ? String(term._id) : null, rows: [], total: 0 };
  if (!term) {
    const none = { intakes: 0, classes: 0, locked: 0, sent: 0, back: 0, published: 0, due: 0 };
    return { ...empty, totals: none };
  }
  // A class lies in its batch's department, so the batches are those of the classes the viewer reaches.
  const theirs = departments ? { departmentId: { $in: departments } } : {};
  const offerings = await Offering.find(
    { ...creditCourses(term._id), ...theirs },
    { intakeId: 1, lockedAt: 1, lastPushedAt: 1 },
  ).lean();
  const classesOf = Map.groupBy(offerings, (o) => String(o.intakeId));
  const [intakes, ids] = await Promise.all([
    Intake.find({ _id: { $in: [...classesOf.keys()] } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
    examined(offerings.map((o) => o._id)),
  ]);
  const intakeIds = intakes.map((intake) => intake._id);
  const [students, enrolled, marked, sheets] = await Promise.all([
    Membership.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { intakeId: { $in: intakeIds }, status: 'active' } },
      { $group: { _id: '$intakeId', n: { $sum: 1 } } },
    ]),
    countBy(Enrollment, ids, { status: 'active' }),
    marksBack(ids),
    sheetCounts(term._id, intakeIds),
  ]);
  const studentsOf = new Map(students.map((one) => [String(one._id), one.n]));
  const exams = new Set(ids.map(String));
  const rows = intakes.map((intake) => {
    const id = String(intake._id);
    const mine = classesOf.get(id) ?? [];
    const sum = (counts: Map<string, number>) => mine.reduce((n, o) => n + (counts.get(String(o._id)) ?? 0), 0);
    const students = studentsOf.get(id) ?? 0;
    const counts = sheets.get(id) ?? { incomplete: 0, draft: 0, published: 0 };
    const locked = mine.filter((o) => o.lockedAt).length;
    const withExam = mine.filter((o) => exams.has(String(o._id)));
    const marks = { done: sum(marked), of: sum(enrolled) };
    const over = withExam.length === 0 && locked === mine.length;
    return {
      id,
      name: intake.name,
      students,
      classes: mine.length,
      locked,
      sent: over || (withExam.length > 0 && withExam.every(isSent)),
      back: over || (withExam.length > 0 && marks.done >= marks.of),
      marks,
      sheets: counts,
      due: dueOf(counts, students),
    };
  });
  const total = (count: (row: (typeof rows)[number]) => number) => rows.reduce((n, row) => n + count(row), 0);
  return {
    ...empty,
    totals: {
      intakes: rows.length,
      classes: offerings.length,
      locked: total((row) => row.locked),
      sent: rows.filter((row) => row.sent).length,
      back: rows.filter((row) => row.back).length,
      published: total((row) => row.sheets.published),
      due: total((row) => row.due),
    },
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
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
  // Open, and locked as it is without a reason: a policy says what its marks are, and no student's are missing.
  ready: boolean;
  incomplete: Incomplete[];
  // Attendance is a part of its marks and no class is recorded in the LMS, so nobody has marks for it (Q-58).
  noClasses: boolean;
  // Whether it is examined: a class without an exam waits for no marks of one.
  exam: boolean;
  locked: { at: Date; by: string } | null;
  // Whether it is in a file sent since it was locked.
  sent: boolean;
  endSem: number;
  // The policy it is marked by: null where it has none yet.
  policy: { id: string | null; name: string } | null;
};

export type SheetRow = {
  studentId: string;
  name: string;
  rollNo: string;
  status: GradeSheetStatus;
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
  sheets: { counts: Record<GradeSheetStatus, number>; due: number; rows: SheetRow[]; total: number };
};

// /exams/<intakeId>: the batch's credit courses this term, the last run of each kind, and a page of its sheets.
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
    lastPushedAt: 1,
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
    marksBack(ids),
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
      ready: !o.lockedAt && Boolean(o.policy) && complete >= students,
      incomplete: gapsOf.get(String(o._id)) ?? [],
      noClasses,
      exam: creditTotal(examCredits(o.credits, markingOf(o))) > 0,
      locked: o.lockedAt ? { at: o.lockedAt, by: nameOf.get(String(o.lockedBy)) ?? 'an administrator' } : null,
      sent: isSent(o),
      endSem: marked.get(String(o._id)) ?? 0,
      policy: o.policy ? { id: o.policy.policyId ? String(o.policy.policyId) : null, name: o.policy.name } : null,
    };
  });
  const [lockRun, exportRun, importRun, sheetRun] = await Promise.all(runs.map((run) => runOf(run)));
  const counts = (await sheetCounts(term._id, [intake._id])).get(String(intake._id)) ?? {
    incomplete: 0,
    draft: 0,
    published: 0,
  };
  return {
    canManage,
    intake: { id: String(intake._id), name: intake.name, sections: intake.sections },
    terms: options.map(called),
    term: { id: String(term._id), code: term.code, name: term.name },
    students,
    courses: rows,
    lockRun,
    exportRun,
    importRun,
    sheetRun,
    sheets: {
      counts,
      due: dueOf(counts, students),
      ...(await sheetPage(term._id, intake._id, filter.status, filter.page)),
    },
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

// One page of the batch's sheets, by roll number: all of them, or those in one state.
async function sheetPage(
  termId: Types.ObjectId,
  intakeId: Types.ObjectId,
  status: GradeSheetStatus | undefined,
  page: number,
) {
  const ids = await GradeSheet.distinct('studentId', { termId, intakeId, ...(status && { status }) });
  const students = await Membership.find({ userId: { $in: ids } }, { userId: 1, name: 1, rollNo: 1 })
    .sort({ rollNo: 1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize)
    .lean()
    .then((members) => members.map(asPerson));
  const sheets = await GradeSheet.find(
    { termId, studentId: { $in: students.map((s) => s._id) } },
    { studentId: 1, status: 1, credits: 1, sgpa: 1, rows: 1, missing: 1 },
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
        status: sheet?.status ?? 'incomplete',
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
  university: string;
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
  university = '',
): SheetView {
  return {
    university,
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
  const whose = { name: student.name, rollNo: student.rollNo ?? '—', batch: intake.name };
  return viewOf(sheet, term, whose, viewer.workspace?.name);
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
      viewOf(
        sheet,
        term,
        { name: viewer.name, rollNo: me?.rollNo ?? '—', batch: intakeOf.get(String(sheet.intakeId)) ?? '' },
        viewer.workspace?.name,
      ),
    );
}

export type ExamGrid = {
  id: string;
  title: string;
  section: string | null;
  papers: Paper[];
  rows: {
    id: string;
    name: string;
    rollNo: string;
    // Below the least internal marks, so they may not sit the exam and no mark is waited for.
    kept: boolean;
    marks: Partial<Record<string, number | 'AB'>>;
  }[];
  total: number;
};

// The exam marks of a locked class, ten students a page, for whoever types them here instead of sending a file (D39).
// Null: it has none to type, or not by this viewer.
export async function getExamGrid(offeringId: string, page: number): Promise<ExamGrid | null> {
  const { viewer, permission, canManage } = await requireMarks();
  if (!canManage || !isValidObjectId(offeringId)) return null;
  await db();
  const offering = await Offering.findById(offeringId, {
    courseId: 1,
    intakeId: 1,
    section: 1,
    credits: 1,
    policy: 1,
    lockedAt: 1,
    title: 1,
  }).lean();
  const rules = offering?.lockedAt ? markingOf(offering) : null;
  if (!offering || !rules || !(await intakeInScope(viewer, permission, String(offering.intakeId)))) return null;
  const papers = papersOf(offering.credits, rules);
  if (papers.length === 0) return null;
  const ids = await Enrollment.distinct('studentId', { offeringId: offering._id, status: 'active' });
  const [course, students] = await Promise.all([
    Course.findById(offering.courseId, { title: 1 }).lean(),
    Membership.find({ userId: { $in: ids } }, { userId: 1, name: 1, rollNo: 1 })
      .sort({ rollNo: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
  ]);
  const theirs = { offeringId: offering._id, studentId: { $in: students.map((one) => one.userId) } };
  const [marks, internals] = await Promise.all([
    EndSemMark.find(theirs, { studentId: 1, externals: 1 }).lean(),
    InternalMark.find(theirs, { studentId: 1, components: 1 }).lean(),
  ]);
  const marksOf = new Map(marks.map((row) => [String(row.studentId), row.externals]));
  const internalOf = new Map(internals.map((row) => [String(row.studentId), row.components]));
  return {
    id: String(offering._id),
    title: course?.title ?? offering.title,
    section: offering.section ?? null,
    papers,
    rows: students.map(({ userId, name, rollNo }) => {
      const id = String(userId);
      return {
        id,
        name,
        rollNo: rollNo ?? '—',
        kept: barred(offering.credits, rules, internalOf.get(id) ?? null),
        marks: examMarksOf(marksOf.get(id) ?? []),
      };
    }),
    total: ids.length,
  };
}
