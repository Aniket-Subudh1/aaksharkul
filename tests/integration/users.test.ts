import type { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createUser,
  importUsers,
  sendResetLink,
  setUserStatus,
  updateUserRoles,
} from '@/app/(app)/admin/users/actions';
import { loadViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { getUserDetail, getUserStats, listUsers } from '@/lib/data/users';
import { AuditLog } from '@/lib/models/audit-log';
import { Batch } from '@/lib/models/batch';
import { Department } from '@/lib/models/department';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { mailQueue } from '@/lib/queue';
import type { PresetKey } from '@/lib/schemas/permissions';
import { form, makeUser, newId, signInAs } from '../factories';
import { switchBrowser } from '../next-request';

// M19 T5: the Users screen works on the workspace's memberships until People (T8) replaces it.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const redirectsTo = (path: string) => ({ digest: expect.stringMatching(new RegExp(`;${path};`)) });
const USER_PAGE = { ok: true, data: { next: expect.stringMatching(/^\/admin\/users\/[a-f\d]{24}$/) } };

beforeAll(async () => {
  await db();
  await Promise.all([AuditLog, Batch, Department, Program, User, Membership].map((m) => m.createCollection()));
  await Promise.all([User, Batch, Membership].map((m) => m.syncIndexes()));
});

let seq = 0;
const next = () => ++seq;

// The test workspace's preset roles, by key (tests/setup.ts makes them).
async function roleOf(preset: PresetKey): Promise<string> {
  const role = await Role.findOne({ preset }, { _id: 1 }).lean();
  if (!role) throw new Error(`no ${preset} role`);
  return String(role._id);
}
const rolesOf = (presets: PresetKey[]) => Promise.all(presets.map(roleOf));
const memberOf = (userId: Types.ObjectId | undefined) => Membership.findOne({ userId }).lean();

// A department, a programme and a 2025 batch with sections A and B.
async function setup() {
  const n = next();
  const department = await Department.create({ code: `UD${n}`, name: `Dept ${n}` });
  const program = await Program.create({
    code: `UP${n}`,
    name: `Programme ${n}`,
    departmentId: department._id,
    durationSemesters: 8,
  });
  const batch = await Batch.create({
    programId: program._id,
    name: `Batch ${n}`,
    startYear: 2025,
    sections: ['A', 'B'],
  });
  return { n, department, program, batch };
}

const asAdmin = async () => {
  const admin = await makeUser({ presets: ['admin'] });
  await signInAs(admin);
  return admin;
};

// The ids named by invitation jobs still waiting in the queue.
async function invited(): Promise<string[]> {
  const jobs = await mailQueue().getJobs(['waiting', 'delayed', 'prioritized']);
  return jobs.flatMap((j) => ('kind' in j.data && j.data.kind === 'invitation' ? j.data.userIds : []));
}

describe('createUser', () => {
  it('is for those who manage people only', async () => {
    const s = await setup();
    const fields = { name: 'New', email: `new${s.n}@example.test`, 'roleIds[]': await rolesOf(['support']) };
    switchBrowser(new Map());
    expect(await createUser(form(fields))).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    await signInAs(await makeUser({ presets: ['support'] }));
    expect(await createUser(form(fields))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    expect(await User.countDocuments({ email: fields.email })).toBe(0);
  });

  it('makes an invited account and its membership, with the programme taken from the batch, audits and invites', async () => {
    const admin = await asAdmin();
    const s = await setup();
    const email = `student${s.n}@example.test`;
    const student = await roleOf('student');
    expect(
      await createUser(
        form({
          name: 'Asha Mohanty',
          email: ` ${email.toUpperCase()} `,
          'roleIds[]': [student],
          rollNo: `R${s.n}`,
          batchId: String(s.batch._id),
          section: 'A',
        }),
      ),
    ).toMatchObject(USER_PAGE);
    const user = await User.findOne({ email }).lean();
    expect(user).toMatchObject({ status: 'invited', name: 'Asha Mohanty' });
    const member = await memberOf(user?._id);
    expect(member).toMatchObject({ email, rollNo: `R${s.n}`, section: 'A', candidate: false, status: 'active' });
    expect(member?.roleIds.map(String)).toEqual([student]);
    expect(member?.programId).toEqual(s.program._id);
    expect(member?.batchId).toEqual(s.batch._id);
    const audit = await AuditLog.findOne({ action: 'member.add', entityId: user?._id });
    expect(audit).toMatchObject({ actorId: admin._id, after: { roleIds: [student], invited: true } });
    expect(await invited()).toContain(String(user?._id));
  });

  // M19 T6 (J3): the existing account is told it was added (the worker sends it "You were added", not an invitation).
  it('adds an existing account and tells it, and scopes a head of department to the department', async () => {
    await asAdmin();
    const s = await setup();
    const account = await User.create({ name: 'Dr Rao', email: `rao${s.n}@example.test`, status: 'active' });
    expect(
      await createUser(
        form({
          name: 'Dr Rao',
          email: `rao${s.n}@example.test`,
          'roleIds[]': await rolesOf(['teacher', 'hod']),
          employeeId: `E${s.n}`,
          departmentId: String(s.department._id),
        }),
      ),
    ).toMatchObject(USER_PAGE);
    expect(await User.countDocuments({ email: `rao${s.n}@example.test` })).toBe(1);
    expect(await memberOf(account._id)).toMatchObject({
      employeeId: `E${s.n}`,
      departmentId: s.department._id,
      scope: { departmentIds: [s.department._id], schoolIds: [] },
    });
    expect(await invited()).toContain(String(account._id));
  });

  it('reports what is missing for each role, and a section the batch does not have', async () => {
    await asAdmin();
    const s = await setup();
    const student = await rolesOf(['student']);
    const missing = await createUser(form({ name: 'S', email: `a${s.n}@example.test`, 'roleIds[]': student }));
    expect(missing).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { rollNo: expect.any(Array), batchId: expect.any(Array) },
    });
    const staff = await createUser(
      form({ name: 'S', email: `b${s.n}@example.test`, 'roleIds[]': await rolesOf(['teacher']) }),
    );
    expect(staff).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { employeeId: expect.any(Array), departmentId: expect.any(Array) },
    });
    const section = await createUser(
      form({
        name: 'S',
        email: `c${s.n}@example.test`,
        'roleIds[]': student,
        rollNo: `R${s.n}`,
        batchId: String(s.batch._id),
        section: 'Z',
      }),
    );
    expect(section).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { section: [expect.stringContaining('Z')] },
    });
    // A role of another workspace, or the Owner's, is not given here.
    const owner = await createUser(
      form({ name: 'S', email: `d${s.n}@example.test`, 'roleIds[]': await rolesOf(['owner']) }),
    );
    expect(owner).toMatchObject({ ok: false, code: 'VALIDATION', fieldErrors: { 'roleIds[]': expect.any(Array) } });
    expect(
      await User.countDocuments({
        email: { $in: ['a', 'b', 'c', 'd'].map((x) => `${x}${s.n}@example.test`) },
      }),
    ).toBe(0);
  });

  it('refuses an email or roll number someone in the workspace already has', async () => {
    await asAdmin();
    const s = await setup();
    const fields = {
      name: 'Dup',
      'roleIds[]': await rolesOf(['student']),
      batchId: String(s.batch._id),
      section: 'A',
    };
    expect(await createUser(form({ ...fields, email: `dup${s.n}@example.test`, rollNo: `R${s.n}` }))).toMatchObject(
      USER_PAGE,
    );
    expect(await createUser(form({ ...fields, email: `dup${s.n}@example.test`, rollNo: `X${s.n}` }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: expect.stringContaining('email'),
    });
    expect(await createUser(form({ ...fields, email: `other${s.n}@example.test`, rollNo: `R${s.n}` }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: expect.stringContaining('roll number'),
    });
    expect(await User.countDocuments({ email: `other${s.n}@example.test` })).toBe(0);
  });
});

describe('importUsers', () => {
  const file = (csv: string) => form({ file: new File([csv], 'users.csv', { type: 'text/csv' }) });

  it('is for those who manage people only', async () => {
    await signInAs(await makeUser({ presets: ['support'] }));
    expect(await importUsers(file('role,name,email\nsupport,A,a@example.test'))).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
  });

  it('makes new accounts invited, updates existing members in place and writes one audit entry', async () => {
    await asAdmin();
    const s = await setup();
    const existing = await makeUser({
      email: `old${s.n}@example.test`,
      presets: ['teacher'],
      name: 'Old name',
      employeeId: `E${s.n}`,
      departmentId: s.department._id,
    });
    const csv = [
      'role,name,email,rollNo,program,batchStartYear,section,employeeId,department',
      `student,Asha,asha${s.n}@example.test,R${s.n},${s.program.code.toLowerCase()},2025,A,,`,
      `hod,New name,old${s.n}@example.test,,,,,E${s.n},${s.department.code}`,
      `support,Help Desk,help${s.n}@example.test,,,,,,`,
    ].join('\n');

    expect(await importUsers(file(csv))).toMatchObject({ ok: true });

    const asha = await User.findOne({ email: `asha${s.n}@example.test` }).lean();
    expect(asha).toMatchObject({ status: 'invited', sessionVersion: 1 });
    const ashaMember = await memberOf(asha?._id);
    expect(ashaMember).toMatchObject({ section: 'A', rollNo: `R${s.n}` });
    expect(ashaMember?.roleIds.map(String)).toEqual(await rolesOf(['student']));
    expect(ashaMember?.batchId).toEqual(s.batch._id);
    expect(ashaMember?.programId).toEqual(s.program._id);
    // The account keeps its own name and status; the workspace's copy of the name changes.
    expect(await User.findById(existing._id).lean()).toMatchObject({ name: 'Old name', status: 'active' });
    const old = await memberOf(existing._id);
    expect(old).toMatchObject({ name: 'New name', scope: { departmentIds: [s.department._id] } });
    expect(old?.roleIds.map(String)).toEqual(await rolesOf(['teacher', 'hod']));
    const help = await User.findOne({ email: `help${s.n}@example.test` }).lean();
    expect((await memberOf(help?._id))?.roleIds.map(String)).toEqual(await rolesOf(['support']));

    const queued = await invited();
    expect(queued).toContain(String(asha?._id));
    expect(queued).not.toContain(String(existing._id));
    const audit = await AuditLog.find({ action: 'member.import', 'after.created': 2, 'after.updated': 1 });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity: 'user_import', after: { rows: 3 } });
  });

  it('saves nothing when any row is wrong and lists every problem', async () => {
    await asAdmin();
    const s = await setup();
    const taken = await makeUser({ email: `taken${s.n}@example.test`, rollNo: `T${s.n}` });
    const admin = await makeUser({ presets: ['admin'], email: `boss${s.n}@example.test` });
    const csv = [
      'role,name,email,rollNo,program,batchStartYear,section,employeeId,department',
      `student,Good,good${s.n}@example.test,G${s.n},${s.program.code},2025,A,,`,
      `student,Bad program,p${s.n}@example.test,P${s.n},NOPE,2025,A,,`,
      `student,Bad year,y${s.n}@example.test,Y${s.n},${s.program.code},2019,A,,`,
      `student,Bad section,s${s.n}@example.test,S${s.n},${s.program.code},2025,Q,,`,
      `student,Taken roll,t${s.n}@example.test,T${s.n},${s.program.code},2025,A,,`,
      `faculty,Bad dept,f${s.n}@example.test,,,,,F${s.n},NOPE`,
      `student,Admin,${admin.email},A${s.n},${s.program.code},2025,A,,`,
    ].join('\n');

    const result = await importUsers(file(csv));
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' });
    const rows = !result.ok ? (result.fieldErrors?.file ?? []) : [];
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain('Row 2');
    expect(rows.join('\n')).toMatch(/Row 4.*not a section/);
    expect(rows.join('\n')).toMatch(/Row 5.*belongs to someone else/);
    expect(rows.join('\n')).toMatch(/Row 6.*no department/);
    expect(rows.join('\n')).toMatch(/Row 7.*run the workspace/);
    expect(await User.countDocuments({ email: `good${s.n}@example.test` })).toBe(0);
    expect(await memberOf(taken._id)).toMatchObject({ rollNo: `T${s.n}` });
    expect(await AuditLog.countDocuments({ action: 'member.import', 'after.rows': 7 })).toBe(0);
  });

  it('rejects a file with a missing column or no rows', async () => {
    await asAdmin();
    expect(await importUsers(file('role,name\nstudent,A'))).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await importUsers(file('role,name,email\n'))).toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});

describe('updateUserRoles', () => {
  it('changes the membership’s roles and audits the before and after', async () => {
    const admin = await asAdmin();
    const s = await setup();
    const user = await makeUser({ presets: ['teacher'], employeeId: `E${s.n}`, departmentId: s.department._id });
    const [teacher, hod] = await rolesOf(['teacher', 'hod']);
    expect(await updateUserRoles(form({ userId: String(user._id), 'roleIds[]': [teacher, hod] }))).toMatchObject({
      ok: true,
    });
    const member = await memberOf(user._id);
    expect(member?.roleIds.map(String)).toEqual([teacher, hod]);
    expect(member?.scope.departmentIds).toEqual([s.department._id]);
    expect(await AuditLog.findOne({ action: 'member.roles', entityId: user._id })).toMatchObject({
      actorId: admin._id,
      before: { roleIds: [teacher] },
      after: { roleIds: [teacher, hod] },
    });
  });

  it('needs at least one role, a batch for a student and a department for a head of department', async () => {
    await asAdmin();
    const user = await makeUser({ presets: ['support'] });
    expect(await updateUserRoles(form({ userId: String(user._id) }))).toMatchObject({ ok: false, code: 'VALIDATION' });
    for (const preset of ['student', 'hod'] as const) {
      expect(
        await updateUserRoles(form({ userId: String(user._id), 'roleIds[]': [await roleOf(preset)] })),
      ).toMatchObject({ ok: false, code: 'VALIDATION' });
    }
    expect((await memberOf(user._id))?.roleIds.map(String)).toEqual(await rolesOf(['support']));
  });

  it('keeps someone active who runs the workspace', async () => {
    const runners = await rolesOf(['owner', 'admin']);
    await Membership.updateMany({ roleIds: { $in: runners } }, { $set: { status: 'suspended' } });
    const only = await makeUser({ presets: ['admin'] });
    await signInAs(only);
    const support = [await roleOf('support')];
    expect(await updateUserRoles(form({ userId: String(only._id), 'roleIds[]': support }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    expect((await memberOf(only._id))?.roleIds.map(String)).toEqual([await roleOf('admin')]);
    const second = await makeUser({ presets: ['admin'] });
    expect(await updateUserRoles(form({ userId: String(second._id), 'roleIds[]': support }))).toMatchObject({
      ok: true,
    });
  });

  it('keeps the Owner role on its holder', async () => {
    await asAdmin();
    const owner = await makeUser({ presets: ['owner'] });
    const teacher = await roleOf('teacher');
    expect(await updateUserRoles(form({ userId: String(owner._id), 'roleIds[]': [teacher] }))).toMatchObject({
      ok: true,
    });
    expect((await memberOf(owner._id))?.roleIds.map(String)).toEqual([await roleOf('owner'), teacher]);
  });

  it('is NOT_FOUND for someone who is not a member', async () => {
    await asAdmin();
    const roleIds = await rolesOf(['support']);
    expect(await updateUserRoles(form({ userId: String(newId()), 'roleIds[]': roleIds }))).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
  });
});

describe('setUserStatus', () => {
  it('suspends someone in this workspace only, and restores them', async () => {
    await asAdmin();
    const user = await makeUser({ presets: ['support'] });
    expect(await setUserStatus(form({ userId: String(user._id), status: 'suspended' }))).toMatchObject({ ok: true });
    expect(await memberOf(user._id)).toMatchObject({ status: 'suspended' });
    // The account is untouched, but the workspace no longer lets them in.
    expect(await User.findById(user._id).lean()).toMatchObject({ status: 'active' });
    expect((await loadViewer(String(user._id), user.sessionVersion))?.workspace).toBeNull();
    expect(await setUserStatus(form({ userId: String(user._id), status: 'suspended' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    expect(await setUserStatus(form({ userId: String(user._id), status: 'active' }))).toMatchObject({ ok: true });
    expect(await AuditLog.find({ entityId: user._id, action: 'member.status' })).toHaveLength(2);
  });

  it('will not suspend the owner, or the last person who runs the workspace', async () => {
    await asAdmin();
    const owner = await makeUser({ presets: ['owner'] });
    expect(await setUserStatus(form({ userId: String(owner._id), status: 'suspended' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    await Membership.updateMany(
      { roleIds: { $in: await rolesOf(['owner', 'admin']) } },
      { $set: { status: 'suspended' } },
    );
    const only = await makeUser({ presets: ['admin'] });
    await signInAs(only);
    expect(await setUserStatus(form({ userId: String(only._id), status: 'suspended' }))).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
    expect(await memberOf(only._id)).toMatchObject({ status: 'active' });
  });
});

describe('sendResetLink', () => {
  async function queuedFor(to: string) {
    const jobs = await mailQueue().getJobs(['waiting', 'delayed', 'prioritized']);
    return jobs.map((j) => j.data).filter((d) => 'to' in d && d.to === to);
  }

  it('lets support queue a reset email for a member', async () => {
    await signInAs(await makeUser({ presets: ['support'] }));
    const user = await makeUser({ presets: ['student'], email: 'reset-me@example.test' });
    expect(await sendResetLink(form({ userId: String(user._id) }))).toMatchObject({ ok: true });
    expect(await queuedFor('reset-me@example.test')).toHaveLength(1);
  });

  it('refuses a disabled account, someone of no concern here and roles without the permission', async () => {
    const user = await makeUser({ presets: ['student'], status: 'disabled', email: 'off@example.test' });
    const outsider = await User.create({ name: 'Out', email: 'outsider@example.test', status: 'active' });
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await sendResetLink(form({ userId: String(user._id) }))).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(await sendResetLink(form({ userId: String(outsider._id) }))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await queuedFor('off@example.test')).toHaveLength(0);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await sendResetLink(form({ userId: String(user._id) }))).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});

describe('reads', () => {
  it('lists members for whoever may see people, and filters by role, status and search', async () => {
    const s = await setup();
    const student = await makeUser({
      name: 'Ipsita Quillfeather',
      email: `ipsita${s.n}@example.test`,
      rollNo: `IQ${s.n}`,
      status: 'invited',
    });
    await makeUser({ name: 'Ipsita Other', presets: ['teacher'], email: `other-ipsita${s.n}@example.test` });

    await signInAs(await makeUser({ presets: ['support'] }));
    const byName = await listUsers(1, { q: 'Quillfeather' });
    expect(byName.rows.map((r) => r.id)).toEqual([String(student._id)]);
    expect((await listUsers(1, { q: `IPSITA${s.n}@example.test` })).rows.map((r) => r.id)).toEqual([
      String(student._id),
    ]);
    expect((await listUsers(1, { q: 'Ipsita', roleId: await roleOf('teacher') })).rows).toHaveLength(1);
    expect((await listUsers(1, { q: 'Quillfeather', status: 'suspended' })).rows).toHaveLength(0);
    expect(byName.rows[0]).toMatchObject({ identifier: `IQ${s.n}`, status: 'invited', roleNames: ['Student'] });

    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(listUsers(1, {})).rejects.toMatchObject(redirectsTo('/home'));
    await expect(getUserDetail(String(student._id))).rejects.toMatchObject(redirectsTo('/home'));
  });

  it('shows a member with department, batch and enrolments, and 404s an unknown or malformed id', async () => {
    const s = await setup();
    const student = await makeUser({
      presets: ['student'],
      departmentId: s.department._id,
      programId: s.program._id,
      batchId: s.batch._id,
      section: 'A',
      rollNo: `D${s.n}`,
    });
    await signInAs(await makeUser({ presets: ['support'] }));
    expect(await getUserDetail(String(student._id))).toMatchObject({
      rollNo: `D${s.n}`,
      department: s.department.name,
      batch: s.batch.name,
      section: 'A',
      presets: ['student'],
      enrollments: [],
    });
    await expect(getUserDetail(String(newId()))).rejects.toMatchObject({ digest: NOT_FOUND });
    await expect(getUserDetail('nope')).rejects.toMatchObject({ digest: NOT_FOUND });
  });
});

describe('getUserStats', () => {
  it('counts members, students, and teachers with heads of department once each', async () => {
    await makeUser({ presets: ['teacher', 'hod'] });
    await makeUser({ presets: ['student'], status: 'invited' });
    await signInAs(await makeUser({ presets: ['support'] }));
    expect(await getUserStats()).toEqual({
      total: await Membership.countDocuments(),
      students: await Membership.countDocuments({ roleIds: await roleOf('student') }),
      staff: await Membership.countDocuments({ roleIds: { $in: await rolesOf(['teacher', 'hod']) } }),
    });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getUserStats()).rejects.toMatchObject(redirectsTo('/home'));
  });
});

describe('listUsers ranking', () => {
  it('puts the closest match first when a search shares a word with many people', async () => {
    for (let i = 1; i <= 12; i++) await makeUser({ name: `Rankcheck ${String(i).padStart(2, '0')}` });
    await signInAs(await makeUser({ presets: ['admin'] }));
    const { rows, total } = await listUsers(1, { q: 'Rankcheck 07' });
    expect(total).toBeGreaterThanOrEqual(12);
    expect(rows[0]?.name).toBe('Rankcheck 07');
  });
});

// M14 (ROL-01), M19: a dean needs a school, which becomes the scope of the membership.
describe('deans', () => {
  it('needs a school to make someone a dean, scopes to it, audits it, and clears it with the role', async () => {
    const admin = await asAdmin();
    const school = await School.create({ code: `S${newId().toHexString().slice(-6)}`, name: 'School' });
    const user = await makeUser({ presets: ['teacher'] });
    const [teacher, dean] = await rolesOf(['teacher', 'dean']);
    const set = (roleIds: string[], schoolId?: string) =>
      updateUserRoles(form({ userId: String(user._id), 'roleIds[]': roleIds, ...(schoolId ? { schoolId } : {}) }));
    expect(await set([teacher, dean])).toMatchObject({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { schoolId: [expect.any(String)] },
    });
    expect(await set([teacher, dean], String(newId()))).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await set([teacher, dean], String(school._id))).toMatchObject({ ok: true });
    expect((await memberOf(user._id))?.scope.schoolIds).toEqual([school._id]);
    expect(await AuditLog.findOne({ action: 'member.roles', entityId: user._id }).sort({ _id: -1 })).toMatchObject({
      actorId: admin._id,
      after: { roleIds: [teacher, dean], scope: { schoolIds: [String(school._id)] } },
    });
    // Keeping the role keeps the school without choosing it again; dropping the role drops it.
    expect(await set([dean])).toMatchObject({ ok: true });
    expect((await memberOf(user._id))?.scope.schoolIds).toEqual([school._id]);
    expect(await set([teacher])).toMatchObject({ ok: true });
    expect((await memberOf(user._id))?.scope.schoolIds).toEqual([]);
  });
});
