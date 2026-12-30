import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { isValidObjectId } from 'mongoose';
import { can, scopeDepartments } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { presetRoles } from '@/lib/data/members';
import { db } from '@/lib/db';
import { creditTotal, type Credits } from '@/lib/domain/catalog';
import { activeOn } from '@/lib/domain/membership';
import { termStatus, type TermStatus } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Department } from '@/lib/models/department';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { School } from '@/lib/models/school';
import { Term } from '@/lib/models/term';
import { pageSize } from '@/lib/schemas/common';
import { OUTCOME_CODES, type BASKET_SCOPES } from '@/lib/schemas/structure';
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

export type StructureCounts = {
  departments: number;
  programs: number;
  terms: number;
  intakes: number;
  // Courses of programmes, and those nobody has said the semester of.
  courses: number;
  noSemester: number;
  // Programmes from the course list still to place (A-61).
  noDepartment: number;
};

// What there is of each thing, in the viewer's part.
export async function getStructureCounts(): Promise<StructureCounts> {
  return readStructureCounts(await workspaceInScope(), await keeper());
}

// M18 T2: expired by the structure and programme actions.
async function readStructureCounts(workspaceId: string, departments: string[] | null): Promise<StructureCounts> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId), cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    // A workspace has a few hundred programmes at most; what hangs from them is found by them.
    const programs = await Program.find(inDepartments(departments), { departmentId: 1 }).lean();
    const programId = { $in: programs.map((p) => p._id) };
    const [inPart, terms, intakes, courses, noSemester] = await Promise.all([
      Department.countDocuments(departments ? { _id: { $in: departments } } : {}),
      Term.countDocuments(),
      Intake.countDocuments({ programId }),
      CurriculumEntry.countDocuments({ programId }),
      CurriculumEntry.countDocuments({ programId, semester: null }),
    ]);
    const noDepartment = programs.filter((p) => !p.departmentId).length;
    return { departments: inPart, programs: programs.length, terms, intakes, courses, noSemester, noDepartment };
  });
}

// M24 (UNI-01): how far a university is set up: what there is of each thing its checklist asks for, its students, and
// those of them in no batch. For whoever keeps the whole workspace; null for someone who keeps a part.
export async function getSetupState(): Promise<(StructureCounts & { students: number; unplaced: number }) | null> {
  if (await keeper()) return null;
  const students = { ...activeOn(new Date()), candidate: false, roleIds: { $in: await presetRoles('student') } };
  const [counts, all, unplaced] = await Promise.all([
    readStructureCounts(await workspaceInScope(), null),
    Membership.countDocuments(students),
    Membership.countDocuments({ ...students, intakeId: null }),
  ]);
  return { ...counts, students: all, unplaced };
}

export type DepartmentRow = {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'archived';
  // M14 (ROL-01).
  schoolId: string | null;
  schoolCode: string | null;
};

export async function listDepartments(page: number): Promise<{ rows: DepartmentRow[]; total: number }> {
  const departments = await keeper();
  await db();
  const filter = departments ? { _id: { $in: departments } } : {};
  const [docs, total] = await Promise.all([
    Department.find(filter, { code: 1, name: 1, status: 1, schoolId: 1 })
      .sort({ code: 1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Department.countDocuments(filter),
  ]);
  const schools = await School.find(
    { _id: { $in: docs.flatMap((d) => (d.schoolId ? [d.schoolId] : [])) } },
    { code: 1 },
  ).lean();
  const codeOf = new Map(schools.map((sc) => [String(sc._id), sc.code]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      code: d.code,
      name: d.name,
      status: d.status,
      schoolId: d.schoolId ? String(d.schoolId) : null,
      schoolCode: d.schoolId ? (codeOf.get(String(d.schoolId)) ?? null) : null,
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
  const counts = await Department.aggregate<{ _id: unknown; n: number }>([
    { $match: { schoolId: { $in: docs.map((d) => d._id) } } },
    { $group: { _id: '$schoolId', n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
  return docs.map((d) => ({
    id: String(d._id),
    code: d.code,
    name: d.name,
    status: d.status,
    departments: countOf.get(String(d._id)) ?? 0,
  }));
}

// Departments are few (dozens); the cap keeps a select bounded all the same.
export async function listDepartmentsForSelect(): Promise<{ id: string; label: string }[]> {
  const departments = await keeper();
  const all = await readDepartmentOptions(await workspaceInScope());
  return departments ? all.filter((d) => departments.includes(d.id)) : all;
}

// M18 T2: expired by the structure actions.
async function readDepartmentOptions(workspaceId: string): Promise<{ id: string; label: string }[]> {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.structure(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const docs = await Department.find({ status: 'active' }, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean();
    return docs.map((d) => ({ id: String(d._id), label: `${d.code} · ${d.name}` }));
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
  const named = await Department.find({ _id: { $in: docs.flatMap((p) => p.departmentId ?? []) } }, { code: 1 }).lean();
  const codes = new Map(named.map((d) => [String(d._id), d.code]));
  return {
    rows: docs.map((p) => ({
      id: String(p._id),
      code: p.code,
      name: p.name,
      departmentCode: p.departmentId ? (codes.get(String(p.departmentId)) ?? null) : null,
      durationSemesters: p.durationSemesters ?? null,
      status: p.status,
    })),
    total,
  };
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
  durationSemesters: number | null;
  status: 'active' | 'archived';
  outcomes: { code: (typeof OUTCOME_CODES)[number]; title: string }[];
  baskets: BasketSummary[];
  // Courses listed with no basket.
  unbasketed: { courses: number; credits: number };
};

export async function getProgram(id: string): Promise<ProgramDetail> {
  const departments = await keeper();
  if (!isValidObjectId(id)) notFound();
  await db();
  const p = await Program.findOne({ _id: id, ...inDepartments(departments) }).lean();
  if (!p) notFound();
  // A programme lists at most 1,000 courses, so its totals come from two bounded reads.
  const entries = await CurriculumEntry.find({ programId: id }, { courseId: 1, basket: 1 }).limit(1000).lean();
  const courses = await Course.find({ _id: { $in: entries.map((e) => e.courseId) } }, { credits: 1 }).lean();
  const credits = new Map(courses.map((c) => [String(c._id), creditTotal(c.credits)]));
  const totals = (basket: string | null) => {
    const listed = entries.filter((e) => (e.basket ?? null) === basket);
    return {
      courses: listed.length,
      credits: listed.reduce((sum, e) => sum + (credits.get(String(e.courseId)) ?? 0), 0),
    };
  };
  const titles = new Map(p.outcomeTitles.map((o) => [o.code, o.title]));
  return {
    id: String(p._id),
    code: p.code,
    name: p.name,
    departmentId: p.departmentId ? String(p.departmentId) : null,
    durationSemesters: p.durationSemesters ?? null,
    status: p.status,
    outcomes: OUTCOME_CODES.map((code) => ({ code, title: titles.get(code) ?? '' })),
    baskets: p.baskets.map((b) => ({
      id: String(b._id),
      name: b.name,
      title: b.title ?? null,
      scope: b.scope ?? null,
      minCredits: b.minCredits ?? null,
      ...totals(b.name),
    })),
    unbasketed: totals(null),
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

export async function listCurriculum(
  programId: string,
  page: number,
  basket: string | undefined,
): Promise<{ rows: CurriculumRow[]; total: number }> {
  await requireProgram(programId);
  const filter = { programId, ...(basket !== undefined ? { basket: basket || null } : {}) };
  const [entries, total] = await Promise.all([
    CurriculumEntry.find(filter, { courseId: 1, semester: 1, basket: 1 })
      .sort({ basket: 1, courseCode: 1 })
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
};

export async function listIntakes(programId: string, page: number): Promise<{ rows: IntakeRow[]; total: number }> {
  await requireProgram(programId);
  const [docs, total] = await Promise.all([
    Intake.find({ programId }, { name: 1, startYear: 1, sections: 1, status: 1 })
      .sort({ startYear: -1 })
      .skip(skip(page))
      .limit(pageSize)
      .lean(),
    Intake.countDocuments({ programId }),
  ]);
  return {
    rows: docs.map((b) => ({
      id: String(b._id),
      name: b.name,
      startYear: b.startYear,
      sections: b.sections,
      status: b.status,
    })),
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
    })),
    total,
  };
}
