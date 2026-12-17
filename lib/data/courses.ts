import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound, redirect } from 'next/navigation';
import { isValidObjectId } from 'mongoose';
import { can, canEditCourse, offeringAccess, offeringFacts } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { rolesGranting } from '@/lib/data/members';
import { db } from '@/lib/db';
import { aiConfigured } from '@/lib/integrations/ai';
import {
  courseMode,
  courseReadiness,
  nextCoCode,
  normalizeCode,
  type BloomLevel,
  type Credits,
  type ReadinessKey,
  type SessionKind,
} from '@/lib/domain/catalog';
import { activeOn } from '@/lib/domain/membership';
import { Course, type CourseDoc } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { OUTCOME_CODES } from '@/lib/schemas/structure';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';
import { cacheTags } from '@/lib/cache-tags';

type OutcomeCode = (typeof OUTCOME_CODES)[number];
type Status = 'draft' | 'active' | 'archived';
// The catalogue is for whoever creates, runs or oversees courses; a student sees a course through their offering's
// Overview.
async function catalogReader(): Promise<Viewer> {
  const viewer = await requireViewer('member');
  const reads = ['courses.create', 'courses.manage', 'courses.view'] as const;
  if (!reads.some((p) => viewer.permissions.has(p))) redirect('/home');
  return viewer;
}

async function readProgramOptions(workspaceId: string) {
  'use cache';
  cacheLife('minutes');
  cacheTag(cacheTags.catalog(workspaceId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const docs = await Program.find({ status: 'active' }, { code: 1, name: 1, baskets: 1 })
      .sort({ code: 1 })
      .limit(500)
      .lean();
    return docs.map((p) => ({
      id: String(p._id),
      label: `${p.code} · ${p.name}`,
      baskets: p.baskets.map((b) => b.name),
    }));
  });
}

export async function listProgramsForSelect(): Promise<{ id: string; label: string; baskets: string[] }[]> {
  await catalogReader();
  await requireModule('structure');
  return readProgramOptions(await workspaceInScope());
}

export type CatalogRow = {
  id: string;
  // M20: null for a course made by New course.
  code: string | null;
  title: string;
  credits: Credits;
  coordinator: string | null;
  status: Status;
};

export type CatalogFilter = {
  q?: string;
  programId?: string;
  basket?: string;
  status?: Status;
  mine?: boolean;
};

// For a search typed by a person: the text matched as it is (also the roster search, lib/data/classroom.ts).
export const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type CatalogStats = { total: number; active: number; unassigned: number };

// The tiles above the catalogue, each served by one of the course indexes.
export async function getCatalogStats(): Promise<CatalogStats> {
  await catalogReader();
  await requireModule('structure');
  await db();
  const [total, active, unassigned] = await Promise.all([
    Course.countDocuments(),
    Course.countDocuments({ status: 'active' }),
    Course.countDocuments({ coordinatorId: null }),
  ]);
  return { total, active, unassigned };
}

export async function listCatalog(
  page: number,
  filters: CatalogFilter,
): Promise<{ rows: CatalogRow[]; total: number }> {
  const viewer = await catalogReader();
  await requireModule('structure');
  await db();
  const q = filters.q?.trim() ?? '';
  // "PHY15" or "phy 1535" is the start of a code; anything else searches codes and titles by word.
  const search = !q
    ? {}
    : /^[a-z]{2,6}\s?-?\d{0,4}$/i.test(q)
      ? { code: { $regex: `^${escapeRegex(normalizeCode(q))}` } }
      : { $text: { $search: q } };
  const inProgramme =
    filters.programId && isValidObjectId(filters.programId)
      ? {
          _id: {
            $in: await CurriculumEntry.distinct('courseId', {
              programId: filters.programId,
              ...(filters.basket ? { basket: filters.basket } : {}),
            }),
          },
        }
      : {};
  const filter = {
    ...search,
    ...inProgramme,
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.mine ? { coordinatorId: viewer.staffId } : {}),
  };
  const [docs, total] = await Promise.all([
    Course.find(filter, { code: 1, title: 1, credits: 1, coordinatorId: 1, status: 1 })
      // A word search lists the closest matches first (text score); otherwise the usual order.
      .sort('$text' in filter ? { score: { $meta: 'textScore' }, code: 1 } : { code: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Course.countDocuments(filter),
  ]);
  const coordinators = await User.find(
    { _id: { $in: docs.flatMap((c) => c.coordinatorId ?? []) } },
    { name: 1 },
  ).lean();
  const names = new Map(coordinators.map((u) => [String(u._id), u.name]));
  return {
    rows: docs.map((c) => ({
      id: String(c._id),
      code: c.code ?? null,
      title: c.title,
      credits: c.credits,
      coordinator: c.coordinatorId ? (names.get(String(c.coordinatorId)) ?? null) : null,
      status: c.status,
    })),
    total,
  };
}

export type CourseDetail = {
  id: string;
  code: string | null;
  title: string;
  credits: Credits;
  mode: 'credit' | 'noncredit';
  status: Status;
  coordinator: { id: string; name: string } | null;
  objectives: string[];
  cos: { id: string; code: string; statement: string; bloomLevels: BloomLevel[] }[];
  // The code the next outcome added will get (M03b; never a deleted one's).
  nextCo: string;
  // `<coId>:<outcome code>` → level 1–3; only linked cells are present.
  cells: Record<string, number>;
  modules: { id: string; title: string; hours: string | null; topics: string; practicals: string[] }[];
  projects: string[];
  textbooks: string[];
  references: string[];
  sessionPlan: { topic: string; kind: SessionKind }[];
  syllabusFileKey: string | null;
};

async function detailOf(course: CourseDoc & { _id: unknown }): Promise<CourseDetail> {
  const coordinator = course.coordinatorId ? await User.findById(course.coordinatorId, { name: 1 }).lean() : null;
  return {
    id: String(course._id),
    code: course.code ?? null,
    title: course.title,
    credits: course.credits,
    mode: courseMode(course.credits),
    status: course.status,
    coordinator: coordinator ? { id: String(coordinator._id), name: coordinator.name } : null,
    objectives: course.objectives,
    cos: course.cos.map((co) => ({
      id: String(co._id),
      code: co.code,
      statement: co.statement,
      bloomLevels: co.bloomLevels,
    })),
    // Lean reads apply no defaults: a course saved before M03b has no coSeq.
    nextCo: nextCoCode(course.cos, course.coSeq ?? 0),
    cells: Object.fromEntries(course.coMap.map((m) => [`${m.coId}:${m.outcome}`, m.level])),
    modules: course.modules.map((m) => ({
      id: String(m._id),
      title: m.title,
      hours: m.hours ?? null,
      topics: m.topics,
      practicals: m.practicals,
    })),
    projects: course.projects,
    textbooks: course.textbooks,
    references: course.references,
    sessionPlan: course.sessionPlan.map((s) => ({ topic: s.topic, kind: s.kind })),
    syllabusFileKey: course.syllabusFileKey ?? null,
  };
}

const readiness = (course: CourseDoc) =>
  courseReadiness({
    credits: course.credits,
    hasCoordinator: Boolean(course.coordinatorId),
    objectives: course.objectives.length,
    cos: course.cos.map((co) => ({ id: String(co._id), bloomLevels: co.bloomLevels })),
    mappedCoIds: new Set(course.coMap.map((m) => String(m.coId))),
    modules: course.modules.length,
    hasSyllabusFile: Boolean(course.syllabusFileKey),
    textbooks: course.textbooks.length + course.references.length,
    sessions: course.sessionPlan.length,
  });

// A course as `CourseOutcomes` and `CourseSyllabus` show it: its content and whether the viewer may change it, and
// whether the AI can suggest its mapping (M09, CPP-07).
export type EditableCourse = CourseDetail & { canEdit: boolean; aiReady: boolean };

export type CatalogCourse = CourseDetail & {
  canEdit: boolean;
  aiReady: boolean;
  // Choosing the coordinator: whoever runs every course.
  canAssign: boolean;
  // The programme pages are open to `structure.manage`.
  linksProgrammes: boolean;
  // A course that has been offered keeps its code (A-62).
  offered: boolean;
  readiness: { key: ReadinessKey; done: boolean }[];
  programmes: { id: string; code: string; name: string; basket: string | null }[];
};

export async function getCatalogCourse(id: string): Promise<CatalogCourse> {
  const viewer = await catalogReader();
  await requireModule('structure');
  if (!isValidObjectId(id)) notFound();
  await db();
  const course = await Course.findById(id).lean();
  if (!course) notFound();
  const [detail, canEdit, offered, entries] = await Promise.all([
    detailOf(course),
    canEditCourse(viewer, id),
    Offering.exists({ courseId: id }),
    CurriculumEntry.find({ courseId: id }, { programId: 1, basket: 1 }).limit(50).lean(),
  ]);
  const programs = await Program.find({ _id: { $in: entries.map((e) => e.programId) } }, { code: 1, name: 1 }).lean();
  const byId = new Map(programs.map((p) => [String(p._id), p]));
  return {
    ...detail,
    canEdit,
    aiReady: aiConfigured(),
    canAssign: can(viewer, 'courses.manage', {}),
    linksProgrammes: viewer.permissions.has('structure.manage'),
    offered: Boolean(offered),
    readiness: readiness(course),
    programmes: entries
      .flatMap((e) => {
        const program = byId.get(String(e.programId));
        return program
          ? [{ id: String(program._id), code: program.code, name: program.name, basket: e.basket ?? null }]
          : [];
      })
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

export type OfferingCourse = CourseDetail & {
  // PO1–PO12 and PSO1–PSO3 with the offering programme's titles ('' where it has none).
  outcomes: { code: OutcomeCode; title: string }[];
  canEdit: boolean;
  aiReady: boolean;
  readiness: { key: ReadinessKey; done: boolean }[];
};

// The course behind an offering, for anyone who may open that offering's classroom.
export async function getOfferingCourse(offeringId: string): Promise<OfferingCourse> {
  const viewer = await requireViewer('member');
  await offeringAccess(viewer, offeringId);
  const offering = await offeringFacts(offeringId);
  if (!offering) notFound();
  const [course, program] = await Promise.all([
    Course.findById(offering.courseId).lean(),
    Program.findById(offering.programId, { outcomeTitles: 1 }).lean(),
  ]);
  if (!course) notFound();
  const titles = new Map(program?.outcomeTitles.map((o) => [o.code, o.title]));
  const [detail, canEdit] = await Promise.all([detailOf(course), canEditCourse(viewer, String(course._id))]);
  return {
    ...detail,
    outcomes: OUTCOME_CODES.map((code) => ({ code, title: titles.get(code) ?? '' })),
    canEdit,
    aiReady: aiConfigured(),
    readiness: readiness(course),
  };
}

export type FacultyMatch = { id: string; name: string; email: string | null };

// The coordinator picker: the workspace's teachers whose name or e-mail matches what was typed (20 at most).
export async function listFacultyMatches(q: string): Promise<FacultyMatch[]> {
  await requireViewer('courses.manage');
  await requireModule('structure');
  const text = q.trim();
  if (text.length < 2) return [];
  await db();
  const docs = await Membership.find(
    {
      ...activeOn(new Date()),
      roleIds: { $in: await rolesGranting('courses.create') },
      ...(text.includes('@') ? { email: text.toLowerCase() } : { $text: { $search: text } }),
    },
    { userId: 1, name: 1, email: 1 },
  )
    .sort({ name: 1 })
    .limit(20)
    .lean();
  return docs.map((m) => ({ id: String(m.userId), name: m.name, email: m.email ?? null }));
}
