import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { scopeDepartments, scopeFilter } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { termBatches, unmarkedOf } from '@/lib/data/classes';
import { STALE_RUN_MS } from '@/lib/data/exams';
import { rolesGranting } from '@/lib/data/members';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { formatCredits } from '@/lib/domain/catalog';
import { activeOn } from '@/lib/domain/membership';
import { semesterAt, termStatus } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering, type OfferingDoc } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { SyncRun, type SyncRunDoc } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { User } from '@/lib/models/user';
import { queueTermClasses } from '@/lib/queue';
import { pageSize } from '@/lib/schemas/common';
import { CLASS_RUNS, type ClassRunKind, type TermClassesJob } from '@/lib/schemas/jobs';
import {
  MAX_TERM_BATCHES,
  OFFERING_NEEDS,
  type ClassState,
  type OFFERING_STATUSES,
  type OfferingNeed,
} from '@/lib/schemas/structure';
import { isValidObjectId, Types, type PipelineStage } from 'mongoose';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

type Option = { id: string; label: string };

// `elective`: its students choose it, so a class of it starts with nobody.
export type CourseOption = Option & { elective: boolean; project: boolean };

// The courses a programme lists, for whoever makes a class of one.
async function readCurriculumOptions(workspaceId: string, programId: string): Promise<CourseOption[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag(cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const [entries, program] = await Promise.all([
      CurriculumEntry.find({ programId }, { courseId: 1, basket: 1 }).limit(1000).lean(),
      Program.findById(programId, { baskets: 1 }).lean(),
    ]);
    const chosen = new Set(program?.baskets.flatMap(({ name, scope }) => (scope === 'choice' ? [name] : [])));
    const electives = new Set(entries.flatMap((e) => (e.basket && chosen.has(e.basket) ? [String(e.courseId)] : [])));
    const courses = await Course.find(
      { _id: { $in: entries.map((e) => e.courseId) }, status: { $ne: 'archived' } },
      { code: 1, title: 1, credits: 1 },
    )
      .sort({ code: 1 })
      .lean();
    return courses.map((c) => ({
      id: String(c._id),
      label: `${c.code} · ${c.title} · ${formatCredits(c.credits)}`,
      elective: electives.has(String(c._id)),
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
  const [filter, departments] = await Promise.all([
    scopeFilter(viewer, permission),
    scopeDepartments(viewer, permission),
  ]);
  if (!filter) notFound();
  return { viewer, filter, departments };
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
  department: Option | null;
  sections: string[];
};

// The batches that study now, of every programme whose classes someone may look at: to make a class for.
export async function listIntakesForSelect(): Promise<IntakeOption[]> {
  const { departments } = await overseen();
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
      .sort({ startYear: -1, name: 1 })
      .limit(MAX_TERM_BATCHES)
      .lean();
    const programs = await Program.find(
      { _id: { $in: docs.map((b) => b.programId) } },
      { code: 1, name: 1, departmentId: 1 },
    ).lean();
    const named = await Department.find(
      { _id: { $in: programs.flatMap((p) => p.departmentId ?? []) } },
      { code: 1, name: 1 },
    ).lean();
    const byId = new Map(programs.map((p) => [String(p._id), p]));
    return docs.map((b) => {
      const program = byId.get(String(b.programId));
      const department = named.find((d) => program?.departmentId?.equals(d._id));
      return {
        id: String(b._id),
        label: b.name,
        programId: String(b.programId),
        programme: program ? `${program.code} · ${program.name}` : '—',
        department: department
          ? { id: String(department._id), label: `${department.code} · ${department.name}` }
          : null,
        sections: b.sections,
      };
    });
  });
}

export type ClassTerm = Option & { startsOn: string; endsOn: string };

// The terms whose classes there are to look at, by name (with the code where two have the same), and the one to show: the
// one asked for, else the one running, or between two the one to come.
export async function listClassTerms(asked?: string): Promise<{ options: Option[]; term: ClassTerm | null }> {
  await overseen();
  await requireModule('structure');
  const { options, term } = await termChoices(asked, true);
  return {
    options: options.map(({ id, name, label }) => ({
      id,
      label: options.some((other) => other.id !== id && other.name === name) ? label : name,
    })),
    term: term && {
      id: String(term._id),
      label: term.name,
      startsOn: istDayKey(term.startsOn),
      endsOn: istDayKey(term.endsOn),
    },
  };
}

// The teachers of a department, offered first for its classes (it has at most a few hundred): its members whose roles let
// them teach or assist.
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
  course: { code: string; title: string };
  // Its batch's name, and its section; null for one that has the whole batch.
  batch: string | null;
  section: string | null;
  // Taken by those who choose it, who are added by hand.
  elective: boolean;
  status: (typeof OFFERING_STATUSES)[number];
  state: ClassState;
  faculty: { id: string; name: string; email: string | null }[];
  students: number;
};

export type OfferingFilter = { q?: string; departmentId?: string; intakeId?: string; state?: ClassState };

// How each class stands as `need`: closed, or the first thing it still needs: a teacher, to be opened, a student, a
// published course plan; else ready. One indexed look-up a class ({ offeringId, status }), stopping at the first student.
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
            { case: { $eq: ['$status', 'completed'] }, then: 'closed' },
            { case: { $eq: [{ $size: '$facultyIds' }, 0] }, then: 'no_teacher' },
            { case: { $eq: ['$status', 'draft'] }, then: 'draft' },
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
  gaps: (OfferingRow & { need: Exclude<OfferingNeed, 'ready'> })[];
};

const GAPS_SHOWN = 5;

// Admin Home: a term's offerings counted by their first gap, and the first few that are not ready.
export async function offeringNeeds(termId: Types.ObjectId): Promise<OfferingNeeds> {
  const { filter } = await managed();
  await db();
  const [result] = await Offering.aggregate<{
    counts: { _id: OfferingNeed; n: number }[];
    gaps: (Listed & { need: Exclude<OfferingNeed, 'ready'> })[];
  }>([
    { $match: { termId, status: { $ne: 'completed' }, ...filter } },
    ...needStages(),
    {
      $facet: {
        counts: [{ $group: { _id: '$need', n: { $sum: 1 } } }],
        gaps: [
          { $match: { need: { $ne: 'ready' } } },
          { $addFields: { rank: { $indexOfArray: [[...OFFERING_NEEDS], '$need'] } } },
          { $sort: { rank: 1, title: 1 } },
          { $limit: GAPS_SHOWN },
          { $project: LISTED },
        ],
      },
    },
  ]);
  const count = (need: OfferingNeed) => result?.counts.find((r) => r._id === need)?.n ?? 0;
  const gaps = result?.gaps ?? [];
  const rows = await rowsOf(gaps);
  return {
    counts: {
      no_teacher: count('no_teacher'),
      draft: count('draft'),
      no_students: count('no_students'),
      no_plan: count('no_plan'),
      ready: count('ready'),
    },
    gaps: gaps.map(({ need }, i) => ({ ...rows[i], need })),
  };
}

// How far a term's classes are (M24, UNI-10): how many there are, have a teacher, are open and are closed, and of those
// not opened yet how many have a teacher, so that they can be; and the batches and departments they are of, to find them
// by. `whole`: the viewer looks after departments, not after single classes, so a term's are theirs to make and take away.
export type TermStanding = {
  classes: number;
  staffed: number;
  open: number;
  closed: number;
  drafts: number;
  toOpen: number;
  whole: boolean;
  batches: Option[];
  departments: Option[];
};

type StandingRow = {
  _id: {
    status: OfferingRow['status'];
    staffed: boolean;
    intakeId?: Types.ObjectId | null;
    departmentId?: Types.ObjectId | null;
  };
  n: number;
};

export async function getTermStanding(termId: string): Promise<TermStanding> {
  const { filter: own, departments: kept } = await overseen();
  await requireModule('structure');
  await db();
  const rows = isValidObjectId(termId)
    ? await Offering.aggregate<StandingRow>([
        // An ObjectId, not a string: an aggregate's $match is not cast as find's filter is.
        { $match: { termId: new Types.ObjectId(termId), ...own } },
        {
          $group: {
            _id: {
              status: '$status',
              staffed: { $ne: ['$facultyIds', []] },
              intakeId: '$intakeId',
              departmentId: '$departmentId',
            },
            n: { $sum: 1 },
          },
        },
      ])
    : [];
  const [batches, departments] = await Promise.all([
    Intake.find({ _id: { $in: rows.flatMap(({ _id }) => _id.intakeId ?? []) } }, { name: 1 })
      .sort({ name: 1 })
      .lean(),
    Department.find({ _id: { $in: rows.flatMap(({ _id }) => _id.departmentId ?? []) } }, { code: 1, name: 1 })
      .sort({ code: 1 })
      .lean(),
  ]);
  const count = (of: (id: (typeof rows)[number]['_id']) => boolean) =>
    rows.reduce((sum, { _id, n }) => sum + (of(_id) ? n : 0), 0);
  return {
    classes: count(() => true),
    staffed: count(({ staffed }) => staffed),
    open: count(({ status }) => status === 'active'),
    closed: count(({ status }) => status === 'completed'),
    drafts: count(({ status }) => status === 'draft'),
    toOpen: count(({ status, staffed }) => status === 'draft' && staffed),
    whole: kept === null || kept.length > 0,
    batches: batches.map((one) => ({ id: String(one._id), label: one.name })),
    departments: departments.map((one) => ({ id: String(one._id), label: `${one.code} · ${one.name}` })),
  };
}

type Listed = Pick<
  OfferingDoc,
  'title' | 'courseId' | 'intakeId' | 'section' | 'elective' | 'status' | 'facultyIds'
> & {
  _id: Types.ObjectId;
  need: ClassState;
};

async function rowsOf(docs: Listed[]): Promise<OfferingRow[]> {
  const [courses, intakes, faculty, counts] = await Promise.all([
    Course.find({ _id: { $in: docs.map((o) => o.courseId) } }, { code: 1, title: 1 }).lean(),
    Intake.find({ _id: { $in: docs.flatMap((o) => o.intakeId ?? []) } }, { name: 1 }).lean(),
    User.find({ _id: { $in: docs.flatMap((o) => o.facultyIds) } }, { name: 1, email: 1 }).lean(),
    Enrollment.aggregate<{ _id: unknown; n: number }>([
      { $match: { offeringId: { $in: docs.map((o) => o._id) }, status: 'active' } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
  ]);
  const courseOf = new Map(courses.map((c) => [String(c._id), c]));
  const batchOf = new Map(intakes.map((b) => [String(b._id), b.name]));
  const people = new Map(
    faculty.map((f) => [String(f._id), { id: String(f._id), name: f.name, email: f.email ?? null }]),
  );
  const students = new Map(counts.map((c) => [String(c._id), c.n]));
  return docs.map((o) => {
    const course = courseOf.get(String(o.courseId));
    return {
      id: String(o._id),
      title: o.title,
      course: { code: course?.code ?? '', title: course?.title ?? o.title },
      batch: batchOf.get(String(o.intakeId)) ?? null,
      section: o.section ?? null,
      elective: Boolean(o.elective),
      status: o.status,
      state: o.need,
      faculty: o.facultyIds.flatMap((id) => people.get(String(id)) ?? []),
      students: students.get(String(o._id)) ?? 0,
    };
  });
}

const LISTED = {
  title: 1,
  courseId: 1,
  intakeId: 1,
  section: 1,
  elective: 1,
  status: 1,
  facultyIds: 1,
  need: 1,
} as const;

// A term's classes a page at a time, by course code; a word searches them, the closest first.
export async function listOfferings(
  termId: string,
  page: number,
  filters: OfferingFilter,
): Promise<{ rows: OfferingRow[]; total: number }> {
  const { filter: own } = await overseen();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(termId)) return { rows: [], total: 0 };
  const q = filters.q?.trim();
  const match = {
    $match: {
      ...(q ? { $text: { $search: q } } : {}),
      termId: new Types.ObjectId(termId),
      ...(filters.intakeId ? { intakeId: new Types.ObjectId(filters.intakeId) } : {}),
      ...(filters.departmentId ? { departmentId: new Types.ObjectId(filters.departmentId) } : {}),
      // M14 (ROL-02), M19: a scoped viewer sees only the classes of their scope, whatever the address asks for.
      ...own,
    },
  };
  const sort: Record<string, 1 | -1 | { $meta: 'textScore' }> = q
    ? { score: { $meta: 'textScore' }, _id: -1 }
    : { title: 1, _id: 1 };
  const paged = [{ $sort: sort }, { $skip: (page - 1) * pageSize }, { $limit: pageSize }];
  // How a class stands is looked up for the page alone, unless that is what is asked for.
  const inState = filters.state && [match, ...needStages(), { $match: { need: filters.state } }];
  const [docs, total] = await Promise.all([
    Offering.aggregate<Listed>([
      ...(inState ? [...inState, ...paged] : [match, ...paged, ...needStages()]),
      { $project: LISTED },
    ]),
    inState
      ? Offering.aggregate<{ n: number }>([...inState, { $count: 'n' }]).then((rows) => rows[0]?.n ?? 0)
      : Offering.countDocuments(match.$match),
  ]);
  return { rows: await rowsOf(docs), total };
}

export type ClassFacts = OfferingRow & {
  term: string;
  credits: string;
  planPublished: boolean;
  // Whether the viewer runs it, or only looks at it, as a dean.
  runs: boolean;
};

// One class, for its side panel. Null for one that is not here, or that the viewer does not reach.
export async function getOfferingFacts(offeringId: string): Promise<ClassFacts | null> {
  const { viewer, filter: own } = await overseen();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(offeringId)) return null;
  const [found] = await Offering.aggregate<
    Listed & Pick<OfferingDoc, 'termId' | 'credits' | 'plan' | 'category' | 'lockedAt'>
  >([{ $match: { _id: new Types.ObjectId(offeringId), ...own } }, ...needStages()]);
  if (!found) return null;
  const [[row], term] = await Promise.all([rowsOf([found]), Term.findById(found.termId, { name: 1 }).lean()]);
  return {
    ...row,
    term: term?.name ?? '',
    credits: formatCredits(found.credits),
    planPublished: Boolean(found.plan.publishedAt),
    runs: viewer.permissions.has('courses.manage'),
  };
}

// --- M24 (UNI-10): a term's classes, all at once ---

export type TermPlan = {
  batches: {
    id: string;
    name: string;
    startYear: number;
    // The one it is in that term, by its year and the term's first day; null when it has not started or is over.
    semester: number | null;
    // For each semester of its programme, the first one first: the courses it has, the classes it has yet to get for
    // them, and how many of those are of courses its students choose, which start with nobody.
    courses: number[];
    classes: number[];
    chosen: number[];
    // The semesters in which it gets none of them yet, as no marking policy counts for it.
    noPolicy: boolean[];
    students: number;
    // Those of them who are in none of its sections, and so join no class of a section.
    unplaced: number;
  }[];
  // Courses of these programmes nobody has said the semester of: they get no class here.
  noSemester: number;
};

// What making a term's classes would make, for whoever runs them, before anything is made. Null once the term is over.
export async function getTermPlan(termId: string): Promise<TermPlan | null> {
  const { departments } = await managed();
  await requireModule('structure');
  await db();
  const term = isValidObjectId(termId) ? await Term.findById(termId, { startsOn: 1, endsOn: 1 }).lean() : null;
  if (!term) notFound();
  if (termStatus(term, new Date()) === 'closed') return null;
  const { batches: found, noSemester, begun } = await termBatches(termId, departments);
  const planned = found.map(({ intake, semesters, coursesIn, missing }) => ({
    intake,
    all: Array.from({ length: semesters }, (_, i) => ({ courses: coursesIn(i + 1), waiting: missing(i + 1) })),
  }));
  const unmarked = await unmarkedOf(
    planned.flatMap(({ intake, all }) =>
      all.flatMap((semester) => semester.waiting.map(({ courseId }) => ({ courseId, intake, semester }))),
    ),
  );
  const held = new Set(unmarked.map((one) => one.semester));
  const batches = planned.map(({ intake, all }) => {
    const semester = semesterAt(intake.startYear, istDayKey(term.startsOn));
    const toMake = all.map((one) => (held.has(one) ? [] : one.waiting));
    return {
      id: String(intake._id),
      name: intake.name,
      startYear: intake.startYear,
      semester: semester >= 1 && semester <= all.length ? semester : null,
      courses: all.map(({ courses }) => courses.length),
      classes: toMake.map((classes) => classes.length),
      chosen: toMake.map((classes) => classes.filter((one) => one.elective).length),
      noPolicy: all.map((one) => held.has(one)),
      sections: intake.sections.length,
    };
  });
  // Once there is nothing left to make the window with these counts is gone, so nobody is counted for it.
  const done = begun && batches.every((one) => !one.semester || one.classes[one.semester - 1] === 0);
  const counts = done
    ? []
    : await Membership.aggregate<{ _id: { intakeId: Types.ObjectId; section?: string | null }; n: number }>([
        { $match: { ...activeOn(new Date()), intakeId: { $in: found.map(({ intake }) => intake._id) } } },
        { $group: { _id: { intakeId: '$intakeId', section: '$section' }, n: { $sum: 1 } } },
      ]);
  const studentsOf = Map.groupBy(counts, (row) => String(row._id.intakeId));
  const sum = (rows: typeof counts) => rows.reduce((total, row) => total + row.n, 0);
  return {
    batches: batches.map(({ sections, ...batch }) => {
      const students = studentsOf.get(batch.id) ?? [];
      const unplaced = sections === 0 ? 0 : sum(students.filter((row) => !row._id.section));
      return { ...batch, students: sum(students), unplaced };
    }),
    noSemester,
  };
}

// Something done to all of a term's classes, in the worker, one run at a time, so nobody takes away or changes what
// another is making. The caller has checked who asks.
export async function startClassRun(
  run: { kind: ClassRunKind; termId: string; policyId?: string },
  by: string,
  work: Omit<TermClassesJob, 'runId'>,
): Promise<void> {
  const running = await SyncRun.exists({
    kind: { $in: CLASS_RUNS },
    termId: run.termId,
    intakeId: null,
    status: 'running',
    updatedAt: { $gt: new Date(Date.now() - STALE_RUN_MS) },
  });
  if (running) {
    throw new AppError('CONFLICT', "This term's classes are being worked on right now. Try again in a minute.");
  }
  const { _id } = await SyncRun.create({ ...run, actorId: by, startedAt: new Date() });
  try {
    await queueTermClasses({ runId: String(_id), ...work });
  } catch (error) {
    // Nothing will come of this run, so it must not keep the next one waiting.
    await SyncRun.deleteOne({ _id });
    throw error;
  }
}

const FAILURES_SHOWN = 100;

export type ClassRun = {
  kind: SyncRunDoc['kind'];
  status: SyncRunDoc['status'] | 'stopped';
  // How long ago it ended, or was last heard of, in milliseconds.
  age: number;
  // How many classes it goes through (null: not counted yet), and how many of them are done.
  rows: number | null;
  applied: number;
  failed: number;
  // The first of what could not be done; `failed` counts them all.
  failures: { what: string | null; why: string }[];
};

export function runView(run: SyncRunDoc): ClassRun {
  const age = Date.now() - (run.finishedAt ?? run.updatedAt).getTime();
  return {
    kind: run.kind,
    age,
    status: run.status === 'running' && age > STALE_RUN_MS ? 'stopped' : run.status,
    rows: run.stats.rows ?? null,
    applied: run.stats.applied,
    failed: run.stats.failed,
    failures: run.failures.slice(0, FAILURES_SHOWN).map(({ key, message }) => ({ what: key ?? null, why: message })),
  };
}

// How the last run that made or took away a term's classes stands. Someone who looks after a part of the university sees
// their own.
export async function getClassRun(termId: string): Promise<ClassRun | null> {
  const { viewer, departments } = await managed();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(termId)) return null;
  const run = await SyncRun.findOne({
    kind: { $in: ['classes_make', 'classes_remove'] },
    termId,
    intakeId: null,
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

export type TeacherGrid = {
  // The batches with classes that term, each with how many of theirs nobody teaches yet.
  batches: (Option & { waiting: number })[];
  batchId: string;
  // Its sections with classes, and every course with its classes, by section; null where the whole batch is one class.
  sections: string[];
  courses: (Option & {
    code: string;
    classes: { id: string; section: string | null; elective: boolean; teachers: string[] }[];
  })[];
  // Who teaches in the batch's department, offered before anyone else.
  teachers: Option[];
};

// Who teaches a batch's classes of a term, course by section, for whoever runs them: the batch asked for, else the first
// with a class that has no teacher. Null once every class that is not closed has one.
export async function getTeacherGrid(termId: string, intakeId?: string): Promise<TeacherGrid | null> {
  const { filter: own } = await managed();
  await requireModule('structure');
  await db();
  if (!isValidObjectId(termId)) return null;
  const open = { ...own, termId: new Types.ObjectId(termId), status: { $ne: 'completed' as const } };
  const counts = await Offering.aggregate<{ _id: Types.ObjectId | null; waiting: number }>([
    { $match: open },
    { $group: { _id: '$intakeId', waiting: { $sum: { $cond: [{ $eq: ['$facultyIds', []] }, 1, 0] } } } },
  ]);
  if (counts.every((row) => row.waiting === 0)) return null;
  const intakes = await Intake.find({ _id: { $in: counts.flatMap((row) => row._id ?? []) } }, { name: 1, programId: 1 })
    .sort({ name: 1 })
    .lean();
  const waitingOf = new Map(counts.map((row) => [String(row._id), row.waiting]));
  const waiting = (id: Types.ObjectId) => waitingOf.get(String(id)) ?? 0;
  const batch =
    intakes.find((one) => String(one._id) === intakeId) ?? intakes.find((one) => waiting(one._id) > 0) ?? intakes.at(0);
  if (!batch) return null;
  const [classes, program] = await Promise.all([
    Offering.find({ ...open, intakeId: batch._id }, { courseId: 1, section: 1, elective: 1, facultyIds: 1 })
      .limit(1000)
      .lean(),
    Program.findById(batch.programId, { departmentId: 1 }).lean(),
  ]);
  const [courses, people, teachers] = await Promise.all([
    Course.find({ _id: { $in: classes.map((one) => one.courseId) } }, { code: 1, title: 1 })
      .sort({ code: 1 })
      .lean(),
    User.find({ _id: { $in: classes.flatMap((one) => one.facultyIds) } }, { name: 1 }).lean(),
    listDepartmentFaculty(program?.departmentId ? String(program.departmentId) : null),
  ]);
  const nameOf = new Map(people.map((one) => [String(one._id), one.name]));
  return {
    batches: intakes.map((one) => ({ id: String(one._id), label: one.name, waiting: waiting(one._id) })),
    batchId: String(batch._id),
    sections: [...new Set(classes.flatMap((one) => one.section ?? []))].toSorted(),
    courses: courses.map((course) => ({
      id: String(course._id),
      code: course.code ?? '',
      label: course.title,
      classes: classes
        .filter((one) => one.courseId.equals(course._id))
        .map((one) => ({
          id: String(one._id),
          section: one.section ?? null,
          elective: Boolean(one.elective),
          teachers: one.facultyIds.flatMap((id) => nameOf.get(String(id)) ?? []),
        })),
    })),
    teachers,
  };
}

// While an offering's marks are locked, nothing may change a score, the state of results, an enrolment, the
// evaluation copy or what feeds the internal marks. A standalone test has no offering and no lock.
export async function assertUnlocked(offeringId: Types.ObjectId | string | null | undefined): Promise<void> {
  if (!offeringId) return;
  await db();
  const offering = await Offering.findById(offeringId, { lockedAt: 1 }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Course not found.');
  if (offering.lockedAt) throw new AppError('LOCKED', 'Marks for this course are locked.');
}
