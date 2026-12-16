import 'server-only';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { presetRoles } from '@/lib/data/members';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { maskEmail } from '@/lib/domain/test-links';
import { githubConfigured } from '@/lib/integrations/github';
import { Batch } from '@/lib/models/batch';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Otp } from '@/lib/models/otp';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { PRESET_KEYS, type PresetKey } from '@/lib/schemas/permissions';

// M19: the people of this workspace are its memberships; the screen shows the account's status beside the
// membership's (invited: the person has not set a password yet). People (T8) replaces this screen.
type Status = 'invited' | 'active' | 'suspended';

export type UserRow = {
  id: string;
  name: string;
  // T7b: null for a student who signs in with an ID, which is then their identifier.
  email: string | null;
  roleNames: string[];
  status: Status;
  identifier: string | null;
};

export type UserStats = { total: number; students: number; staff: number };

export type RoleOption = { id: string; name: string; preset: PresetKey | null };

// The workspace's roles, presets first in their order (at most 28).
async function workspaceRoles(): Promise<RoleOption[]> {
  const roles = await Role.find({}, { name: 1, preset: 1 }).limit(40).lean();
  const rank = (preset: PresetKey | null | undefined) => (preset ? PRESET_KEYS.indexOf(preset) : PRESET_KEYS.length);
  return roles
    .sort((a, b) => rank(a.preset) - rank(b.preset) || a.name.localeCompare(b.name))
    .map((r) => ({ id: String(r._id), name: r.name, preset: r.preset ?? null }));
}

// The tiles above the user list, each a count on the { workspaceId, roleIds } index.
export async function getUserStats(): Promise<UserStats> {
  await requireViewer('members.view');
  await db();
  const [students, staff] = await Promise.all([presetRoles('student'), presetRoles('teacher', 'hod')]);
  const [total, studentCount, staffCount] = await Promise.all([
    Membership.countDocuments(),
    Membership.countDocuments({ roleIds: { $in: students } }),
    Membership.countDocuments({ roleIds: { $in: staff } }),
  ]);
  return { total, students: studentCount, staff: staffCount };
}

// An address is looked up exactly; anything else goes through the text index (name, email, roll number).
export async function listUsers(
  page: number,
  filters: { q?: string; roleId?: string; status?: 'active' | 'suspended' },
): Promise<{ rows: UserRow[]; total: number; roles: RoleOption[] }> {
  await requireViewer('members.view');
  await db();
  const q = filters.q?.trim();
  const filter = {
    candidate: false,
    ...(q ? (q.includes('@') ? { email: q.toLowerCase() } : { $text: { $search: q } }) : {}),
    ...(filters.roleId ? { roleIds: new Types.ObjectId(filters.roleId) } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };
  const [docs, total, roles] = await Promise.all([
    Membership.find(filter, {
      userId: 1,
      name: 1,
      email: 1,
      roleIds: 1,
      status: 1,
      rollNo: 1,
      employeeId: 1,
      loginId: 1,
    })
      // A word search lists the closest matches first (text score); otherwise the usual order.
      .sort('$text' in filter ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Membership.countDocuments(filter),
    workspaceRoles(),
  ]);
  const invited = new Set(
    (await User.find({ _id: { $in: docs.map((m) => m.userId) }, status: 'invited' }, { _id: 1 }).lean()).map((u) =>
      String(u._id),
    ),
  );
  const nameOf = new Map(roles.map((r) => [r.id, r.name]));
  return {
    rows: docs.map((m) => ({
      id: String(m.userId),
      name: m.name,
      email: m.email ?? null,
      roleNames: m.roleIds.flatMap((id) => nameOf.get(String(id)) ?? []),
      status: m.status === 'suspended' ? 'suspended' : invited.has(String(m.userId)) ? 'invited' : 'active',
      identifier: m.rollNo ?? m.employeeId ?? m.loginId ?? null,
    })),
    total,
    roles,
  };
}

export type UserDetail = UserRow & {
  roleIds: string[];
  presets: PresetKey[];
  rollNo: string | null;
  employeeId: string | null;
  department: string | null;
  // M14 (ROL-01), M19: a dean's school, from the membership's scope.
  schoolId: string | null;
  school: string | null;
  program: string | null;
  batch: string | null;
  section: string | null;
  lastLoginAt: Date | null;
  enrollments: { offeringId: string; title: string; status: 'active' | 'dropped' }[];
};

export async function getUserDetail(id: string): Promise<UserDetail> {
  await requireViewer('members.view');
  if (!isValidObjectId(id)) notFound();
  await db();
  const [member, user, roles] = await Promise.all([
    Membership.findOne({ userId: id }).lean(),
    User.findById(id, { status: 1, lastLoginAt: 1 }).lean(),
    workspaceRoles(),
  ]);
  if (!member || !user) notFound();
  const held = roles.filter((r) => member.roleIds.some((roleId) => roleId.equals(r.id)));
  const schoolId = member.scope.schoolIds.at(0) ?? null;
  const [department, school, program, batch, enrollments] = await Promise.all([
    member.departmentId ? Department.findById(member.departmentId, { name: 1 }).lean() : null,
    schoolId ? School.findById(schoolId, { name: 1 }).lean() : null,
    member.programId ? Program.findById(member.programId, { code: 1, name: 1 }).lean() : null,
    member.batchId ? Batch.findById(member.batchId, { name: 1 }).lean() : null,
    Enrollment.find({ studentId: member.userId }, { offeringId: 1, status: 1 }).sort({ _id: -1 }).limit(50).lean(),
  ]);
  const offerings = await Offering.find({ _id: { $in: enrollments.map((e) => e.offeringId) } }, { courseId: 1 }).lean();
  const courses = await Course.find({ _id: { $in: offerings.map((o) => o.courseId) } }, { code: 1, title: 1 }).lean();
  const titleOf = new Map(courses.map((c) => [String(c._id), `${c.code} · ${c.title}`]));
  const courseOf = new Map(offerings.map((o) => [String(o._id), String(o.courseId)]));
  return {
    id: String(member.userId),
    name: member.name,
    email: member.email ?? null,
    roleNames: held.map((r) => r.name),
    roleIds: held.map((r) => r.id),
    presets: held.flatMap((r) => (r.preset ? [r.preset] : [])),
    status: member.status === 'suspended' ? 'suspended' : user.status === 'invited' ? 'invited' : 'active',
    identifier: member.rollNo ?? member.employeeId ?? member.loginId ?? null,
    rollNo: member.rollNo ?? null,
    employeeId: member.employeeId ?? null,
    department: department?.name ?? null,
    schoolId: schoolId ? String(schoolId) : null,
    school: school?.name ?? null,
    program: program ? `${program.code} · ${program.name}` : null,
    batch: batch?.name ?? null,
    section: member.section ?? null,
    lastLoginAt: user.lastLoginAt ?? null,
    enrollments: enrollments.map((e) => ({
      offeringId: String(e.offeringId),
      title: titleOf.get(courseOf.get(String(e.offeringId)) ?? '') ?? '—',
      status: e.status,
    })),
  };
}

export type UserFormOptions = {
  // The roles that may be given here: every role but the Owner's, which changes hands only by a transfer (T8).
  roles: RoleOption[];
  departments: { id: string; label: string }[];
  schools: { id: string; label: string }[];
  batches: { id: string; label: string; sections: string[] }[];
};

export async function getUserFormOptions(): Promise<UserFormOptions> {
  await requireViewer('members.manage');
  await db();
  const [roles, departments, schools, batches] = await Promise.all([
    workspaceRoles(),
    Department.find({}, { code: 1, name: 1 }).sort({ code: 1 }).limit(200).lean(),
    School.find({ status: 'active' }, { code: 1, name: 1 }).sort({ code: 1 }).limit(100).lean(),
    Batch.find({ status: 'active' }, { programId: 1, name: 1, sections: 1 }).sort({ startYear: -1 }).limit(300).lean(),
  ]);
  const programs = await Program.find({ _id: { $in: batches.map((b) => b.programId) } }, { code: 1 }).lean();
  const codeOf = new Map(programs.map((p) => [String(p._id), p.code]));
  return {
    roles: roles.filter((r) => r.preset !== 'owner'),
    departments: departments.map((d) => ({ id: String(d._id), label: `${d.code} · ${d.name}` })),
    schools: schools.map((sc) => ({ id: String(sc._id), label: `${sc.code} · ${sc.name}` })),
    batches: batches.map((b) => ({
      id: String(b._id),
      label: `${codeOf.get(String(b.programId)) ?? '—'} · ${b.name}`,
      sections: b.sections,
    })),
  };
}

// M19 (WSP-01, J1): a sign-up waiting for its code, for the page's second step. The address is half hidden, as anyone
// with the page's address can open it. Null once it is gone: confirmed, or an hour after the last code.
export async function getPendingSignup(otpId: string): Promise<{ email: string } | null> {
  if (!isValidObjectId(otpId)) return null;
  await db();
  const otp = await Otp.findOne({ _id: otpId, purpose: 'signup', expiresAt: { $gt: new Date() } }, { email: 1 }).lean();
  return otp && { email: maskEmail(otp.email) };
}

export type GithubLink = { ready: boolean; login: string | null; linkedAt: Date | null };

// M07 T4 (P5): the viewer's linked GitHub account, by which their commits in a project repository count as theirs.
export async function getGithubLink(): Promise<GithubLink> {
  const viewer = await requireViewer('account');
  await db();
  const user = await User.findById(viewer.id, { github: 1 }).lean();
  return { ready: githubConfigured(), login: user?.github?.login ?? null, linkedAt: user?.github?.linkedAt ?? null };
}

// The account's own writes, from the Profile page and (M16, MOB-01) the mobile app. Callers pass the signed-in
// viewer; each returns what the caller needs to keep this device signed in.

// Ends every other session; the new sessionVersion lets the caller re-sign this one.
export async function changeOwnPassword(viewer: Viewer, current: string, password: string): Promise<number> {
  if (password.toLowerCase() === viewer.email) {
    throw new AppError('VALIDATION', 'Your password must not be your email address.');
  }
  await db();
  const user = await User.findById(viewer.id, { passwordHash: 1 }).lean();
  if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, current))) {
    throw new AppError('VALIDATION', 'Your current password is incorrect.');
  }
  const updated = await User.findByIdAndUpdate(
    viewer.id,
    { $set: { passwordHash: await hashPassword(password) }, $inc: { sessionVersion: 1 } },
    { projection: { sessionVersion: 1 }, returnDocument: 'after' },
  ).lean();
  if (!updated) throw new AppError('NOT_FOUND', 'Your account no longer exists.');
  await writeAudit({ actorId: viewer.id, action: 'user.password_changed', entity: 'user', entityId: viewer.id });
  return updated.sessionVersion;
}

export async function revokeOwnSessions(viewer: Viewer): Promise<void> {
  await db();
  await User.updateOne({ _id: viewer.id }, { $inc: { sessionVersion: 1 } });
  await writeAudit({ actorId: viewer.id, action: 'user.sessions_revoked', entity: 'user', entityId: viewer.id });
}

export async function unlinkOwnGithub(viewer: Viewer): Promise<void> {
  await db();
  const user = await User.findByIdAndUpdate(viewer.id, { $unset: { github: 1 } }, { projection: { github: 1 } }).lean();
  if (user?.github) {
    await writeAudit({
      actorId: viewer.id,
      action: 'user.github_unlinked',
      entity: 'user',
      entityId: viewer.id,
      before: { login: user.github.login },
    });
  }
}
