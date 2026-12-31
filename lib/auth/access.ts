import 'server-only';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import { viewerHas } from '@/lib/auth/modules';
import type { GivenTo } from '@/lib/data/members';
import { openOn } from '@/lib/domain/membership';
import { assessmentModule } from '@/lib/domain/modules';
import { db } from '@/lib/db';
import { inScope, type Scope } from '@/lib/domain/permissions';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Intake } from '@/lib/models/intake';
import { LiveSession } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import type { Viewer } from '@/lib/auth/session';
import type { ModuleKey } from '@/lib/schemas/modules';
import type { Permission } from '@/lib/schemas/permissions';

// What the viewer is to one course run. `teach`: listed as its teacher. `manage`: runs it through `courses.manage`
// (M19 §6.5), so may do what its teacher may. `assist` (M14, ROL-04): a teaching assistant listed on it. `oversee`:
// sees it through `courses.view` without changing it. `learn`: enrolled.
export type OfferingAccess = 'teach' | 'manage' | 'assist' | 'oversee' | 'learn';

// `batchId` is a run of a course (M23), what an institute calls a batch; never a university's intake (`intakeId`).
export type Place = { schoolId?: string | null; departmentId?: string | null; batchId?: string | null };

// M20 (SMP-01): a record of a module the workspace does not have is not found, as one the viewer has no right to.
function requireOn(viewer: Viewer, key: ModuleKey): void {
  if (!viewerHas(viewer, key)) notFound();
}

const isUnscoped = (scope: Scope) => scope.schoolIds.length + scope.departmentIds.length + scope.batchIds.length === 0;

// M19 (WSP-05, WSP-06): whether the viewer holds a permission, and, given a place, whether their scope reaches it.
// A place with nothing named is reached only by an unscoped membership (a catalogue course belongs to no department).
export function can(viewer: Viewer, permission: Permission, where?: Place): boolean {
  if (!viewer.permissions.has(permission)) return false;
  return where === undefined || !viewer.membership || inScope(viewer.membership.scope, where);
}

// M23 (INS-01): for what lies in no department and no batch: making a course or a batch, adding people to the
// workspace, its groups, which batch its course pages sell. A membership limited to a part of it is refused.
export function requireWhole(viewer: Viewer, doing: string): void {
  if (viewer.membership && !isUnscoped(viewer.membership.scope)) {
    throw new AppError('FORBIDDEN', `You look after a part of this workspace, so you cannot ${doing}.`);
  }
}

const schoolOf = cache(async (departmentId: string): Promise<string | null> => {
  await db();
  const department = await Department.findById(departmentId, { schoolId: 1 }).lean();
  return department?.schoolId ? String(department.schoolId) : null;
});

// Where a run lies: itself, as the batch a scope may name (M23), and its department, which a course made by New course
// has none of. A class about to be made has no id yet.
type RunPlace = { _id?: Types.ObjectId; departmentId?: Types.ObjectId | string | null };

// `can` for a course run: itself, its department, and that department's school (read only when the scope names schools).
export async function canAtRun(viewer: Viewer, permission: Permission, run: RunPlace): Promise<boolean> {
  if (!viewer.permissions.has(permission)) return false;
  const scope = viewer.membership?.scope;
  if (!scope || isUnscoped(scope)) return true;
  const departmentId = run.departmentId ? String(run.departmentId) : null;
  const schoolId = departmentId && scope.schoolIds.length > 0 ? await schoolOf(departmentId) : null;
  return inScope(scope, { departmentId, batchId: run._id ? String(run._id) : null, schoolId });
}

// Read once a page: a page asks for several permissions of the same batch.
const intakeFacts = cache(async (intakeId: string) => {
  if (!isValidObjectId(intakeId)) return null;
  await db();
  const intake = await Intake.findById(intakeId, { name: 1, sections: 1, programId: 1 }).lean();
  if (!intake) return null;
  const program = await Program.findById(intake.programId, { departmentId: 1 }).lean();
  return { intake, departmentId: program?.departmentId };
});

// M24: a university's batch, which lies in its programme's department; null for one that is not there, and for one the
// permission does not reach.
export async function intakeInScope(viewer: Viewer, permission: Permission, intakeId: string) {
  const facts = await intakeFacts(intakeId);
  return facts && (await canAtRun(viewer, permission, { departmentId: facts.departmentId })) ? facts.intake : null;
}

// The departments a scope reaches: its own and those of its schools (at most a few hundred, one bounded read).
async function departmentsOf(scope: Scope): Promise<Types.ObjectId[]> {
  const named = scope.departmentIds.map((id) => new Types.ObjectId(id));
  if (scope.schoolIds.length === 0) return named;
  await db();
  const ofSchools = await Department.find({ schoolId: { $in: scope.schoolIds } }, { _id: 1 })
    .limit(500)
    .lean();
  return [...named, ...ofSchools.map((d) => d._id)];
}

// The runs a scoped permission reaches, as a filter on them: every one for an unscoped membership, otherwise those of
// the scope's departments and those it names, and null without the permission or when the scope reaches nothing.
export type ScopeFilter = {
  departmentId?: Types.ObjectId;
  $or?: ({ departmentId: { $in: Types.ObjectId[] } } | { _id: { $in: Types.ObjectId[] } })[];
};

export const scopeFilter = cache(async (viewer: Viewer, permission: Permission): Promise<ScopeFilter | null> => {
  if (!viewer.permissions.has(permission)) return null;
  const scope = viewer.membership?.scope;
  if (!scope || isUnscoped(scope)) return {};
  const departments = await departmentsOf(scope);
  const runs = scope.batchIds.map((id) => new Types.ObjectId(id));
  const or = [
    ...(departments.length > 0 ? [{ departmentId: { $in: departments } }] : []),
    ...(runs.length > 0 ? [{ _id: { $in: runs } }] : []),
  ];
  return or.length > 0 ? { $or: or } : null;
});

// The runs the viewer teaches or assists in, and those that any of these permissions reaches, as a filter on runs; `{}`
// for every run of the workspace.
export async function runsOf(viewer: Viewer, permissions: readonly Permission[]) {
  const filters = await Promise.all(permissions.map((permission) => scopeFilter(viewer, permission)));
  if (filters.some((filter) => filter && !filter.$or)) return {};
  return {
    $or: [
      { facultyIds: viewer.staffId },
      { assistantIds: viewer.staffId },
      ...filters.flatMap((filter) => filter?.$or ?? []),
    ],
  };
}

// The departments a permission reaches: null for the whole workspace, otherwise the scope's (none without it).
export const scopeDepartments = cache(async (viewer: Viewer, permission: Permission): Promise<string[] | null> => {
  if (!viewer.permissions.has(permission)) return [];
  const scope = viewer.membership?.scope;
  if (!scope || isUnscoped(scope)) return null;
  return (await departmentsOf(scope)).map(String);
});

// For a list of runs: whether the viewer oversees or runs each one (`courses.view` or `courses.manage` in scope),
// without a read per run.
export async function overseer(viewer: Viewer): Promise<(run: RunPlace & { _id: Types.ObjectId }) => boolean> {
  const [views, manages] = await Promise.all([
    scopeDepartments(viewer, 'courses.view'),
    scopeDepartments(viewer, 'courses.manage'),
  ]);
  if (!viewer.permissions.has('courses.view') && !viewer.permissions.has('courses.manage')) return () => false;
  if (views === null || manages === null) return () => true;
  const departments = new Set([...views, ...manages]);
  const runs = new Set(viewer.membership?.scope.batchIds);
  return (run) => Boolean(run.departmentId && departments.has(String(run.departmentId))) || runs.has(String(run._id));
}

// M23 (INS-01, §6.2): the people a limited membership reaches: the active students, the teachers and the assistants of
// the runs it names, and the members of its departments. Null for one that reaches everybody.
export type PeopleReach = { runs: Types.ObjectId[]; staff: Types.ObjectId[]; departments: Types.ObjectId[] };

export const peopleReach = cache(async (viewer: Viewer): Promise<PeopleReach | null> => {
  const scope = viewer.membership?.scope;
  if (!scope || isUnscoped(scope)) return null;
  await db();
  const runs = scope.batchIds.map((id) => new Types.ObjectId(id));
  const [departments, theirs] = await Promise.all([
    departmentsOf(scope),
    runs.length > 0 ? Offering.find({ _id: { $in: runs } }, { facultyIds: 1, assistantIds: 1 }).lean() : [],
  ]);
  return { runs, departments, staff: theirs.flatMap((run) => [...run.facultyIds, ...(run.assistantIds ?? [])]) };
});

// Those of these accounts that the viewer's membership reaches. What it may do to them is the caller's to check.
export async function peopleInScope(
  viewer: Viewer,
  userIds: readonly (string | Types.ObjectId)[],
): Promise<Set<string>> {
  const asked = userIds.map(String);
  const reach = await peopleReach(viewer);
  if (!reach) return new Set(asked);
  const [students, members] = await Promise.all([
    reach.runs.length > 0
      ? Enrollment.distinct('studentId', {
          offeringId: { $in: reach.runs },
          studentId: { $in: asked },
          status: 'active',
        })
      : [],
    reach.departments.length > 0
      ? Membership.distinct('userId', { userId: { $in: asked }, departmentId: { $in: reach.departments } })
      : [],
  ]);
  const reached = new Set([...students, ...members, ...reach.staff].map(String));
  return new Set(asked.filter((id) => reached.has(id)));
}

// M14 (ROL-03), M19: what a report covers. An unscoped viewer picks any department or none (all); a scope of schools
// or several departments picks among its departments or none (the whole scope); a scope of one department has it.
// `filter` narrows offerings; null means the viewer's scope reaches no run, so the report is empty.
export type DepartmentScope = {
  scope: 'all' | 'school' | 'department';
  departments: { id: string; label: string }[];
  departmentId: Types.ObjectId | null;
  filter: ScopeFilter | null;
};

export async function departmentScope(viewer: Viewer, picked: string | undefined): Promise<DepartmentScope> {
  await db();
  const scope = viewer.membership?.scope;
  const unscoped = !scope || isUnscoped(scope);
  const reached = unscoped ? [] : await departmentsOf(scope);
  if (scope && !unscoped && scope.schoolIds.length === 0 && scope.batchIds.length === 0 && reached.length <= 1) {
    const own = reached.at(0) ?? null;
    return { scope: 'department', departments: [], departmentId: own, filter: own ? { departmentId: own } : null };
  }
  const departments = await Department.find(unscoped ? {} : { _id: { $in: reached } }, { code: 1, name: 1 })
    .sort({ code: 1 })
    .limit(200)
    .lean();
  const chosen = departments.find((d) => String(d._id) === picked)?._id ?? null;
  return {
    scope: unscoped ? 'all' : 'school',
    departments: departments.map((d) => ({ id: String(d._id), label: `${d.code} · ${d.name}` })),
    departmentId: chosen,
    filter: chosen ? { departmentId: chosen } : await scopeFilter(viewer, 'reports.view'),
  };
}

// M18: the offering as the access check and the classroom header need it, read once per request. Both use the same
// document, and a caller may ask for it beside the viewer. Null for an id that is not one, or that names nothing.
export const offeringFacts = cache(async (offeringId: string) => {
  if (!isValidObjectId(offeringId)) return null;
  await db();
  return Offering.findById(offeringId, {
    title: 1,
    status: 1,
    category: 1,
    termId: 1,
    intakeId: 1,
    courseId: 1,
    programId: 1,
    facultyIds: 1,
    assistantIds: 1,
    departmentId: 1,
    section: 1,
    credits: 1,
    coverKey: 1,
    'modules._id': 1,
  }).lean();
});

// M18: the runs a student is enrolled in, read once per request. Home asks for them from four lists at once.
const enrolments = cache(async (studentId: string) => {
  await db();
  return Enrollment.find({ studentId, status: 'active' }, { offeringId: 1, accessUntil: 1 }).lean();
});

export async function enrolledOfferingIds(studentId: string): Promise<Types.ObjectId[]> {
  return (await enrolments(studentId)).map((enrolment) => enrolment.offeringId);
}

// M23 (INS-05): those of them that are open to the student now, whose tests and series are therefore theirs (`openOn`).
export async function learnsIn(studentId: string): Promise<Types.ObjectId[]> {
  const now = new Date();
  return (await enrolments(studentId))
    .filter(({ accessUntil }) => !accessUntil || accessUntil > now)
    .map((enrolment) => enrolment.offeringId);
}

// A student's place in a course: when they finished it, until when what they paid for is open, the order that gave it
// and its certificate. Read once a request, for the access check, their progress and their own page of the course.
export const activeEnrolment = cache(async (studentId: string, offeringId: string) => {
  await db();
  return Enrollment.findOne(
    { offeringId, studentId, status: 'active' },
    { completedAt: 1, accessUntil: 1, orderId: 1, certificate: 1 },
  ).lean();
});

// M21 (STO-16): the moment a student's paid access to a course ended, or null: it still runs, or it never ends. They
// stay in the course and keep what they did there (results, the certificate, questions asked); its lessons, and its
// quizzes and assignments not yet begun, are closed to them. Asked wherever a lesson is opened or an attempt started.
export async function accessEnded(studentId: string, offeringId: string): Promise<Date | null> {
  const until = (await activeEnrolment(studentId, offeringId))?.accessUntil;
  return until && until.getTime() <= Date.now() ? until : null;
}

// Null for whoever has no part in it, for a caller that answers them itself.
export const offeringRole = cache(async (viewer: Viewer, offeringId: string): Promise<OfferingAccess | null> => {
  const offering = viewerHas(viewer, 'courses') ? await offeringFacts(offeringId) : null;
  if (!offering) return null;
  if (offering.facultyIds.some((id) => id.equals(viewer.staffId))) return 'teach';
  // M18: the scope checks and the viewer's enrolment are asked for together.
  // Students see only active or completed offerings, though they are enrolled while it is still a draft.
  const [manages, views, enrolled] = await Promise.all([
    canAtRun(viewer, 'courses.manage', offering),
    canAtRun(viewer, 'courses.view', offering),
    offering.status === 'draft' ? null : activeEnrolment(viewer.id, offeringId),
  ]);
  if (manages) return 'manage';
  // Offerings created before M14 have no assistantIds (a lean read applies no default).
  if ((offering.assistantIds ?? []).some((id) => id.equals(viewer.staffId))) return 'assist';
  if (views) return 'oversee';
  return enrolled ? 'learn' : null;
});

export const offeringAccess = async (viewer: Viewer, offeringId: string): Promise<OfferingAccess> =>
  (await offeringRole(viewer, offeringId)) ?? notFound();

// The class's set-up and its marks (the course plan, enrolments, typed marks, publishing results, the cover): whoever
// teaches it or runs it. M14: a teaching assistant is refused here.
export const leads = (access: ContentAccess): boolean => access === 'teach' || access === 'manage';

export async function requireTeach(viewer: Viewer, offeringId: string): Promise<void> {
  if (!leads(await offeringAccess(viewer, offeringId))) notFound();
}

// M23 (INS-01, §6.2): a batch's name, dates and students, and its join link: whoever leads it, and someone who holds
// `batches.manage` over it, who reads nothing else of it: no lesson, no mark.
export async function keeps(viewer: Viewer, offeringId: string): Promise<boolean> {
  const offering = viewerHas(viewer, 'courses') ? await offeringFacts(offeringId) : null;
  if (!offering) return false;
  if (await canAtRun(viewer, 'batches.manage', offering)) return true;
  const access = await offeringRole(viewer, offeringId);
  return access !== null && leads(access);
}

export async function requireKeeper(viewer: Viewer, offeringId: string): Promise<void> {
  if (!(await keeps(viewer, offeringId))) notFound();
}

// M14 (ROL-04): the class's day-to-day work — lessons, live classes and attendance, assessments and grading, projects,
// the question bank — is open to its teaching assistants too.
export const instructs = (access: ContentAccess): boolean => leads(access) || access === 'assist';

export async function requireInstructor(viewer: Viewer, offeringId: string): Promise<void> {
  if (!instructs(await offeringAccess(viewer, offeringId))) notFound();
}

// M20 (§6.6): building a course, its lessons, files and question bank. Beside whoever instructs it, someone holding
// `courses.build` over it with no closer tie builds it (`build`) and reads nothing of its people: every other read
// answers them as `offeringAccess` does, not found. Ask this only where building happens.
export type ContentAccess = OfferingAccess | 'build';

// Null for whoever has no part in the course, for a caller with something else to offer them (a free preview).
export const contentRole = cache(async (viewer: Viewer, offeringId: string): Promise<ContentAccess | null> => {
  if (viewerHas(viewer, 'courses') && viewer.permissions.has('courses.build')) {
    const offering = await offeringFacts(offeringId);
    if (!offering) return null;
    const tied = [...offering.facultyIds, ...(offering.assistantIds ?? [])].some((id) => id.equals(viewer.staffId));
    if (
      !tied &&
      !(await canAtRun(viewer, 'courses.manage', offering)) &&
      (await canAtRun(viewer, 'courses.build', offering))
    ) {
      return 'build';
    }
  }
  return offeringRole(viewer, offeringId);
});

export const contentAccess = async (viewer: Viewer, offeringId: string): Promise<ContentAccess> =>
  (await contentRole(viewer, offeringId)) ?? notFound();

export const builds = (access: ContentAccess): boolean => access === 'build' || instructs(access);

export async function requireBuilder(viewer: Viewer, offeringId: string): Promise<void> {
  if (!builds(await contentAccess(viewer, offeringId))) notFound();
}

// M03c T4: who may do what in a live session's room, worked out from the session. A class follows its course: whoever
// teaches or runs it hosts, its students take part, whoever oversees it watches from the class page. A meeting
// follows its people: its hosts host and its members take part; nobody else reaches it, the workspace's admins included.
export type RoomRole = 'host' | 'participant' | 'watch';
export type RoomAccess = { role: RoomRole; kind: 'class' | 'review' | 'meeting'; offeringId: string | null };

export const roomAccess = cache(async (viewer: Viewer, sessionId: string): Promise<RoomAccess> => {
  requireOn(viewer, 'live');
  if (!isValidObjectId(sessionId)) notFound();
  await db();
  const session = await LiveSession.findById(sessionId, { kind: 1, offeringId: 1, meeting: 1 }).lean();
  if (!session) notFound();
  if (session.kind === 'meeting') {
    // Hosts are staff (T7b: `staffId`); members may be students.
    const holds = (ids: Types.ObjectId[] | undefined, who: string) => ids?.some((id) => id.equals(who)) === true;
    if (holds(session.meeting?.hostIds, viewer.staffId)) return { role: 'host', kind: 'meeting', offeringId: null };
    if (holds(session.meeting?.memberIds, viewer.id)) return { role: 'participant', kind: 'meeting', offeringId: null };
    notFound();
  }
  const offeringId = String(session.offeringId);
  const access = await offeringAccess(viewer, offeringId);
  const role = instructs(access) ? 'host' : access === 'learn' ? 'participant' : 'watch';
  return { role, kind: session.kind, offeringId };
});

export async function requireRoomHost(viewer: Viewer, sessionId: string): Promise<RoomAccess> {
  const access = await roomAccess(viewer, sessionId);
  if (access.role !== 'host') notFound();
  return access;
}

// CRS-07, M19 §6.4: a catalogue course's content is kept by whoever coordinates it or teaches one of its runs, and by
// those who run every course (`courses.manage` for the whole workspace: a catalogue course belongs to no department).
export async function canEditCourse(viewer: Viewer, courseId: string): Promise<boolean> {
  if (can(viewer, 'courses.manage', {})) return true;
  // A student's session at an address coordinates and teaches nothing (`staffId` is nobody's).
  if (viewer.learner || !isValidObjectId(courseId)) return false;
  await db();
  const [coordinates, teaches] = await Promise.all([
    Course.exists({ _id: courseId, coordinatorId: viewer.staffId }),
    Offering.exists({ courseId, facultyIds: viewer.staffId }),
  ]);
  return Boolean(coordinates ?? teaches);
}

export async function requireCourseEditor(viewer: Viewer, courseId: string): Promise<void> {
  if (!(await canEditCourse(viewer, courseId))) {
    throw new AppError('FORBIDDEN', 'Only the course’s coordinator and teachers can change this course.');
  }
}

export type AssessmentAccess = 'manage' | 'help' | 'oversee' | 'take';

const isStudent = ({ membership }: Viewer) =>
  Boolean(membership && !membership.candidate && membership.presets.includes('student'));

// M20b (TST-02), M23 (INS-05): whether what a test or a series is given to (`GivenTo`) reaches the viewer without a
// grant. Never from anything the request says.
async function reachedBy(viewer: Viewer, givenTo: GivenTo): Promise<boolean> {
  const member = viewer.membership;
  if (!member || !givenTo) return false;
  if (givenTo.everyone && isStudent(viewer)) return true;
  if ((givenTo.groupIds ?? []).some((id) => member.groupIds.includes(String(id)))) return true;
  const batchIds = givenTo.batchIds ?? [];
  if (batchIds.length === 0) return false;
  const runs = await learnsIn(viewer.id);
  return batchIds.some((id) => runs.some((run) => run.equals(id)));
}

// The same for a list: the clauses of an "or" that find what reaches the viewer.
export async function givenToViewer(viewer: Viewer) {
  const groups = (viewer.membership?.groupIds ?? []).map((id) => new Types.ObjectId(id));
  const runs = viewer.membership ? await learnsIn(viewer.id) : [];
  return [
    ...(isStudent(viewer) ? [{ 'givenTo.everyone': true }] : []),
    ...(groups.length > 0 ? [{ 'givenTo.groupIds': { $in: groups } }] : []),
    ...(runs.length > 0 ? [{ 'givenTo.batchIds': { $in: runs } }] : []),
  ];
}

// A test is given to someone by what it says itself, by a grant in their name (a link they came through, or a member
// of staff who chose them), or through a published series that holds it and is given to them.
// M21 (STO-16): a grant, or a place in a batch, that was bought for a time gives nothing once that time is over; `ended`
// is when the last of them ran out, for someone no other way reaches.
async function isGiven(
  viewer: Viewer,
  test: { _id: Types.ObjectId; givenTo?: GivenTo },
): Promise<{ given: boolean; ended: Date | null }> {
  if (await reachedBy(viewer, test.givenTo)) return { given: true, ended: null };
  const now = new Date();
  const [own, series] = await Promise.all([
    TestGrant.findOne({ assessmentId: test._id, userId: viewer.id }, { accessUntil: 1 }).lean(),
    TestSeries.find({ testIds: test._id, status: 'published' }, { givenTo: 1 }).limit(100).lean(),
  ]);
  const reached = await Promise.all(series.map((s) => reachedBy(viewer, s.givenTo)));
  if (reached.includes(true)) return { given: true, ended: null };
  const through =
    series.length === 0
      ? []
      : await TestGrant.find({ seriesId: { $in: series.map((s) => s._id) }, userId: viewer.id }, { accessUntil: 1 })
          .limit(100)
          .lean();
  const grants = [...(own ? [own] : []), ...through];
  if (grants.some((grant) => !grant.accessUntil || grant.accessUntil > now)) return { given: true, ended: null };
  const batchIds = [test.givenTo, ...series.map((s) => s.givenTo)].flatMap((to) => to?.batchIds ?? []);
  const places =
    batchIds.length > 0
      ? (await enrolments(viewer.id)).filter(({ offeringId }) => batchIds.some((id) => id.equals(offeringId)))
      : [];
  const ends = [...grants, ...places].flatMap(({ accessUntil }) => (accessUntil ? [accessUntil.getTime()] : []));
  return { given: false, ended: ends.length > 0 ? new Date(Math.max(...ends)) : null };
}

// M04b (TP-02), M20b (TST-02, TST-03): who may do what with an assessment. A course's assessment follows its offering:
// whoever teaches, runs or assists in it manages, whoever oversees it oversees, an enrolled student takes it. A
// standalone test is managed by its owners (M19 §6.4) and by whoever holds `tests.manage`; its helpers watch and mark
// it (`help`); those it is given to take it. `given` is false for someone who has an attempt at it but is no longer
// among those: they see what they did, and start nothing. `chanceOnly` (TST-06) is true for someone it is not given
// to whom a second chance names, or one of whose groups it names: the test is theirs in that chance's time only.
// Takers never see a draft. Staff are found by `staffId`, so on a workspace's address only `take` is ever answered.
export const assessmentAccess = cache(
  async (
    viewer: Viewer,
    assessmentId: string,
  ): Promise<{
    access: AssessmentAccess;
    offeringId: string | null;
    given: boolean;
    chanceOnly: boolean;
    // M21 (STO-16): when the access they paid for ran out, for a taker it no longer reaches for that reason.
    ended: Date | null;
  }> => {
    if (!isValidObjectId(assessmentId)) notFound();
    await db();
    const assessment = await Assessment.findById(assessmentId, {
      offeringId: 1,
      ownerIds: 1,
      helperIds: 1,
      givenTo: 1,
      'chances.userIds': 1,
      'chances.groupIds': 1,
      status: 1,
    }).lean();
    if (!assessment) notFound();
    const offeringId = assessment.offeringId ? String(assessment.offeringId) : null;
    // M20: a course's quiz or assignment is of `assessments`, a test on its own of `tests`.
    requireOn(viewer, assessmentModule(Boolean(offeringId)));
    let access: AssessmentAccess;
    let given = true;
    let chanceOnly = false;
    let ended: Date | null = null;
    if (offeringId) {
      const via = await offeringAccess(viewer, offeringId);
      access = instructs(via) ? 'manage' : via === 'oversee' ? 'oversee' : 'take';
      if (via === 'learn') {
        ended = await accessEnded(viewer.id, offeringId);
        given = ended === null;
      }
    } else if (assessment.ownerIds.some((id) => id.equals(viewer.staffId)) || can(viewer, 'tests.manage')) {
      access = 'manage';
    } else if ((assessment.helperIds ?? []).some((id) => id.equals(viewer.staffId))) {
      access = 'help';
    } else {
      ({ given, ended } = await isGiven(viewer, assessment));
      if (!given) {
        const groups = viewer.membership?.groupIds ?? [];
        chanceOnly = (assessment.chances ?? []).some(
          (c) =>
            c.userIds.some((id) => String(id) === viewer.id) || c.groupIds.some((id) => groups.includes(String(id))),
        );
        given = chanceOnly;
        if (given) ended = null;
      }
      if (!given && !(await Submission.exists({ assessmentId, studentId: viewer.id }))) notFound();
      access = 'take';
    }
    if (access === 'take' && assessment.status === 'draft') notFound();
    return { access, offeringId, given, chanceOnly, ended };
  },
);

export async function requireManage(viewer: Viewer, assessmentId: string) {
  const found = await assessmentAccess(viewer, assessmentId);
  if (found.access !== 'manage') notFound();
  return found;
}

// M20b (TST-03): marking, and adding minutes while a test runs, are also a helper's.
export async function requireMark(viewer: Viewer, assessmentId: string) {
  const found = await assessmentAccess(viewer, assessmentId);
  if (found.access !== 'manage' && found.access !== 'help') notFound();
  return found;
}

// M20b (TST-07): a test series. Whoever made it, while they may make tests, and whoever holds `tests.manage` manage
// it. A published one is taken by those it is given to: every student, a group or a batch of theirs, or a grant in
// their name. Anyone else finds nothing.
export const seriesAccess = cache(async (viewer: Viewer, seriesId: string): Promise<'manage' | 'take'> => {
  if (!isValidObjectId(seriesId)) notFound();
  requireOn(viewer, 'tests');
  await db();
  const series = await TestSeries.findById(seriesId, { createdBy: 1, givenTo: 1, status: 1 }).lean();
  if (!series) notFound();
  if (can(viewer, 'tests.manage') || (can(viewer, 'tests.create') && String(series.createdBy) === viewer.staffId)) {
    return 'manage';
  }
  if (series.status !== 'published') notFound();
  if (await reachedBy(viewer, series.givenTo)) return 'take';
  // M21 (STO-16): a series bought for a time is no longer theirs once that time is over.
  if (!(await TestGrant.exists({ seriesId: series._id, userId: viewer.id, ...openOn(new Date()) }))) notFound();
  return 'take';
});

export async function requireSeries(viewer: Viewer, seriesId: string): Promise<void> {
  if ((await seriesAccess(viewer, seriesId)) !== 'manage') notFound();
}

// M04b (TP-05): a question bank. Through an offering it is the course's bank, shared by every offering of the course:
// whoever teaches, runs or assists in the offering changes it, whoever oversees it reads it. Without one it is the
// viewer's own bank, for their standalone tests (`tests.create`), or, with `shared`, the workspace's (M20b, TST-03):
// whoever makes tests reads and uses it, and `bank.manage` changes it. It holds the answers of tests to come, and a
// learner holds neither permission.
export type BankAccess = {
  filter: { courseId: Types.ObjectId } | { ownerId: Types.ObjectId } | { shared: true };
  courseId: string | null;
  canEdit: boolean;
};

export async function bankAccess(viewer: Viewer, offeringId: string | undefined, shared = false): Promise<BankAccess> {
  if (!offeringId && shared) {
    if (!can(viewer, 'tests.create') && !can(viewer, 'bank.manage')) notFound();
    return { filter: { shared: true }, courseId: null, canEdit: can(viewer, 'bank.manage') };
  }
  if (!offeringId) {
    if (!can(viewer, 'tests.create')) notFound();
    return { filter: { ownerId: new Types.ObjectId(viewer.staffId) }, courseId: null, canEdit: true };
  }
  requireOn(viewer, 'assessments');
  const access = await contentAccess(viewer, offeringId);
  if (access === 'learn') notFound();
  const offering = await offeringFacts(offeringId);
  if (!offering) notFound();
  return {
    filter: { courseId: offering.courseId },
    courseId: String(offering.courseId),
    canEdit: builds(access),
  };
}

export async function requireBankEditor(
  viewer: Viewer,
  offeringId: string | undefined,
  shared = false,
): Promise<BankAccess> {
  const bank = await bankAccess(viewer, offeringId, shared);
  if (!bank.canEdit) {
    throw new AppError(
      'FORBIDDEN',
      offeringId
        ? 'Only the course’s teachers change its question bank.'
        : 'Only people who look after the shared question bank change it.',
    );
  }
  return bank;
}
