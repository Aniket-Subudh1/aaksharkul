'use server';

import { refresh } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { queueResetLink } from '@/lib/auth/tokens';
import { rolesGranting } from '@/lib/data/members';
import { db } from '@/lib/db';
import { formatCsvErrors, parseUsersCsv, type CsvError } from '@/lib/domain/csv';
import { AppError, csvRejected } from '@/lib/errors';
import { Batch } from '@/lib/models/batch';
import { Department } from '@/lib/models/department';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { mailQueue } from '@/lib/queue';
import type { PresetKey } from '@/lib/schemas/permissions';
import { CreateUser, ImportUsers, SetUserStatus, UpdateUserRoles, UserIdInput } from '@/lib/schemas/structure';

// M19: the people of this workspace are its memberships; an account is made only for an e-mail new to the platform.
// Everyone added is told (J3): an invitation for a new account, a note for one in use. People and Roles (T8) replace
// this screen.

const MINUTE = 60_000;
const INVITE_CHUNK = 500;

// The e-mails go out through the worker, 500 people per job, naming who added them.
async function enqueueInvitations(userIds: string[], invitedBy: string): Promise<void> {
  const bucket = Math.floor(Date.now() / MINUTE);
  for (let i = 0; i < userIds.length; i += INVITE_CHUNK) {
    const chunk = userIds.slice(i, i + INVITE_CHUNK);
    await mailQueue().add(
      'fanout',
      { kind: 'invitation', userIds: chunk, invitedBy },
      { jobId: `invitation-${chunk[0]}-${bucket}` },
    );
  }
}

const invalid = (fieldErrors: Record<string, string[]>) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);

// The chosen roles of this workspace and the presets among them, which decide the details asked for. The Owner role is
// not given here: it changes hands only by a transfer (T8).
async function chosenRoles(roleIds: string[]): Promise<{ ids: Types.ObjectId[]; presets: Set<PresetKey> }> {
  const roles = await Role.find({ _id: { $in: roleIds }, preset: { $ne: 'owner' } }, { preset: 1 }).lean();
  if (roles.length !== roleIds.length) throw invalid({ 'roleIds[]': ['Choose roles of this workspace.'] });
  return { ids: roles.map((r) => r._id), presets: new Set(roles.flatMap((r) => (r.preset ? [r.preset] : []))) };
}

// The roles of the old screens by the CSV's words: a head of department also teaches.
const CSV_PRESETS: Record<'student' | 'faculty' | 'hod' | 'support', PresetKey[]> = {
  student: ['student'],
  faculty: ['teacher'],
  hod: ['teacher', 'hod'],
  support: ['support'],
};

export const createUser = action({ input: CreateUser, can: 'members.manage' }, async (input, viewer) => {
  const { name, email, rollNo, employeeId, departmentId, schoolId, batchId, section } = input;
  await db();
  const { ids: roleIds, presets } = await chosenRoles(input['roleIds[]']);
  const isStudent = presets.has('student');
  const isStaff = presets.has('teacher') || presets.has('hod');
  const isDean = presets.has('dean');
  const problems: Record<string, string[]> = {};
  if (isStudent && !rollNo) problems.rollNo = ['Roll number is required for students.'];
  if (isStudent && !batchId) problems.batchId = ['Choose the student’s batch.'];
  if (isStaff && !employeeId) problems.employeeId = ['Employee id is required for teachers and heads of department.'];
  if (isStaff && !departmentId) problems.departmentId = ['Choose the department.'];
  if (isDean && !schoolId) problems.schoolId = ['Choose the dean’s school.'];
  const batch = isStudent && batchId ? await Batch.findById(batchId, { programId: 1, sections: 1 }).lean() : null;
  if (isStudent && batchId && !batch) problems.batchId = ['Choose an existing batch.'];
  if (batch && (!section || !batch.sections.includes(section))) {
    problems.section = [
      section
        ? `${section} is not a section of that batch. Add it to the batch first.`
        : 'Section is required for students.',
    ];
  }
  if (isStaff && departmentId && !(await Department.exists({ _id: departmentId }))) {
    problems.departmentId = ['Choose an existing department.'];
  }
  if (isDean && schoolId && !(await School.exists({ _id: schoolId })))
    problems.schoolId = ['Choose an existing school.'];
  if (Object.keys(problems).length > 0) throw invalid(problems);

  const [account, same] = await Promise.all([
    User.findOne({ email }, { _id: 1 }).lean(),
    Membership.findOne(
      {
        $or: [
          { email },
          ...(isStudent && rollNo ? [{ rollNo }] : []),
          ...(isStaff && employeeId ? [{ employeeId }] : []),
        ],
      },
      { email: 1, rollNo: 1, employeeId: 1 },
    ).lean(),
  ]);
  if (same) {
    const what =
      same.email === email
        ? `email ${email}`
        : same.rollNo === rollNo
          ? `roll number ${rollNo}`
          : `employee id ${employeeId}`;
    throw new AppError('CONFLICT', `Someone in this workspace already has the ${what}.`);
  }

  const userId = await mongoose.connection.transaction(async (session) => {
    const id = account?._id ?? (await User.create([{ name, email, status: 'invited' }], { session }))[0]._id;
    await Membership.create(
      [
        {
          userId: id,
          name,
          email,
          roleIds,
          scope: {
            schoolIds: isDean && schoolId ? [schoolId] : [],
            departmentIds: presets.has('hod') && departmentId ? [departmentId] : [],
            batchIds: [],
          },
          ...(isStudent ? { rollNo, batchId, programId: batch?.programId, section } : {}),
          ...(isStaff ? { employeeId, departmentId } : {}),
          addedBy: viewer.id,
        },
      ],
      { session },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.add',
        entity: 'user',
        entityId: String(id),
        after: { roleIds: roleIds.map(String), invited: !account },
      },
      session,
    );
    return String(id);
  });
  await enqueueInvitations([userId], viewer.id);
  return { next: `/admin/users/${userId}` };
});

export const importUsers = action({ input: ImportUsers, can: 'members.manage' }, async ({ file }, viewer) => {
  const parsed = parseUsersCsv(await file.text());
  if (!parsed.ok) throw csvRejected(formatCsvErrors(parsed.errors));
  await db();
  const { rows } = parsed;

  const students = rows.flatMap((r) => (r.role === 'student' ? [r] : []));
  const staff = rows.flatMap((r) => (r.role === 'faculty' || r.role === 'hod' ? [r] : []));
  const [departments, programs, accounts, members, roles, runners] = await Promise.all([
    Department.find({ code: { $in: staff.map((r) => r.department) } }, { code: 1 }).lean(),
    Program.find({ code: { $in: students.map((r) => r.program) } }, { code: 1 }).lean(),
    User.find({ email: { $in: rows.map((r) => r.email) } }, { email: 1 }).lean(),
    Membership.find(
      {
        $or: [
          { email: { $in: rows.map((r) => r.email) } },
          { rollNo: { $in: students.map((r) => r.rollNo) } },
          { employeeId: { $in: staff.map((r) => r.employeeId) } },
        ],
      },
      { email: 1, rollNo: 1, employeeId: 1, roleIds: 1 },
    ).lean(),
    Role.find({ preset: { $in: ['student', 'teacher', 'hod', 'support'] } }, { preset: 1 }).lean(),
    rolesGranting('workspace.settings'),
  ]);
  const batches = await Batch.find(
    { programId: { $in: programs.map((p) => p._id) }, startYear: { $in: students.map((r) => r.batchStartYear) } },
    { programId: 1, startYear: 1, sections: 1 },
  ).lean();
  const departmentIds = new Map(departments.map((d) => [d.code, d._id]));
  const programIds = new Map(programs.map((p) => [p.code, p._id]));
  const batchOf = new Map(batches.map((b) => [`${b.programId}:${b.startYear}`, b]));
  const accountOf = new Map(accounts.map((u) => [u.email, u._id]));
  const memberOf = new Map(members.map((m) => [m.email, m]));
  const roleOf = new Map(roles.flatMap((r) => (r.preset ? [[r.preset, r._id] as const] : [])));
  const ownerOf = new Map(
    members.flatMap((m) => [m.rollNo, m.employeeId].flatMap((key) => (key ? [[key, m.email] as const] : []))),
  );

  const errors: CsvError[] = [];
  const set: { email: string; name: string; fields: Record<string, unknown> }[] = [];
  for (const r of rows) {
    const found = errors.length;
    const fail = (message: string) => errors.push({ row: r.row, message });
    if (memberOf.get(r.email)?.roleIds.some((id) => runners.some((run) => run.equals(id))))
      fail('People who run the workspace are not changed by import.');
    const roleIds = CSV_PRESETS[r.role].flatMap((preset) => roleOf.get(preset) ?? []);
    if (roleIds.length !== CSV_PRESETS[r.role].length) fail(`This workspace has no ${r.role} role.`);
    const scope = { schoolIds: [], departmentIds: [] as Types.ObjectId[], batchIds: [] };
    let fields: Record<string, unknown> = { roleIds, scope };
    if (r.role === 'student') {
      const programId = programIds.get(r.program);
      const batch = programId ? batchOf.get(`${programId}:${r.batchStartYear}`) : undefined;
      if (!programId) fail(`There is no program with code ${r.program}.`);
      else if (!batch) fail(`Program ${r.program} has no batch starting in ${r.batchStartYear}.`);
      else if (!batch.sections.includes(r.section))
        fail(`${r.section} is not a section of that batch. Add it to the batch first.`);
      if (ownerOf.get(r.rollNo) !== undefined && ownerOf.get(r.rollNo) !== r.email)
        fail(`Roll number ${r.rollNo} belongs to someone else.`);
      fields = { ...fields, rollNo: r.rollNo, programId, batchId: batch?._id, section: r.section };
    } else if (r.role !== 'support') {
      const departmentId = departmentIds.get(r.department);
      if (!departmentId) fail(`There is no department with code ${r.department}.`);
      if (ownerOf.get(r.employeeId) !== undefined && ownerOf.get(r.employeeId) !== r.email)
        fail(`Employee id ${r.employeeId} belongs to someone else.`);
      if (r.role === 'hod' && departmentId) scope.departmentIds.push(departmentId);
      fields = { ...fields, employeeId: r.employeeId, departmentId };
    }
    if (errors.length === found) set.push({ email: r.email, name: r.name, fields });
  }
  if (errors.length > 0) throw csvRejected(formatCsvErrors(errors));

  const newcomers = await mongoose.connection.transaction(async (session) => {
    // Existing accounts keep their status and password; only new ones are made, as invited.
    const fresh = set.filter((p) => !accountOf.has(p.email));
    if (fresh.length > 0) {
      const made = await User.insertMany(
        fresh.map((p) => ({ name: p.name, email: p.email, status: 'invited' as const })),
        { session },
      );
      for (const user of made) accountOf.set(user.email, user._id);
    }
    await Membership.bulkWrite(
      set.map((p) => ({
        updateOne: {
          filter: { userId: accountOf.get(p.email) },
          update: {
            $set: { name: p.name, email: p.email, ...p.fields },
            $setOnInsert: { addedBy: new Types.ObjectId(viewer.id) },
          },
          upsert: true,
        },
      })),
      { session },
    );
    const created = fresh.flatMap((p) => accountOf.get(p.email) ?? []).map(String);
    // Everyone new to the workspace is told, whether their account is new or not.
    const added = set.filter((p) => !memberOf.has(p.email)).flatMap((p) => accountOf.get(p.email) ?? []);
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.import',
        entity: 'user_import',
        entityId: String(new Types.ObjectId()),
        after: { rows: rows.length, created: created.length, updated: rows.length - created.length },
      },
      session,
    );
    return added.map(String);
  });
  await enqueueInvitations(newcomers, viewer.id);
  refresh();
});

// The workspace always keeps someone active who runs it (a role giving `workspace.settings`).
async function requireAnotherRunner(userId: string, runners: Types.ObjectId[]): Promise<void> {
  if (!(await Membership.exists({ roleIds: { $in: runners }, status: 'active', userId: { $ne: userId } }))) {
    throw new AppError(
      'CONFLICT',
      'This is the last person who runs this workspace. Give someone else that role first.',
    );
  }
}

export const updateUserRoles = action({ input: UpdateUserRoles, can: 'members.manage' }, async (input, viewer) => {
  const { userId } = input;
  await db();
  const [member, { ids: chosen, presets }, owner, runners] = await Promise.all([
    Membership.findOne({ userId }, { roleIds: 1, status: 1, batchId: 1, departmentId: 1, scope: 1 }).lean(),
    chosenRoles(input['roleIds[]']),
    Role.findOne({ preset: 'owner' }, { _id: 1 }).lean(),
    rolesGranting('workspace.settings'),
  ]);
  if (!member) throw new AppError('NOT_FOUND', 'User not found.');
  if (presets.has('student') && !member.batchId) {
    throw new AppError('VALIDATION', 'A student needs a batch, and this person has none.');
  }
  if (presets.has('hod') && !member.departmentId) {
    throw new AppError('VALIDATION', 'A head of department needs a department, and this person has none.');
  }
  // M14 (ROL-01): a dean needs a school, the one chosen here or the one the membership already names.
  const schoolId = presets.has('dean') ? (input.schoolId ?? member.scope.schoolIds.map(String).at(0) ?? null) : null;
  if (presets.has('dean') && !schoolId) throw invalid({ schoolId: ['Choose the dean’s school.'] });
  if (schoolId && !(await School.exists({ _id: schoolId })))
    throw invalid({ schoolId: ['Choose an existing school.'] });
  // The Owner keeps the Owner role: it changes hands only by a transfer.
  const roleIds = [...member.roleIds.filter((id) => owner?._id.equals(id)), ...chosen];
  const runs = (ids: Types.ObjectId[]) => ids.some((id) => runners.some((r) => r.equals(id)));
  if (runs(member.roleIds) && !runs(roleIds) && member.status === 'active') await requireAnotherRunner(userId, runners);
  const scope = {
    schoolIds: schoolId ? [schoolId] : [],
    departmentIds: presets.has('hod') && member.departmentId ? [member.departmentId] : [],
    batchIds: [],
  };
  await mongoose.connection.transaction(async (session) => {
    await Membership.updateOne({ _id: member._id }, { $set: { roleIds, scope } }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'member.roles',
        entity: 'user',
        entityId: userId,
        before: { roleIds: member.roleIds.map(String), scope: member.scope },
        after: { roleIds: roleIds.map(String), scope },
      },
      session,
    );
  });
  refresh();
});

// Suspended in this workspace only: the person keeps their account and their other workspaces.
export const setUserStatus = action(
  { input: SetUserStatus, can: 'members.manage' },
  async ({ userId, status }, viewer) => {
    await db();
    const [member, owner, runners] = await Promise.all([
      Membership.findOne({ userId }, { roleIds: 1, status: 1 }).lean(),
      Role.findOne({ preset: 'owner' }, { _id: 1 }).lean(),
      rolesGranting('workspace.settings'),
    ]);
    if (!member) throw new AppError('NOT_FOUND', 'User not found.');
    if (member.status === status) throw new AppError('CONFLICT', `This person is already ${status} here.`);
    if (status === 'suspended') {
      if (member.roleIds.some((id) => owner?._id.equals(id))) {
        throw new AppError('CONFLICT', 'The owner of the workspace cannot be suspended.');
      }
      if (member.roleIds.some((id) => runners.some((r) => r.equals(id)))) await requireAnotherRunner(userId, runners);
    }
    await mongoose.connection.transaction(async (session) => {
      await Membership.updateOne({ _id: member._id }, { $set: { status } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'member.status',
          entity: 'user',
          entityId: userId,
          before: { status: member.status },
          after: { status },
        },
        session,
      );
    });
    refresh();
  },
);

// Staff may send a reset link without the rate limit of the public form (a person is asking, not a script), to
// someone in this workspace whose account is not disabled.
export const sendResetLink = action({ input: UserIdInput, can: 'members.reset' }, async ({ userId }) => {
  await db();
  const [member, user] = await Promise.all([
    Membership.exists({ userId }),
    User.findById(userId, { name: 1, email: 1, status: 1, sessionVersion: 1 }).lean(),
  ]);
  if (!member || !user) throw new AppError('NOT_FOUND', 'User not found.');
  if (user.status === 'disabled') throw new AppError('CONFLICT', 'This account is disabled.');
  if (!user.email) throw new AppError('CONFLICT', 'This person signs in with an ID and a PIN, and has no e-mail.');
  await queueResetLink({ id: userId, name: user.name, email: user.email, sessionVersion: user.sessionVersion });
});
