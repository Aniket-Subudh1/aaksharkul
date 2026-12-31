import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { isValidObjectId, type Model, type Types } from 'mongoose';
import { can, scopeDepartments } from '@/lib/auth/access';
import { hasModule, requireModule, requireOneOf } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { presetRoles, rolesGranting } from '@/lib/data/members';
import { termChoices } from '@/lib/data/terms';
import { db } from '@/lib/db';
import { creditTotal, type Credits } from '@/lib/domain/catalog';
import { activeOn } from '@/lib/domain/membership';
import { byOutcomeCode, removable } from '@/lib/domain/outcomes';
import { semesterAt, setupDone, termStatus, type SetupDone, type TermStatus } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import { pageSize } from '@/lib/schemas/common';
import type { Outcome } from '@/lib/schemas/outcomes';
import type { BASKET_SCOPES } from '@/lib/schemas/structure';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

const skip = (page: number) => (page - 1) * pageSize;

// M24 (§6): whoever keeps the structure, and the departments they keep it for: null for all of them. Someone limited to
// a part reads and changes the programmes of their departments, with their batches and courses.
async function keeper(): Promise<string[] | null> {
  return scopeDepartments(await requireViewer('structure.manage'), 'structure.manage');
}
const inDepartments = (departments: string[] | null) => (departments ? { departmentId: { $in: departments } } : {});

// A programme outside the viewer's part is not found, and neither is what hangs from it.
async function requireProgram(programId: string): Promise<void> {
  const departments = await keeper();
  if (!isValidObjectId(programId)) notFound();
  await db();
  if (!(await Program.exists({ _id: programId, ...inDepartments(departments) }))) notFound();
}

type StructureCounts = {
  schools: number;
  departments: number;
  programs: number;
  terms: number;
  intakes: number;
  // Courses of programmes, those nobody has said the semester of, and the programmes in use that have none.
  courses: number;
  noSemester: number;
  noCourses: number;
  // Programmes from the course list still to place (A-61).
  noDepartment: number;
};

// What a workspace has of each thing (M18 T2: expired by the structure and programme actions).
async function readStructureCounts(workspaceId: string): Promise<StructureCounts> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId), cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const taught = await CurriculumEntry.distinct('programId');
    const [schools, departments, programs, noDepartment, noCourses, terms, intakes, courses, noSemester] =
      await Promise.all([
        School.countDocuments(),
        Department.countDocuments(),
        Program.countDocuments(),
        Program.countDocuments({ departmentId: null }),
        Program.countDocuments({ _id: { $nin: taught }, status: 'active' }),
        Term.countDocuments(),
        Intake.countDocuments(),
        CurriculumEntry.countDocuments(),
        CurriculumEntry.countDocuments({ semester: null }),
      ]);
    return { schools, departments, programs, noDepartment, noCourses, terms, intakes, courses, noSemester };
  });
}

const students = async () => ({
  ...activeOn(new Date()),
  candidate: false,
  roleIds: { $in: await presetRoles('student') },
});

// How many marking policies there are, or null where no marks are kept.
const countPolicies = async () => ((await hasModule('evaluation')) ? MarkingPolicy.countDocuments() : null);

// M24 (UNI-01): which steps of a university's checklist are done, for the pages that say how far it is. For whoever
// keeps the whole workspace; null for someone who keeps a part.
export async function getSetupDone(): Promise<SetupDone | null> {
  if (await keeper()) return null;
  const [counts, placed, policies, made] = await Promise.all([
    readStructureCounts(await workspaceInScope()),
    Membership.exists({ ...(await students()), intakeId: { $ne: null } }),
    countPolicies(),
    Offering.exists({}),
  ]);
  return setupDone({ ...counts, students: placed ? 1 : 0, unplaced: 0, policies, classes: made ? 1 : 0 });
}

export type SetupState = StructureCounts & {
  students: number;
  unplaced: number;
  // Whether anybody was added to teach; whoever runs the workspace is not asked about.
  teachers: boolean;
  // Null where no marks are kept.
  policies: number | null;
  classes: number;
  // The first day of the latest term, after which the next one is named.
  lastTerm: string | null;
};

// What there is of each thing its checklist asks for, its students, and those of them in no batch. For whoever keeps
// the whole workspace; null for someone who keeps a part.
export async function getSetupState(): Promise<SetupState | null> {
  if (await keeper()) return null;
  const [learners, teaching, running] = await Promise.all([
    students(),
    rolesGranting('courses.create'),
    presetRoles('owner', 'admin'),
  ]);
  const runs = new Set(running.map(String));
  const roleIds = { $in: teaching.filter((id) => !runs.has(String(id))) };
  const [counts, term, all, unplaced, teacher, policies, classes] = await Promise.all([
    readStructureCounts(await workspaceInScope()),
    Term.findOne({}, { startsOn: 1 }).sort({ startsOn: -1 }).lean(),
    Membership.countDocuments(learners),
    Membership.countDocuments({ ...learners, intakeId: null }),
    Membership.exists({ ...activeOn(new Date()), roleIds }),
    countPolicies(),
    Offering.countDocuments(),
  ]);
  const lastTerm = term ? istDayKey(term.startsOn) : null;
  return { ...counts, students: all, unplaced, teachers: teacher !== null, policies, classes, lastTerm };
}

// How many records hang from each of these: a department's programmes, a programme's batches, a term's classes.
async function countBy<T>(
  model: Model<T>,
  field: keyof T & string,
  ids: Types.ObjectId[],
  among: object = {},
): Promise<(id: unknown) => number> {
  const counts = await model.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { ...among, [field]: { $in: ids } } },
    { $group: { _id: `$${field}`, n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
  return (id) => countOf.get(String(id)) ?? 0;
}

export type DepartmentRow = {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'archived';
  // M14 (ROL-01).
  schoolId: string | null;
  schoolCode: string | null;
  programs: number;
};

export async function listDepartments(
  page: number,
  schoolId?: string,
): Promise<{ rows: DepartmentRow[]; total: number }> {
  const departments = await keeper();
  await db();
  const filter = { ...(departments && { _id: { $in: departments } }), ...(schoolId && { schoolId }) };
  const [docs, total] = await Promise.all([
    Department.find(filter, { code: 1, name: 1, status: 1, schoolId: 1 })
      .sort({ code: 1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Department.countDocuments(filter),
  ]);
  const [schools, programsOf] = await Promise.all([
    School.find({ _id: { $in: docs.flatMap((d) => (d.schoolId ? [d.schoolId] : [])) } }, { code: 1 }).lean(),
    countBy(
      Program,
      'departmentId',
      docs.map((d) => d._id),
    ),
  ]);
  const codeOf = new Map(schools.map((sc) => [String(sc._id), sc.code]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      code: d.code,
      name: d.name,
      status: d.status,
      schoolId: d.schoolId ? String(d.schoolId) : null,
      schoolCode: d.schoolId ? (codeOf.get(String(d.schoolId)) ?? null) : null,
      programs: programsOf(d._id),
    })),
    total,
  };
}

export type SchoolRow = { id: string; code: string; name: string; status: 'active' | 'archived'; departments: number };

// M14 (ROL-01): schools are few (a university has a handful), so the page lists them whole, up to 100.
export async function listSchools(): Promise<SchoolRow[]> {
  const viewer = await requireViewer('structure.manage');
  await db();
  const own = can(viewer, 'structure.manage', {}) ? {} : { _id: { $in: viewer.membership?.scope.schoolIds ?? [] } };
  const docs = await School.find(own, { code: 1, name: 1, status: 1 }).sort({ code: 1 }).limit(100).lean();
  const departmentsOf = await countBy(
    Department,
    'schoolId',
    docs.map((d) => d._id),
  );
  return docs.map((d) => ({
    id: String(d._id),
    code: d.code,
    name: d.name,
    status: d.status,
    departments: departmentsOf(d._id),
  }));
}

// "CSE · Computer Science and Engineering", or its two parts where the code alone has room.
export type DepartmentOption = { id: string; code: string; name: string; label: string };

// Departments are few (dozens); the cap keeps a select bounded all the same.
export async function listDepartmentsForSelect(): Promise<DepartmentOption[]> {
  const departments = await keeper();
  const all = await readDepartmentOptions(await workspaceInScope());
  return departments ? all.filter((d) => departments.includes(d.id)) : all;
}

// M18 T2: expired by the structure actions.
async function readDepartmentOptions(workspaceId: string): Promise<DepartmentOption[]> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const docs = await Department.find({ status: 'active' }, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean();
    return docs.map(({ _id, code, name }) => ({ id: String(_id), code, name, label: `${code} · ${name}` }));
  });
}

export type ProgramRow = {
  id: string;
  code: string;
  name: string;
  // null: the programme came from the course list and has no department yet (A-61).
  departmentCode: string | null;
  durationSemesters: number | null;
  status: 'active' | 'archived';
  intakes: number;
  courses: number;
};

export type ProgramFilter = { q?: string; departmentId?: string; status?: ProgramRow['status'] };

export async function listPrograms(
  page: number,
  filters: ProgramFilter,
): Promise<{ rows: ProgramRow[]; total: number }> {
  const departments = await keeper();
  await db();
  const q = filters.q?.trim();
  const filter = {
    ...(q ? { $text: { $search: q } } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...inDepartments(departments),
    // A department asked for that is outside the viewer's part leaves their own list as it is.
    ...(filters.departmentId && (!departments || departments.includes(filters.departmentId))
      ? { departmentId: filters.departmentId }
      : {}),
  };
  const [docs, total] = await Promise.all([
    Program.find(filter, { code: 1, name: 1, departmentId: 1, durationSemesters: 1, status: 1 })
      // A word search lists the closest matches first (text score); otherwise the usual order.
      .sort('$text' in filter ? { score: { $meta: 'textScore' }, code: 1 } : { code: 1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Program.countDocuments(filter),
  ]);
  const ids = docs.map((p) => p._id);
  const [named, intakesOf, coursesOf] = await Promise.all([
    Department.find({ _id: { $in: docs.flatMap((p) => p.departmentId ?? []) } }, { code: 1 }).lean(),
    countBy(Intake, 'programId', ids),
    countBy(CurriculumEntry, 'programId', ids),
  ]);
  const codes = new Map(named.map((d) => [String(d._id), d.code]));
  return {
    rows: docs.map((p) => ({
      id: String(p._id),
      code: p.code,
      name: p.name,
      departmentCode: p.departmentId ? (codes.get(String(p.departmentId)) ?? null) : null,
      durationSemesters: p.durationSemesters ?? null,
      status: p.status,
      intakes: intakesOf(p._id),
      courses: coursesOf(p._id),
    })),
    total,
  };
}

// What is planned of a programme, for the windows that add to it: the batches it has by the year they began, and the
// baskets students choose from.
export type ProgramPlan = {
  id: string;
  code: string;
  name: string;
  semesters: number | null;
  batches: { startYear: number; sections: string[] }[];
  // The semester to add courses to first.
  next: number;
  baskets: string[];
};

// The programmes in use, in the viewer's part.
export async function listProgramPlans(): Promise<ProgramPlan[]> {
  const departments = await keeper();
  const [all, { term }] = await Promise.all([readProgramPlans(await workspaceInScope()), termChoices(undefined, true)]);
  return all.flatMap(({ departmentId, taught, ...plan }) => {
    if (departments && !(departmentId && departments.includes(departmentId))) return [];
    // One that a batch is in during the term its classes are made for, else its first, that has no courses yet.
    const studied = term
      ? plan.batches.map(({ startYear }) => semesterAt(startYear, istDayKey(term.startsOn))).toSorted((a, b) => a - b)
      : [];
    const semesters = Array.from({ length: plan.semesters ?? 0 }, (_, i) => i + 1);
    const next = [...studied, ...semesters].find((n) => semesters.includes(n) && !taught.includes(n)) ?? 1;
    return [{ ...plan, next }];
  });
}

type ReadPlan = Omit<ProgramPlan, 'next'> & { departmentId: string | null; taught: number[] };
async function readProgramPlans(workspaceId: string): Promise<ReadPlan[]> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId), cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const programs = await Program.find(
      { status: 'active' },
      { code: 1, name: 1, departmentId: 1, durationSemesters: 1, 'baskets.name': 1, 'baskets.scope': 1 },
    )
      .sort({ code: 1 })
      .limit(500)
      .lean();
    const programId = { $in: programs.map((p) => p._id) };
    const [intakes, taught] = await Promise.all([
      Intake.find({ programId }, { programId: 1, startYear: 1, sections: 1 }).limit(5000).lean(),
      CurriculumEntry.aggregate<{ _id: { programId: Types.ObjectId; semester: number } }>([
        { $match: { programId, semester: { $ne: null } } },
        { $group: { _id: { programId: '$programId', semester: '$semester' } } },
      ]),
    ]);
    return programs.map((p) => ({
      id: String(p._id),
      code: p.code,
      name: p.name,
      departmentId: p.departmentId ? String(p.departmentId) : null,
      semesters: p.durationSemesters ?? null,
      batches: intakes
        .filter((intake) => intake.programId.equals(p._id))
        .map(({ startYear, sections }) => ({ startYear, sections })),
      taught: taught.filter(({ _id }) => _id.programId.equals(p._id)).map(({ _id }) => _id.semester),
      baskets: p.baskets.filter((b) => b.scope === 'choice').map((b) => b.name),
    }));
  });
}

export type BasketSummary = {
  id: string;
  name: string;
  title: string | null;
  scope: (typeof BASKET_SCOPES)[number] | null;
  minCredits: number | null;
  courses: number;
  credits: number;
};

export type ProgramDetail = {
  id: string;
  code: string;
  name: string;
  departmentId: string | null;
  department: string | null;
  durationSemesters: number | null;
  status: 'active' | 'archived';
  baskets: BasketSummary[];
  // Courses listed with no basket.
  unbasketed: { courses: number; credits: number };
  // M24: what each semester of it holds, the first one first, and the courses nobody has said the semester of.
  semesters: { semester: number; courses: number; credits: number }[];
  noSemester: number;
  intakes: number;
};

export async function getProgram(id: string): Promise<ProgramDetail> {
  const departments = await keeper();
  if (!isValidObjectId(id)) notFound();
  await db();
  const p = await Program.findOne({ _id: id, ...inDepartments(departments) }).lean();
  if (!p) notFound();
  // A programme lists at most 1,000 courses, so its totals come from two bounded reads.
  const [entries, intakes, department] = await Promise.all([
    CurriculumEntry.find({ programId: id }, { courseId: 1, semester: 1, basket: 1 }).limit(1000).lean(),
    Intake.countDocuments({ programId: id }),
    p.departmentId ? Department.findById(p.departmentId, { name: 1 }).lean() : null,
  ]);
  const courses = await Course.find({ _id: { $in: entries.map((e) => e.courseId) } }, { credits: 1 }).lean();
  const credits = new Map(courses.map((c) => [String(c._id), creditTotal(c.credits)]));
  const totals = (of: (entry: (typeof entries)[number]) => boolean) => {
    const listed = entries.filter(of);
    return {
      courses: listed.length,
      credits: listed.reduce((sum, e) => sum + (credits.get(String(e.courseId)) ?? 0), 0),
    };
  };
  return {
    id: String(p._id),
    code: p.code,
    name: p.name,
    departmentId: p.departmentId ? String(p.departmentId) : null,
    department: department?.name ?? null,
    durationSemesters: p.durationSemesters ?? null,
    status: p.status,
    baskets: p.baskets.map((b) => ({
      id: String(b._id),
      name: b.name,
      title: b.title ?? null,
      scope: b.scope ?? null,
      minCredits: b.minCredits ?? null,
      ...totals((e) => e.basket === b.name),
    })),
    unbasketed: totals((e) => !e.basket),
    semesters: Array.from({ length: p.durationSemesters ?? 0 }, (_, i) => ({
      semester: i + 1,
      ...totals((e) => e.semester === i + 1),
    })),
    noSemester: entries.filter((e) => !e.semester).length,
    intakes,
  };
}

type MappedCourse = { id: string; code: string | null; title: string };
export type ProgramOutcomes = {
  program: { id: string; code: string; name: string; department: string | null };
  canEdit: boolean;
  // How many courses the programme has.
  courses: number;
  // Each with the courses of the programme whose map links to it.
  outcomes: (Outcome & { removable: boolean; courses: MappedCourse[] })[];
  // What courses of the programme link to and it does not have, which counts for nothing in its attainment.
  missing: { code: string; courses: MappedCourse[] }[];
};

// UNI-03: a programme's outcomes, for whoever sets them, keeps the structure or reads the reports, in their part of the
// university.
export async function getProgramOutcomes(programId: string): Promise<ProgramOutcomes> {
  const { viewer, permission } = await requireOneOf(['outcomes.manage', 'structure.manage', 'reports.view']);
  await requireModule('outcomes');
  if (!isValidObjectId(programId)) notFound();
  await db();
  const program = await Program.findOne(
    { _id: programId, ...inDepartments(await scopeDepartments(viewer, permission)) },
    { code: 1, name: 1, departmentId: 1, outcomes: 1 },
  ).lean();
  if (!program) notFound();
  // A programme lists at most 1,000 courses.
  const [taught, department] = await Promise.all([
    CurriculumEntry.distinct('courseId', { programId }),
    program.departmentId ? Department.findById(program.departmentId, { name: 1 }).lean() : null,
  ]);
  const mapped = await Course.aggregate<{ _id: Types.ObjectId; code?: string | null; title: string; to: string[] }>([
    { $match: { _id: { $in: taught }, 'coMap.0': { $exists: true } } },
    { $sort: { code: 1 } },
    { $project: { code: 1, title: 1, to: { $setUnion: '$coMap.outcome' } } },
  ]);
  const linking = (outcome: string) =>
    mapped
      .filter((course) => course.to.includes(outcome))
      .map(({ _id, code, title }) => ({ id: String(_id), code: code ?? null, title }));
  const outcomes = program.outcomes ?? [];
  const missing = new Set(mapped.flatMap((course) => course.to));
  for (const { code } of outcomes) missing.delete(code);
  return {
    program: { id: String(program._id), code: program.code, name: program.name, department: department?.name ?? null },
    courses: taught.length,
    canEdit: viewer.permissions.has('outcomes.manage'),
    outcomes: outcomes.map((one) => ({
      ...one,
      removable: removable(outcomes, one.code),
      courses: linking(one.code),
    })),
    missing: [...missing].sort(byOutcomeCode).map((code) => ({ code, courses: linking(code) })),
  };
}

export type CurriculumRow = {
  courseId: string;
  code: string | null;
  title: string;
  credits: Credits;
  semester: number | null;
  basket: string | null;
};

// Semester by semester; null asks for the courses of no semester, or in no basket.
export async function listCurriculum(
  programId: string,
  page: number,
  asked: { semester?: number | null; basket?: string | null },
): Promise<{ rows: CurriculumRow[]; total: number }> {
  await requireProgram(programId);
  const { semester, basket } = asked;
  const filter = {
    programId,
    ...(semester !== undefined && { semester }),
    ...(basket !== undefined && { basket }),
  };
  const [entries, total] = await Promise.all([
    CurriculumEntry.find(filter, { courseId: 1, semester: 1, basket: 1 })
      .sort({ semester: 1, courseCode: 1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    CurriculumEntry.countDocuments(filter),
  ]);
  const courses = await Course.find(
    { _id: { $in: entries.map((e) => e.courseId) } },
    { code: 1, title: 1, credits: 1 },
  ).lean();
  const byId = new Map(courses.map((c) => [String(c._id), c]));
  return {
    rows: entries.flatMap((e) => {
      const course = byId.get(String(e.courseId));
      return course
        ? [
            {
              courseId: String(course._id),
              code: course.code ?? null,
              title: course.title,
              credits: course.credits,
              semester: e.semester ?? null,
              basket: e.basket ?? null,
            },
          ]
        : [];
    }),
    total,
  };
}

export type IntakeRow = {
  id: string;
  name: string;
  startYear: number;
  sections: string[];
  status: 'active' | 'graduated';
  // The one it is in today; null before it starts, once it is over, or where its programme has no length.
  semester: number | null;
  students: number;
};

export async function listIntakes(programId: string, page: number): Promise<{ rows: IntakeRow[]; total: number }> {
  await requireProgram(programId);
  const [docs, total, program] = await Promise.all([
    Intake.find({ programId }, { name: 1, startYear: 1, sections: 1, status: 1 })
      .sort({ startYear: -1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Intake.countDocuments({ programId }),
    Program.findById(programId, { durationSemesters: 1 }).lean(),
  ]);
  const studentsOf = await countBy(
    Membership,
    'intakeId',
    docs.map((b) => b._id),
    activeOn(new Date()),
  );
  const today = istDayKey(new Date());
  return {
    rows: docs.map((b) => {
      const semester = semesterAt(b.startYear, today);
      const studies = b.status === 'active' && semester >= 1 && semester <= (program?.durationSemesters ?? 0);
      return {
        id: String(b._id),
        name: b.name,
        startYear: b.startYear,
        sections: b.sections,
        status: b.status,
        semester: studies ? semester : null,
        students: studentsOf(b._id),
      };
    }),
    total,
  };
}

export type TermRow = {
  id: string;
  code: string;
  name: string;
  academicYear: string;
  startsOn: string;
  endsOn: string;
  status: TermStatus;
  classes: number;
};

export async function listTerms(page: number): Promise<{ rows: TermRow[]; total: number }> {
  await requireViewer('structure.manage');
  await db();
  const [docs, total] = await Promise.all([
    Term.find({}, { code: 1, name: 1, academicYear: 1, startsOn: 1, endsOn: 1 })
      .sort({ startsOn: -1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Term.countDocuments(),
  ]);
  const classesOf = await countBy(
    Offering,
    'termId',
    docs.map((t) => t._id),
  );
  const now = new Date();
  return {
    rows: docs.map((t) => ({
      id: String(t._id),
      code: t.code,
      name: t.name,
      academicYear: t.academicYear,
      startsOn: istDayKey(t.startsOn),
      endsOn: istDayKey(t.endsOn),
      status: termStatus(t, now),
      classes: classesOf(t._id),
    })),
    total,
  };
}
