import 'server-only';
import { isValidObjectId, Types } from 'mongoose';
import { enrolledOfferingIds, peopleInScope, peopleReach, scopeFilter, type PeopleReach } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { handStanding } from '@/lib/data/hand-limit';
import { standingPurchase } from '@/lib/data/orders';
import { db } from '@/lib/db';
import { accessOf, lastDayOf } from '@/lib/domain/membership';
import { covers, grantsOf, roleLine, type Holding, type Scope } from '@/lib/domain/permissions';
import { contactOf } from '@/lib/domain/student-id';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { pageSize } from '@/lib/schemas/common';
import type { ModuleKey } from '@/lib/schemas/modules';
import { PRESET_KEYS, type PresetKey } from '@/lib/schemas/permissions';
import type { Joining } from '@/lib/schemas/workspace';
import { workspaceInScope } from '@/lib/tenancy';

// M19 T8 (J2, J5, §7.3): People. Apart from lib/data/members.ts, which the worker reads and which therefore never
// imports the session. An account's status shows beside the membership's: invited, until they sign in.
export type MemberStatus = 'invited' | 'active' | 'suspended' | 'ended' | 'moved';

// What the workspace says first (moved to another e-mail, suspended, or past their last day), then whether they have ever signed in.
function statusOf(member: { status: string; endsAt?: Date | null; moved?: unknown }, invited: boolean): MemberStatus {
  if (member.moved) return 'moved';
  const access = accessOf(member, new Date());
  return access === 'active' && invited ? 'invited' : access;
}

export type MemberRow = {
  id: string;
  name: string;
  // The e-mail, or a student's ID (`contactOf`).
  contact: string;
  roleNames: string[];
  status: MemberStatus;
  // M26 (LCH-09): e-mails to them come back.
  bounces: boolean;
};

export type RoleOption = { id: string; name: string; description: string; preset: PresetKey | null };

const rank = (preset: PresetKey | null | undefined) => (preset ? PRESET_KEYS.indexOf(preset) : PRESET_KEYS.length);

// The workspace's roles, presets first in their order (at most 31), each said as the workspace's modules have it.
export async function roleOptions(modules: readonly ModuleKey[]): Promise<RoleOption[]> {
  await db();
  const roles = await Role.find({}, { name: 1, description: 1, preset: 1 }).limit(40).lean();
  return roles
    .sort((a, b) => rank(a.preset) - rank(b.preset) || a.name.localeCompare(b.name))
    .map((r) => ({ id: String(r._id), name: r.name, description: roleLine(r, modules), preset: r.preset ?? null }));
}

const LISTED = {
  userId: 1,
  name: 1,
  email: 1,
  loginId: 1,
  roleIds: 1,
  status: 1,
  endsAt: 1,
  bouncedAt: 1,
  'moved.at': 1,
} as const;

// M23 (INS-01, §6.2): a page of the people a limited membership reaches, the newest account first, and how many they
// are. They are found from the enrolments and the teachers of its batches, not by going through the whole workspace.
async function pageOf({ runs, staff, departments }: PeopleReach, roleId: string | undefined, page: number) {
  const here = { workspaceId: new Types.ObjectId(await workspaceInScope()), candidate: false };
  const [found] = await Enrollment.aggregate<{ rows: { _id: Types.ObjectId }[]; total: { n: number }[] }>([
    { $match: { offeringId: { $in: runs }, status: 'active' } },
    { $group: { _id: '$studentId' } },
    {
      $unionWith: {
        coll: Membership.collection.name,
        pipeline: [
          { $match: { ...here, $or: [{ userId: { $in: staff } }, { departmentId: { $in: departments } }] } },
          { $project: { _id: '$userId' } },
        ],
      },
    },
    { $group: { _id: '$_id' } },
    ...(roleId
      ? [
          {
            $lookup: {
              from: Membership.collection.name,
              localField: '_id',
              foreignField: 'userId',
              pipeline: [{ $match: { ...here, roleIds: new Types.ObjectId(roleId) } }, { $project: { _id: 1 } }],
              as: 'holds',
            },
          },
          { $match: { 'holds.0': { $exists: true } } },
        ]
      : []),
    {
      $facet: {
        rows: [{ $sort: { _id: -1 } }, { $skip: (page - 1) * pageSize }, { $limit: pageSize }],
        total: [{ $count: 'n' }],
      },
    },
  ]);
  return { userIds: found.rows.map((row) => row._id), total: found.total.at(0)?.n ?? 0 };
}

// How many of the closest matches a search looks through for those a limited membership reaches.
const LOOKED_THROUGH = 2_000;

// `$gt`, as the index of these has it.
const BOUNCED = { bouncedAt: { $gt: new Date(0) } };

// M26 (LCH-09): how many people's e-mails come back, for whoever sees the whole workspace; for anyone else, none.
export async function countBounced(): Promise<number> {
  if (await peopleReach(await requireViewer('members.view'))) return 0;
  return Membership.countDocuments({ candidate: false, ...BOUNCED });
}

// A page of People, newest first. A word searches names, e-mails, roll numbers and IDs (the text index), closest first;
// an e-mail is looked up exactly. Someone let in only by a test's link is not listed. M23: someone limited to a part of
// the workspace sees the people of that part.
export async function listMembers(filter: {
  q?: string;
  roleId?: string;
  // Only those whose e-mails come back, for whoever sees the whole workspace.
  bounced?: boolean;
  page: number;
}): Promise<{ rows: MemberRow[]; total: number }> {
  const viewer = await requireViewer('members.view');
  await db();
  const q = filter.q?.trim();
  const roleId = filter.roleId && isValidObjectId(filter.roleId) ? filter.roleId : undefined;
  const query = {
    candidate: false,
    ...(q ? (q.includes('@') ? { email: q.toLowerCase() } : { $text: { $search: q } }) : {}),
    ...(roleId && { roleIds: new Types.ObjectId(roleId) }),
    ...(filter.bounced && BOUNCED),
  };
  const matches = Membership.find(query, LISTED).sort(
    '$text' in query ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 },
  );
  const skip = (filter.page - 1) * pageSize;
  const page = async () => {
    const reach = await peopleReach(viewer);
    if (!reach) {
      const [docs, total] = await Promise.all([
        matches.skip(skip).limit(pageSize).lean(),
        Membership.countDocuments(query),
      ]);
      return { docs, total };
    }
    if (q) {
      const found = await matches.limit(LOOKED_THROUGH).lean();
      const theirs = await peopleInScope(
        viewer,
        found.map((m) => m.userId),
      );
      const docs = found.filter((m) => theirs.has(String(m.userId)));
      return { docs: docs.slice(skip, skip + pageSize), total: docs.length };
    }
    const { userIds, total } = await pageOf(reach, roleId, filter.page);
    const found = await Membership.find({ userId: { $in: userIds }, candidate: false }, LISTED).lean();
    return { docs: userIds.flatMap((id) => found.find((m) => m.userId.equals(id)) ?? []), total };
  };
  const [{ docs, total }, roles] = await Promise.all([page(), Role.find({}, { name: 1 }).limit(40).lean()]);
  const invited = new Set(
    (await User.find({ _id: { $in: docs.map((m) => m.userId) }, status: 'invited' }, { _id: 1 }).lean()).map((u) =>
      String(u._id),
    ),
  );
  const nameOf = new Map(roles.map((r) => [String(r._id), r.name]));
  return {
    rows: docs.map((m) => ({
      id: String(m.userId),
      name: m.name,
      contact: contactOf(m),
      roleNames: m.roleIds.flatMap((id) => nameOf.get(String(id)) ?? []),
      status: statusOf(m, invited.has(String(m.userId))),
      bounces: Boolean(m.bouncedAt),
    })),
    total,
  };
}

const ids = (scope: { schoolIds: Types.ObjectId[]; departmentIds: Types.ObjectId[]; batchIds: Types.ObjectId[] }) => ({
  schoolIds: scope.schoolIds.map(String),
  departmentIds: scope.departmentIds.map(String),
  batchIds: scope.batchIds.map(String),
});

// What a person holds here, as `covers` weighs it: every permission their roles give before the filter by module, their
// scope, and whether one role is the Owner's. Null for someone who is not a member. For actions, after their own check.
export async function holdingOf(userId: string): Promise<(Holding & { roleIds: Types.ObjectId[] }) | null> {
  const member = await Membership.findOne({ userId }, { roleIds: 1, scope: 1 }).lean();
  if (!member) return null;
  const roles = await Role.find({ _id: { $in: member.roleIds } }, { preset: 1, permissions: 1 }).lean();
  return {
    roleIds: member.roleIds,
    permissions: grantsOf(roles),
    scope: ids(member.scope),
    owner: roles.some((r) => r.preset === 'owner'),
  };
}

// The viewer's own: for the superadmin inside the workspace, who is no member of it, everything but being its owner.
export async function holdingOfViewer(viewer: Viewer): Promise<Holding | null> {
  if (!viewer.entry) return holdingOf(viewer.id);
  return {
    permissions: grantsOf([{ preset: 'owner', permissions: [] }]),
    scope: { schoolIds: [], departmentIds: [], batchIds: [] },
  };
}

// The school of each department named in these scopes, which `covers` needs to compare a school with a department.
export async function schoolsOfDepartments(...scopes: Scope[]): Promise<(departmentId: string) => string | undefined> {
  const named = scopes.flatMap((s) => s.departmentIds);
  const departments = named.length ? await Department.find({ _id: { $in: named } }, { schoolId: 1 }).lean() : [];
  const schoolOf = new Map(departments.map((d) => [String(d._id), d.schoolId ? String(d.schoolId) : undefined]));
  return (id) => schoolOf.get(id);
}

// WSP-14: whether the viewer may change, suspend or remove this person: never themselves, never the Owner (whose role
// passes only by a transfer), and only holding everything the person holds, over at least their scope.
export async function mayActOn(viewer: Viewer, target: Holding & { userId: string }): Promise<boolean> {
  if (target.userId === viewer.id || target.owner) return false;
  const actor = await holdingOfViewer(viewer);
  if (!actor) return false;
  return covers(actor, target, await schoolsOfDepartments(actor.scope, target.scope));
}

// M23 (§6.2): whether the viewer may send this person a reset link or give them a new PIN. Someone whose roles give
// nothing, a student, holds nothing to compare: they need only be among the people the viewer reaches, which the caller
// has checked, where `mayActOn` asks for the whole workspace, as a student is limited to no part of it.
export async function mayReset(viewer: Viewer, target: Holding & { userId: string }): Promise<boolean> {
  if (target.userId === viewer.id || target.owner) return false;
  return target.permissions.size === 0 || mayActOn(viewer, target);
}

type Named = { id: string; name: string };

export type MemberDetail = MemberRow & {
  email: string | null;
  loginId: string | null;
  roleIds: string[];
  owner: boolean;
  student: boolean;
  // The schools, departments and batches their roles are limited to (01 §7.4); none is the whole workspace.
  schools: Named[];
  departments: Named[];
  batches: Named[];
  // YYYY-MM-DD in India (WSP-16).
  lastDay: string | null;
  // WSP-17: the address asked to confirm, and once moved the one they went to, half hidden.
  moveTo: string | null;
  movedTo: string | null;
  // The workspace's details about them, shown when `structure` is on.
  details: {
    rollNo: string | null;
    employeeId: string | null;
    department: Named | null;
    program: Named | null;
    intake: Named | null;
    section: string | null;
  };
  lastLoginAt: Date | null;
  // The courses they take here, newest first: the first ten, and how many in all.
  courses: Named[];
  courseCount: number;
  self: boolean;
  // M21 (STO-20, D23): their phone number, where they agreed that this workspace sees it, for whoever holds
  // `members.contact`; null otherwise.
  phone: string | null;
  // M21 (STO-17): what they paid for here and still hold, for someone whose time here is paused: they are refunded,
  // or let back in.
  paidFor: string | null;
  // Whether the viewer may act on them (WSP-14), and whether they may send a reset link or give a new PIN.
  changeable: boolean;
  resettable: boolean;
};

const named = (doc: { _id: Types.ObjectId; name: string } | null) => doc && { id: String(doc._id), name: doc.name };

// One person, for their side panel (`/people?member=<id>`). Null for someone who is not here, or no longer, or whom a
// limited membership does not reach; whoever has one sees the courses of its part alone.
export async function getMember(userId: string): Promise<MemberDetail | null> {
  const viewer = await requireViewer('members.view');
  if (!isValidObjectId(userId)) return null;
  if (!(await peopleInScope(viewer, [userId])).has(userId)) return null;
  await db();
  const [member, user, roles, holding, part] = await Promise.all([
    Membership.findOne({ userId, candidate: false }).lean(),
    User.findById(userId, { status: 1, lastLoginAt: 1, phone: 1 }).lean(),
    roleOptions(viewer.workspace?.modules ?? []),
    holdingOf(userId),
    scopeFilter(viewer, 'members.view'),
  ]);
  if (!member || !user || !holding) return null;
  const held = roles.filter((r) => member.roleIds.some((roleId) => roleId.equals(r.id)));
  const taking = {
    studentId: userId,
    status: 'active' as const,
    ...(part?.$or && {
      offeringId: {
        $in: (
          await Offering.find({ _id: { $in: await enrolledOfferingIds(userId) }, $or: part.$or }, { _id: 1 }).lean()
        ).map((run) => run._id),
      },
    }),
  };
  // M20b (Q8): where the workspace has no courses, nobody "takes" one.
  const courses = viewerHas(viewer, 'courses');
  const [schools, departments, batches, department, program, intake, changeable, resettable, enrolled, courseCount] =
    await Promise.all([
      School.find({ _id: { $in: member.scope.schoolIds } }, { name: 1 }).lean(),
      Department.find({ _id: { $in: member.scope.departmentIds } }, { name: 1 }).lean(),
      Offering.find({ _id: { $in: member.scope.batchIds } }, { title: 1 }).lean(),
      member.departmentId ? Department.findById(member.departmentId, { name: 1 }).lean() : null,
      member.programId ? Program.findById(member.programId, { name: 1 }).lean() : null,
      member.intakeId ? Intake.findById(member.intakeId, { name: 1 }).lean() : null,
      mayActOn(viewer, { ...holding, userId }),
      mayReset(viewer, { ...holding, userId }),
      courses ? Enrollment.find(taking, { offeringId: 1 }).sort({ _id: -1 }).limit(10).lean() : [],
      courses ? Enrollment.countDocuments(taking) : 0,
    ]);
  const offerings = await Offering.find({ _id: { $in: enrolled.map((e) => e.offeringId) } }, { title: 1 }).lean();
  const titleOf = new Map(offerings.map((o) => [String(o._id), o.title]));
  return {
    id: userId,
    name: member.name,
    contact: contactOf(member),
    email: member.email ?? null,
    loginId: member.loginId ?? null,
    roleNames: held.map((r) => r.name),
    roleIds: held.map((r) => r.id),
    owner: holding.owner === true,
    student: held.some((r) => r.preset === 'student'),
    status: statusOf(member, user.status === 'invited'),
    bounces: Boolean(member.bouncedAt),
    lastDay: member.endsAt ? lastDayOf(member.endsAt) : null,
    moveTo: member.moveTo ?? null,
    movedTo: member.moved?.email ?? null,
    schools: schools.map((s) => ({ id: String(s._id), name: s.name })),
    departments: departments.map((d) => ({ id: String(d._id), name: d.name })),
    batches: batches.map((run) => ({ id: String(run._id), name: run.title })),
    details: {
      rollNo: member.rollNo ?? null,
      employeeId: member.employeeId ?? null,
      department: named(department),
      program: named(program),
      intake: named(intake),
      section: member.section ?? null,
    },
    lastLoginAt: user.lastLoginAt ?? null,
    courses: enrolled.flatMap((e) => {
      const name = titleOf.get(String(e.offeringId));
      return name ? [{ id: String(e.offeringId), name }] : [];
    }),
    courseCount,
    self: userId === viewer.id,
    phone:
      member.phoneShared && viewer.permissions.has('members.contact') && user.phone
        ? `+${user.phone.slice(0, 2)} ${user.phone.slice(2, 7)} ${user.phone.slice(7)}`
        : null,
    paidFor: member.status === 'suspended' ? ((await standingPurchase([userId]))?.title ?? null) : null,
    changeable: changeable && !member.moved,
    resettable: resettable && !member.moved,
  };
}

// The roles the viewer may give (WSP-14): never the Owner's, and only roles whose every permission they hold.
export async function givableRoles(): Promise<RoleOption[]> {
  const viewer = await requireViewer('members.manage');
  await db();
  const [roles, docs, actor] = await Promise.all([
    roleOptions(viewer.workspace?.modules ?? []),
    Role.find({}, { preset: 1, permissions: 1 }).limit(40).lean(),
    holdingOfViewer(viewer),
  ]);
  const grants = new Map(docs.map((d) => [String(d._id), grantsOf([d])]));
  return roles.filter(
    (role) =>
      role.preset !== 'owner' && [...(grants.get(role.id) ?? [])].every((p) => actor?.permissions.has(p) === true),
  );
}

type Choice = { id: string; label: string };
export type MemberPlaces = {
  schools: Choice[];
  departments: Choice[];
  programs: Choice[];
  // A university's intakes, for a student's details.
  intakes: Choice[];
  // M23: the batches someone may be limited to, each with its course, the latest to start first; none where courses do not
  // run in batches.
  runs: (Choice & { detail: string })[];
};

// The structure a person's roles and details may name, for People's modals.
export async function getMemberPlaces(): Promise<MemberPlaces> {
  const viewer = await requireViewer('members.manage');
  await db();
  const reach = viewerHas(viewer, 'batches') ? await scopeFilter(viewer, 'members.manage') : null;
  const [schools, departments, programs, intakes, runs] = await Promise.all([
    School.find({ status: 'active' }, { code: 1, name: 1 }).sort({ code: 1 }).limit(100).lean(),
    Department.find({}, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean(),
    Program.find({}, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean(),
    Intake.find({ status: 'active' }, { programId: 1, name: 1, sections: 1 }).sort({ startYear: -1 }).limit(300).lean(),
    reach ? Offering.find(reach, { title: 1, courseId: 1 }).sort({ startsOn: -1, _id: -1 }).limit(300).lean() : [],
  ]);
  const courses = await Course.find({ _id: { $in: runs.map((run) => run.courseId) } }, { title: 1 }).lean();
  const courseOf = new Map(courses.map((course) => [String(course._id), course.title]));
  const codeOf = new Map(programs.map((p) => [String(p._id), p.code]));
  const choice = (doc: { _id: Types.ObjectId; code: string; name: string }) => ({
    id: String(doc._id),
    label: `${doc.code} · ${doc.name}`,
  });
  return {
    schools: schools.map(choice),
    departments: departments.map(choice),
    programs: programs.map(choice),
    intakes: intakes.map((b) => ({
      id: String(b._id),
      label: [codeOf.get(String(b.programId)), b.name, b.sections.length > 0 && `sections ${b.sections.join(', ')}`]
        .filter(Boolean)
        .join(' · '),
    })),
    runs: runs.map((run) => ({
      id: String(run._id),
      label: run.title,
      detail: courseOf.get(String(run.courseId)) ?? '',
    })),
  };
}

// M21 (STO-19, J15): for whoever adds people, how many students count as added by hand, of how many that are free.
// Null where the workspace has no such limit.
export async function getHandStanding(): Promise<{ used: number; limit: number } | null> {
  await requireViewer('members.manage');
  return handStanding();
}

// M19 T8 (J2 step 6): who becomes a student by signing in at the workspace's address.
export async function getJoining(): Promise<Joining> {
  const viewer = await requireViewer('members.view');
  await db();
  return (await Workspace.findById(viewer.workspace?.id, { joining: 1 }).lean())?.joining ?? 'anyone';
}
