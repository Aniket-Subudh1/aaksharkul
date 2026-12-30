import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { scopeDepartments, scopeFilter } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { termBatches } from '@/lib/data/classes';
import { STALE_RUN_MS } from '@/lib/data/exams';
import { rolesGranting } from '@/lib/data/members';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { formatCredits } from '@/lib/domain/catalog';
import { activeOn } from '@/lib/domain/membership';
import { semesterAt } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { SyncRun, type SyncRunDoc } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { OFFERING_NEEDS, SETUP_LINES, type OFFERING_STATUSES, type OfferingNeed } from '@/lib/schemas/structure';
import { isValidObjectId, Types, type PipelineStage } from 'mongoose';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

type Option = { id: string; label: string };

export type CourseOption = Option & { basket: string | null; project: boolean };

// The courses a programme lists, for the New offering dialog (grouped by basket there).
async function readCurriculumOptions(workspaceId: string, programId: string): Promise<CourseOption[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const entries = await CurriculumEntry.find({ programId }, { courseId: 1, basket: 1 }).limit(1000).lean();
    const basketOf = new Map(entries.map((e) => [String(e.courseId), e.basket ?? null]));
    const courses = await Course.find(
      { _id: { $in: entries.map((e) => e.courseId) }, status: { $ne: 'archived' } },
      { code: 1, title: 1, credits: 1 },
    )
      .sort({ code: 1 })
      .lean();
    return courses.map((c) => ({
      id: String(c._id),
      label: `${c.code} · ${c.title} · ${formatCredits(c.credits)}`,
      basket: basketOf.get(String(c._id)) ?? null,
      project: c.credits.project > 0,
    }));
  });
}

// M14 (ROL-02), M19: the runs the viewer sets up, as a filter on offerings, and the departments of their scope (null:
// every department). A head of department's are their department's.
async function managed() {
  const viewer = await requireViewer('courses.manage');
  const [filter, departments] = await Promise.all([
    scopeFilter(viewer, 'courses.manage'),
    scopeDepartments(viewer, 'courses.manage'),
  ]);
  if (!filter) notFound();
  return { viewer, filter, departments };
}

// M24 (§6): the classes someone may look at: those they run, or those they oversee and change nothing of, as a dean.
async function overseen() {
  const { permissions } = await requireViewer('member');
  const permission = permissions.has('courses.manage') ? 'courses.manage' : 'courses.view';
  const viewer = await requireViewer(permission);
  const filter = await scopeFilter(viewer, permission);
  if (!filter) notFound();
  return { viewer, filter };
}

export async function listCurriculumForSelect(programId: string): Promise<CourseOption[]> {
  const { departments } = await managed();
  await requireModule('structure');
  if (departments) {
    await db();
    if (!isValidObjectId(programId)) return [];
    if (!(await Program.exists({ _id: programId, departmentId: { $in: departments } }))) return [];
  }
  return readCurriculumOptions(await workspaceInScope(), programId);
}

export type IntakeOption = Option & {
  programId: string;
  programme: string;
  departmentId: string | null;
  sections: string[];
};

// Active batches of every programme, for the first step of the New offering dialog.
export async function listIntakesForSelect(): Promise<IntakeOption[]> {
  const { departments } = await managed();
  await requireModule('structure');
  return readIntakeOptions(await workspaceInScope(), departments);
}

// M18 T2: some departments' batches, or every batch; expired by the batch and programme actions.
async function readIntakeOptions(workspaceId: string, departments: string[] | null): Promise<IntakeOption[]> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId), cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const own = departments
      ? await Program.find({ departmentId: { $in: departments } }, { _id: 1 })
          .limit(500)
          .lean()
      : null;
    const docs = await Intake.find(
      { status: 'active', ...(own ? { programId: { $in: own.map((p) => p._id) } } : {}) },
      { programId: 1, name: 1, startYear: 1, sections: 1 },
    )
      .sort({ programId: 1, startYear: -1 })
      .limit(500)
      .lean();
    const programs = await Program.find(
      { _id: { $in: docs.map((b) => b.programId) } },
      { code: 1, name: 1, departmentId: 1 },
    ).lean();
    const byId = new Map(programs.map((p) => [String(p._id), p]));
    return docs.map((b) => {
      const program = byId.get(String(b.programId));
      return {
        id: String(b._id),
        label: b.name,
        programId: String(b.programId),
        programme: program ? `${program.code} · ${program.name}` : '—',
        departmentId: program?.departmentId ? String(program.departmentId) : null,
        sections: b.sections,
      };
    });
  });
}

export async function listTermsForSelect(): Promise<(Option & { current: boolean })[]> {
  await managed();
  await requireModule('structure');
  const { options, now } = await termChoices();
  return options.map(({ id, label }) => {
    const current = id === String(now?._id);
    return { id, label: current ? `${label} (current)` : label, current };
  });
}

// The teachers of a department, ticked by name in the offering dialogs (a department has at most a few hundred):
// its members whose roles let them teach or assist.
export async function listDepartmentFaculty(departmentId: string | null): Promise<Option[]> {
  const { departments } = await managed();
  await requireModule('structure');
  if (!departmentId || (departments && !departments.includes(departmentId))) return [];
  await db();
  const docs = await Membership.find(
    { departmentId, ...activeOn(new Date()), roleIds: { $in: await rolesGranting('courses.create', 'assistant') } },
    { userId: 1, name: 1 },
  )
    .limit(200)
    .lean();
  return docs.map((m) => ({ id: String(m.userId), label: m.name })).sort((a, b) => a.label.localeCompare(b.label));
}

export type OfferingRow = {
  id: string;
  title: string;
  termCode: string;
  status: (typeof OFFERING_STATUSES)[number];
  faculty: { id: string; name: string; email: string | null }[];
  students: number;
  // M06: a credit offering whose marks are not locked, so an admin may refresh its evaluation policy.
  refreshable: boolean;
};

export type OfferingFilter = {
  q?: string;
  termId?: string;
  departmentId?: string;
  status?: (typeof OFFERING_STATUSES)[number];
  need?: OfferingNeed;
};

// Each offering's first gap as `need`: still a draft, no teacher, no active student, no published course plan, else
// ready. One indexed look-up per offering ({ offeringId, status }), stopping at the first student.
const needStages = (): PipelineStage[] => [
  {
    $lookup: {
      from: Enrollment.collection.name,
      localField: '_id',
      foreignField: 'offeringId',
      // M19: a lookup reads a second collection the tenant plugin does not filter; keep it in this workspace.
      let: { workspaceId: '$workspaceId' },
      pipeline: [
        { $match: { status: 'active', $expr: { $eq: ['$workspaceId', '$$workspaceId'] } } },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ],
      as: 'anyStudent',
    },
  },
  {
    $addFields: {
      need: {
        $switch: {
          branches: [
            { case: { $eq: ['$status', 'draft'] }, then: 'draft' },
            { case: { $eq: [{ $size: '$facultyIds' }, 0] }, then: 'no_teacher' },
            { case: { $eq: [{ $size: '$anyStudent' }, 0] }, then: 'no_students' },
            { case: { $eq: [{ $ifNull: ['$plan.publishedAt', null] }, null] }, then: 'no_plan' },
          ],
          default: 'ready',
        },
      },
    },
  },
];

export type OfferingNeeds = {
  counts: Record<OfferingNeed, number>;
  // The first few still missing something, the earliest gap first (admin Home's "Needs setting up").
  gaps: { id: string; title: string; need: Exclude<OfferingNeed, 'ready'> }[];
};

const GAPS_SHOWN = 5;

// Admin Home: a term's offerings counted by their first gap, and the first few that are not ready.
export async function offeringNeeds(termId: Types.ObjectId): Promise<OfferingNeeds> {
  const { filter } = await managed();
  await db();
  const [result] = await Offering.aggregate<{
    counts: { _id: OfferingNeed; n: number }[];
    gaps: { _id: Types.ObjectId; title: string; need: OfferingNeed; rank: number }[];
  }>([
    { $match: { termId, ...filter } },
    ...needStages(),
    {
      $facet: {
        counts: [{ $group: { _id: '$need', n: { $sum: 1 } } }],
        gaps: [
          { $match: { need: { $ne: 'ready' } } },
          { $addFields: { rank: { $indexOfArray: [[...OFFERING_NEEDS], '$need'] } } },
          { $sort: { rank: 1, title: 1 } },
          { $limit: GAPS_SHOWN },
          { $project: { title: 1, need: 1, rank: 1 } },
        ],
      },
    },
  ]);
  const count = (need: OfferingNeed) => result?.counts.find((r) => r._id === need)?.n ?? 0;
  return {
    counts: {
      draft: count('draft'),
      no_teacher: count('no_teacher'),
      no_students: count('no_students'),
      no_plan: count('no_plan'),
      ready: count('ready'),
    },
    gaps: (result?.gaps ?? []).flatMap((g) =>
      g.need === 'ready' ? [] : [{ id: String(g._id), title: g.title, need: g.need }],
    ),
  };
}

export type OfferingStats = { total: number; active: number; draft: number; completed: number };

// The tiles above the admin offering list, each a count on the { status, _id } index.
export async function getOfferingStats(): Promise<OfferingStats> {
  const { filter: own } = await overseen();
  await requireModule('structure');
  await db();
  const [total, active, draft, completed] = await Promise.all([
    Offering.countDocuments(own),
    Offering.countDocuments({ ...own, status: 'active' }),
    Offering.countDocuments({ ...own, status: 'draft' }),
    Offering.countDocuments({ ...own, status: 'completed' }),
  ]);
  return { total, active, draft, completed };
}

export async function listOfferings(
  page: number,
  filters: OfferingFilter,
): Promise<{ rows: OfferingRow[]; total: number }> {
  const { viewer, filter: own } = await overseen();
  await requireModule('structure');
  await db();
  const q = filters.q?.trim();
  const filter = {
    ...(q ? { $text: { $search: q } } : {}),
    // ObjectIds, not strings: an aggregate's $match is not cast as find's filter is.
    ...(filters.termId ? { termId: new Types.ObjectId(filters.termId) } : {}),
    // M14 (ROL-02), M19: a scoped viewer sees only the offerings of their scope, whatever the URL asks for.
    ...(Object.keys(own).length > 0
      ? own
      : filters.departmentId
        ? { departmentId: new Types.ObjectId(filters.departmentId) }
        : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };
  const projection = { title: 1, termId: 1, status: 1, facultyIds: 1, category: 1, lockedAt: 1 } as const;
  // A word search lists the closest matches first (text score); otherwise the usual order.
  const sort: Record<string, -1 | { $meta: 'textScore' }> =
    '$text' in filter ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 };
  const [docs, total] = filters.need
    ? await Promise.all([
        Offering.aggregate<{
          _id: Types.ObjectId;
          title: string;
          termId: Types.ObjectId;
          status: (typeof OFFERING_STATUSES)[number];
          facultyIds: Types.ObjectId[];
          category: 'ugc' | 'skill';
          lockedAt?: Date | null;
        }>([
          { $match: filter },
          ...needStages(),
          { $match: { need: filters.need } },
          { $sort: sort },
          { $skip: (page - 1) * pageSize },
          { $limit: pageSize },
          { $project: projection },
        ]),
        Offering.aggregate<{ n: number }>([
          { $match: filter },
          ...needStages(),
          { $match: { need: filters.need } },
          { $count: 'n' },
        ]).then((rows) => rows[0]?.n ?? 0),
      ])
    : await Promise.all([
        Offering.find(filter, projection)
          .sort(sort)
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .lean(),
        Offering.countDocuments(filter),
      ]);
  const [terms, faculty, counts] = await Promise.all([
    Term.find({ _id: { $in: docs.map((o) => o.termId) } }, { code: 1 }).lean(),
    User.find({ _id: { $in: docs.flatMap((o) => o.facultyIds) } }, { name: 1, email: 1 }).lean(),
    Enrollment.aggregate<{ _id: unknown; n: number }>([
      { $match: { offeringId: { $in: docs.map((o) => o._id) }, status: 'active' } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
  ]);
  const termCodes = new Map(terms.map((t) => [String(t._id), t.code]));
  const people = new Map(
    faculty.map((f) => [String(f._id), { id: String(f._id), name: f.name, email: f.email ?? null }]),
  );
  const students = new Map(counts.map((c) => [String(c._id), c.n]));
  return {
    rows: docs.map((o) => ({
      id: String(o._id),
      title: o.title,
      termCode: termCodes.get(String(o.termId)) ?? '—',
      status: o.status,
      faculty: o.facultyIds.flatMap((id) => people.get(String(id)) ?? []),
      students: students.get(String(o._id)) ?? 0,
      // Refreshing the evaluation policy is the marking policy's (`evaluation.manage`).
      refreshable: viewer.permissions.has('evaluation.manage') && o.category === 'ugc' && !o.lockedAt,
    })),
    total,
  };
}

// --- M24 (UNI-10): a term's classes, all at once ---

export type TermPlan = {
  term: { id: string; label: string };
  batches: {
    id: string;
    name: string;
    // The one it is in that term, by its year and the term's first day; null when it has not started or is over.
    semester: number | null;
    // For each semester of its programme, the first one first: how many classes it has yet to get.
    classes: number[];
    students: number;
    // Those of them who are in none of its sections, and so join no class of a section.
    unplaced: number;
  }[];
  // Courses of these programmes nobody has said the semester of: they get no class here.
  noSemester: number;
};

// What making a term's classes would make, for whoever runs them, before anything is made.
export async function getTermPlan(termId: string): Promise<TermPlan> {
  const { departments } = await managed();
  await requireModule('structure');
  await db();
  const term = isValidObjectId(termId) ? await Term.findById(termId, { code: 1, name: 1, startsOn: 1 }).lean() : null;
  if (!term) notFound();
  const { batches, noSemester } = await termBatches(termId, departments);
  const counts = await Membership.aggregate<{ _id: { intakeId: Types.ObjectId; section?: string | null }; n: number }>([
    { $match: { ...activeOn(new Date()), intakeId: { $in: batches.map(({ intake }) => intake._id) } } },
    { $group: { _id: { intakeId: '$intakeId', section: '$section' }, n: { $sum: 1 } } },
  ]);
  const studentsOf = Map.groupBy(counts, (row) => String(row._id.intakeId));
  const sum = (rows: typeof counts) => rows.reduce((total, row) => total + row.n, 0);
  return {
    term: { id: termId, label: `${term.code} · ${term.name}` },
    batches: batches.map(({ intake, semesters, missing }) => {
      const semester = semesterAt(intake.startYear, istDayKey(term.startsOn));
      const students = studentsOf.get(String(intake._id)) ?? [];
      return {
        id: String(intake._id),
        name: intake.name,
        semester: semester >= 1 && semester <= semesters ? semester : null,
        classes: Array.from({ length: semesters }, (_, i) => missing(i + 1).length),
        students: sum(students),
        unplaced: intake.sections.length === 0 ? 0 : sum(students.filter((row) => !row._id.section)),
      };
    }),
    noSemester,
  };
}

const FAILURES_SHOWN = 100;

export type ClassRun = {
  id: string;
  kind: SyncRunDoc['kind'];
  status: SyncRunDoc['status'] | 'stopped';
  at: Date;
  // How many classes it goes through (null: not counted yet), and how many of them are done.
  rows: number | null;
  applied: number;
  failed: number;
  // The first of what could not be done; `failed` counts them all.
  failures: { what: string | null; why: string }[];
};

const runView = (run: SyncRunDoc & { _id: Types.ObjectId }): ClassRun => ({
  ...{ id: String(run._id), kind: run.kind, at: run.startedAt },
  status: run.status === 'running' && Date.now() - run.updatedAt.getTime() > STALE_RUN_MS ? 'stopped' : run.status,
  ...{ rows: run.stats.rows ?? null, applied: run.stats.applied, failed: run.stats.failed },
  failures: run.failures.slice(0, FAILURES_SHOWN).map(({ key, message }) => ({ what: key ?? null, why: message })),
});

// How the last run that made or took away a term's classes stands. Someone who looks after a part of the university sees
// their own.
export async function getClassRun(termId: string): Promise<ClassRun | null> {
  const { viewer, departments } = await managed();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(termId)) return null;
  const run = await SyncRun.findOne({
    ...{ kind: { $in: ['classes_make', 'classes_remove'] }, termId, intakeId: null },
    ...(departments && { actorId: viewer.id }),
  })
    .sort({ startedAt: -1 })
    .lean();
  return run && runView(run);
}

// The students who could not change classes with a section the viewer gave them, as their notice says.
export async function getSeatRun(id: string): Promise<ClassRun | null> {
  const viewer = await requireViewer('members.manage');
  await requireModule('structure');
  await db();
  if (!isValidObjectId(id)) return null;
  const run = await SyncRun.findOne({ _id: id, kind: 'classes_seat', actorId: viewer.id }).lean();
  return run && runView(run);
}

// A term's classes that nobody teaches yet, as lines to add a teacher to: the ones `readTeachers` takes back.
export async function listUnstaffed(termId: string): Promise<{ lines: string; total: number }> {
  const { filter: own } = await managed();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(termId)) return { lines: '', total: 0 };
  const filter = { ...own, termId, status: { $ne: 'completed' as const }, facultyIds: [] };
  const [classes, total] = await Promise.all([
    Offering.find(filter, { courseId: 1, intakeId: 1, section: 1 }).sort({ _id: 1 }).limit(SETUP_LINES.teachers).lean(),
    Offering.countDocuments(filter),
  ]);
  const [courses, intakes] = await Promise.all([
    Course.find({ _id: { $in: classes.map((one) => one.courseId) } }, { code: 1 }).lean(),
    Intake.find({ _id: { $in: classes.flatMap((one) => one.intakeId ?? []) } }, { programId: 1, startYear: 1 }).lean(),
  ]);
  const programs = await Program.find({ _id: { $in: intakes.map((intake) => intake.programId) } }, { code: 1 }).lean();
  const codeOf = new Map([...courses, ...programs].map((one) => [String(one._id), one.code ?? '']));
  const intakeOf = new Map(intakes.map((intake) => [String(intake._id), intake]));
  const lines = classes.flatMap(({ courseId, intakeId, section }) => {
    const intake = intakeOf.get(String(intakeId));
    if (!intake) return [];
    const programme = codeOf.get(String(intake.programId));
    return [[programme, intake.startYear, section ?? '', codeOf.get(String(courseId)), ''].join('\t')];
  });
  return { lines: lines.toSorted((a, b) => a.localeCompare(b)).join('\n'), total };
}

// While an offering's marks are locked, nothing may change a score, the state of results, an enrolment, the
// evaluation copy or what feeds the internal marks. A standalone test has no offering and no lock.
export async function assertUnlocked(offeringId: Types.ObjectId | string | null | undefined): Promise<void> {
  if (!offeringId) return;
  await db();
  const offering = await Offering.findById(offeringId, { lockedAt: 1 }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Course offering not found.');
  if (offering.lockedAt) throw new AppError('LOCKED', 'Marks for this course are locked.');
}
