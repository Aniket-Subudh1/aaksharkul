import 'server-only';
import { isValidObjectId, Types } from 'mongoose';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { handStanding } from '@/lib/data/hand-limit';
import { standingPurchase } from '@/lib/data/orders';
import { db } from '@/lib/db';
import { accessOf, lastDayOf } from '@/lib/domain/membership';
import { covers, grantsOf, roleLine, type Holding, type Scope } from '@/lib/domain/permissions';
import { contactOf } from '@/lib/domain/student-id';
import { Batch } from '@/lib/models/batch';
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

// A page of People, newest first. A word searches names, e-mails, roll numbers and IDs (the text index), closest first;
// an e-mail is looked up exactly. Someone let in only by a test's link is not listed.
export async function listMembers(filter: {
  q?: string;
  roleId?: string;
  page: number;
}): Promise<{ rows: MemberRow[]; total: number }> {
  await requireViewer('members.view');
  await db();
  const q = filter.q?.trim();
  const query = {
    candidate: false,
    ...(q ? (q.includes('@') ? { email: q.toLowerCase() } : { $text: { $search: q } }) : {}),
    ...(filter.roleId && isValidObjectId(filter.roleId) ? { roleIds: new Types.ObjectId(filter.roleId) } : {}),
  };
  const [docs, total, roles] = await Promise.all([
    Membership.find(query, {
      userId: 1,
      name: 1,
      email: 1,
      loginId: 1,
      roleIds: 1,
      status: 1,
      endsAt: 1,
      'moved.at': 1,
    })
      .sort('$text' in query ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 })
      .skip((filter.page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Membership.countDocuments(query),
    Role.find({}, { name: 1 }).limit(40).lean(),
  ]);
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

type Named = { id: string; name: string };

export type MemberDetail = MemberRow & {
  email: string | null;
  loginId: string | null;
  roleIds: string[];
  owner: boolean;
  student: boolean;
  // The schools and departments their roles are limited to (01 §7.4); none is the whole workspace.
  schools: Named[];
  departments: Named[];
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
    batch: Named | null;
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
  // Whether the viewer may act on them (WSP-14).
  changeable: boolean;
};

const named = (doc: { _id: Types.ObjectId; name: string } | null) => doc && { id: String(doc._id), name: doc.name };

// One person, for their side panel (`/people?member=<id>`). Null for someone who is not here, or no longer.
export async function getMember(userId: string): Promise<MemberDetail | null> {
  const viewer = await requireViewer('members.view');
  if (!isValidObjectId(userId)) return null;
  await db();
  const [member, user, roles, holding] = await Promise.all([
    Membership.findOne({ userId, candidate: false }).lean(),
    User.findById(userId, { status: 1, lastLoginAt: 1, phone: 1 }).lean(),
    roleOptions(viewer.workspace?.modules ?? []),
    holdingOf(userId),
  ]);
  if (!member || !user || !holding) return null;
  const held = roles.filter((r) => member.roleIds.some((roleId) => roleId.equals(r.id)));
  const taking = { studentId: userId, status: 'active' as const };
  // M20b (Q8): where the workspace has no courses, nobody "takes" one.
  const courses = viewerHas(viewer, 'courses');
  const [schools, departments, department, program, batch, changeable, enrolled, courseCount] = await Promise.all([
    School.find({ _id: { $in: member.scope.schoolIds } }, { name: 1 }).lean(),
    Department.find({ _id: { $in: member.scope.departmentIds } }, { name: 1 }).lean(),
    member.departmentId ? Department.findById(member.departmentId, { name: 1 }).lean() : null,
    member.programId ? Program.findById(member.programId, { name: 1 }).lean() : null,
    member.batchId ? Batch.findById(member.batchId, { name: 1 }).lean() : null,
    mayActOn(viewer, { ...holding, userId }),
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
    lastDay: member.endsAt ? lastDayOf(member.endsAt) : null,
    moveTo: member.moveTo ?? null,
    movedTo: member.moved?.email ?? null,
    schools: schools.map((s) => ({ id: String(s._id), name: s.name })),
    departments: departments.map((d) => ({ id: String(d._id), name: d.name })),
    details: {
      rollNo: member.rollNo ?? null,
      employeeId: member.employeeId ?? null,
      department: named(department),
      program: named(program),
      batch: named(batch),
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
export type MemberPlaces = { schools: Choice[]; departments: Choice[]; programs: Choice[]; batches: Choice[] };

// The structure a person's roles and details may name, for People's modals.
export async function getMemberPlaces(): Promise<MemberPlaces> {
  await requireViewer('members.manage');
  await db();
  const [schools, departments, programs, batches] = await Promise.all([
    School.find({ status: 'active' }, { code: 1, name: 1 }).sort({ code: 1 }).limit(100).lean(),
    Department.find({}, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean(),
    Program.find({}, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean(),
    Batch.find({ status: 'active' }, { programId: 1, name: 1, sections: 1 }).sort({ startYear: -1 }).limit(300).lean(),
  ]);
  const codeOf = new Map(programs.map((p) => [String(p._id), p.code]));
  const choice = (doc: { _id: Types.ObjectId; code: string; name: string }) => ({
    id: String(doc._id),
    label: `${doc.code} · ${doc.name}`,
  });
  return {
    schools: schools.map(choice),
    departments: departments.map(choice),
    programs: programs.map(choice),
    batches: batches.map((b) => ({
      id: String(b._id),
      label: [codeOf.get(String(b.programId)), b.name, b.sections.length > 0 && `sections ${b.sections.join(', ')}`]
        .filter(Boolean)
        .join(' · '),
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
