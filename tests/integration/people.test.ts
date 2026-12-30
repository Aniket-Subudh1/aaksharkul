import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMembers,
  changeMemberDetails,
  changeMemberRoles,
  importMembers,
  removeMember,
  sendMemberReset,
  setJoining,
  setMemberStatus,
  transferOwnership,
} from '@/app/(app)/people/actions';
import { deleteRole, saveRole } from '@/app/(app)/people/roles/actions';
import { hashPassword } from '@/lib/auth/password';
import { setWorkspace } from '@/lib/auth/session';
import { getMember, givableRoles, listMembers } from '@/lib/data/people';
import { listRoles } from '@/lib/data/roles';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Department } from '@/lib/models/department';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { School } from '@/lib/models/school';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import type { PresetKey } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import { form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M19 T8 (J2, J4, J5, WSP-14): People and Roles. Nobody gives, changes or takes away more than they hold.

const FORBIDDEN = { ok: false, code: 'FORBIDDEN' };
let seq = 0;
const email = (tag: string) => `${tag}.${++seq}.${Date.now()}@example.test`;
const roleOf = async (preset: PresetKey) => String((await Role.findOne({ preset }, { _id: 1 }).lean())?._id);
const csv = (text: string) => new File([text], 'people.csv', { type: 'text/csv' });

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership, Role].map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await mailQueue().close();
});

describe('adding people (J2)', () => {
  it('invites new e-mails, adds accounts already on the platform, and leaves members as they are', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const knownEmail = email('known');
    await User.create({ name: 'Known Person', email: knownEmail, status: 'active' });
    const member = await makeUser();
    const fresh = email('fresh');
    await signInAs(admin);
    const added = await addMembers(
      form({
        emails: `${fresh}\n${knownEmail}\n${member.email}\n${fresh.toUpperCase()}`,
        roleId: await roleOf('teacher'),
      }),
    );
    expect(added).toEqual({
      ok: true,
      data: { message: '2 people added. 1 already had an account. 1 person was here already.' },
    });
    expect(await User.findOne({ email: fresh }, { status: 1, name: 1 }).lean()).toMatchObject({
      status: 'invited',
      name: fresh.slice(0, fresh.indexOf('@')),
    });
    const teacher = await roleOf('teacher');
    expect(await Membership.countDocuments({ email: { $in: [fresh, knownEmail] }, roleIds: teacher })).toBe(2);
    expect(await AuditLog.countDocuments({ action: 'member.add', actorId: String(admin._id) })).toBe(2);
    const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    expect(jobs.some((j) => j.name === 'fanout' && 'userIds' in j.data && j.data.userIds.length === 2)).toBe(true);
  });

  it('names the first line that is not an e-mail, and takes at most 50', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const roleId = await roleOf('student');
    expect(await addMembers(form({ emails: 'a@example.test\nravi@', roleId }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { emails: ["Line 2: 'ravi@' is not an e-mail address."] },
    });
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@example.test`).join('\n');
    expect(await addMembers(form({ emails: many, roleId }))).toMatchObject({
      fieldErrors: { emails: ['Add up to 50 at a time, or import a file.'] },
    });
  });

  it('lets a Front desk add students, never a Teacher, and nobody the Owner', async () => {
    const desk = await makeUser({ presets: ['frontdesk'] });
    await signInAs(desk);
    expect(await addMembers(form({ emails: email('kid'), roleId: await roleOf('student') }))).toMatchObject({
      ok: true,
    });
    expect(await addMembers(form({ emails: email('t'), roleId: await roleOf('teacher') }))).toMatchObject(FORBIDDEN);
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await addMembers(form({ emails: email('o'), roleId: await roleOf('owner') }))).toMatchObject(FORBIDDEN);
  });

  it('never adds a Dean or a Head of department without their part of the workspace', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const who = email('dean');
    expect(await addMembers(form({ emails: who, roleId: await roleOf('dean') }))).toMatchObject({
      fieldErrors: { roleId: [expect.stringMatching(/then give this one in Edit roles/)] },
    });
    expect(await importMembers(form({ file: csv(`email,role\n${who},Head of department\n`) }))).toMatchObject({
      fieldErrors: { file: [expect.stringMatching(/^Row 2: 'Head of department': /)] },
    });
    expect(await User.exists({ email: who })).toBeNull();
  });

  it('offers in its modals only the roles the viewer may give', async () => {
    await signInAs(await makeUser({ presets: ['frontdesk'] }));
    const names = (await givableRoles()).map((r) => r.preset);
    expect(names).toContain('student');
    expect(names).toContain('assistant');
    expect(names).not.toContain('teacher');
    expect(names).not.toContain('owner');
  });
});

describe('the day’s invitations (§11)', () => {
  it('refuses a list that goes over the limit whole, and does not count it', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const small = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Small class',
    );
    await signInAs(owner);
    await setWorkspace(small.id);
    const roleId = await withWorkspace(small.id, () => roleOf('student'));
    const add = (n: number) =>
      addMembers(form({ emails: Array.from({ length: n }, () => email('cap')).join('\n'), roleId }));
    expect(await add(50)).toMatchObject({ ok: true });
    expect(await add(45)).toMatchObject({ ok: true });
    expect(await add(6)).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'A workspace can invite 100 people a day. Add fewer, or go on tomorrow.',
    });
    expect(await add(5)).toMatchObject({ ok: true });
  });
});

describe('importing people (J2 step 4)', () => {
  it('adds every row, Student when the role is empty, matching role names in any case', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    await signInAs(admin);
    const [a, b] = [email('imp'), email('imp')];
    const done = await importMembers(form({ file: csv(`email,name,role\n${a},Meera Das,\n${b},Ravi,teacher\n`) }));
    expect(done).toEqual({ ok: true, data: { message: '2 people added.' } });
    const first = await Membership.findOne({ email: a }, { roleIds: 1, name: 1 }).lean();
    expect(first?.name).toBe('Meera Das');
    expect(first?.roleIds.map(String)).toEqual([await roleOf('student')]);
    expect(String((await Membership.findOne({ email: b }, { roleIds: 1 }).lean())?.roleIds[0])).toBe(
      await roleOf('teacher'),
    );
    expect(await AuditLog.exists({ action: 'member.import', actorId: String(admin._id) })).not.toBeNull();
  });

  it('saves nothing when a row names a role this workspace does not have', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const good = email('ok');
    expect(
      await importMembers(form({ file: csv(`email,role\n${good},Student\nx@example.test,tacher\n`) })),
    ).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { file: [expect.stringMatching(/^Row 3: 'tacher' is not a role here\. Roles: Admin, /)] },
    });
    expect(await User.exists({ email: good })).toBeNull();
  });
});

describe('changing a person (J5, WSP-14)', () => {
  it('changes roles, scoping a Head of department to their department, and audits before and after', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const person = await makeUser({ presets: ['teacher'] });
    const department = await Department.create({ code: `D${++seq}`, name: 'Physics' });
    await signInAs(admin);
    const roles = [await roleOf('teacher'), await roleOf('hod')];
    expect(
      await changeMemberRoles(form({ memberId: String(person._id), 'roleIds[]': roles, 'departmentIds[]': [] })),
    ).toMatchObject({ fieldErrors: { 'departmentIds[]': ['Choose their department.'] } });
    expect(
      await changeMemberRoles(
        form({ memberId: String(person._id), 'roleIds[]': roles, 'departmentIds[]': [String(department._id)] }),
      ),
    ).toEqual({ ok: true, data: undefined });
    const member = await Membership.findOne({ userId: person._id }, { roleIds: 1, scope: 1 }).lean();
    expect(member?.roleIds.map(String).sort()).toEqual([...roles].sort());
    expect(member?.scope.departmentIds.map(String)).toEqual([String(department._id)]);
    expect(await AuditLog.exists({ action: 'member.roles', entityId: String(person._id) })).not.toBeNull();
  });

  it('refuses to change oneself, the Owner, or someone who holds more', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const owner = await makeUser({ presets: ['owner'] });
    await signInAs(admin);
    const roleIds = [await roleOf('teacher')];
    expect(await changeMemberRoles(form({ memberId: String(admin._id), 'roleIds[]': roleIds }))).toMatchObject(
      FORBIDDEN,
    );
    expect(await changeMemberRoles(form({ memberId: String(owner._id), 'roleIds[]': roleIds }))).toMatchObject(
      FORBIDDEN,
    );
    const desk = await makeUser({ presets: ['frontdesk'] });
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(desk);
    expect(await setMemberStatus(form({ memberId: String(teacher._id), status: 'suspended' }))).toMatchObject({
      code: 'FORBIDDEN',
      message: `Only someone with the same permissions can change ${teacher.name}.`,
    });
    expect((await getMember(String(teacher._id)))?.changeable).toBe(false);
  });

  it('keeps a custom role with store.payouts for the Owner to give', async () => {
    const payouts = await Role.create({
      name: `Payouts ${++seq}`,
      description: 'x',
      permissions: ['store.payouts'],
      createdBy: newId(),
    });
    const target = await makeUser();
    await signInAs(await makeUser({ presets: ['admin'] }));
    const change = () => changeMemberRoles(form({ memberId: String(target._id), 'roleIds[]': [String(payouts._id)] }));
    expect(await change()).toMatchObject(FORBIDDEN);
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await change()).toMatchObject({ ok: true });
  });

  it('keeps identifiers unique, suspends and restores, and removes with their enrolments dropped', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const [one, two] = [await makeUser({ rollNo: `R${++seq}` }), await makeUser()];
    await signInAs(admin);
    expect(
      await changeMemberDetails(form({ memberId: String(two._id), rollNo: (one.rollNo ?? '').toLowerCase() })),
    ).toMatchObject({ fieldErrors: { rollNo: [`This roll number is already ${one.name}'s.`] } });
    expect(await setMemberStatus(form({ memberId: String(two._id), status: 'suspended' }))).toMatchObject({ ok: true });
    expect((await Membership.findOne({ userId: two._id }, { status: 1 }).lean())?.status).toBe('suspended');
    expect(await setMemberStatus(form({ memberId: String(two._id), status: 'active' }))).toMatchObject({ ok: true });
    await Enrollment.create({ offeringId: newId(), studentId: two._id, status: 'active' });
    expect(await removeMember(form({ memberId: String(two._id) }))).toMatchObject({ ok: true });
    expect(await Membership.exists({ userId: two._id })).toBeNull();
    expect((await Enrollment.findOne({ studentId: two._id }, { status: 1 }).lean())?.status).toBe('dropped');
    expect(await AuditLog.exists({ action: 'member.remove', entityId: String(two._id) })).not.toBeNull();
  });

  it('sends a reset link three times an hour at most', async () => {
    const support = await makeUser({ presets: ['support'] });
    const person = await makeUser();
    await signInAs(support);
    for (let i = 0; i < 3; i++)
      expect(await sendMemberReset(form({ memberId: String(person._id) }))).toMatchObject({ ok: true });
    expect(await sendMemberReset(form({ memberId: String(person._id) }))).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('hands the workspace over with the owner’s password; the owner becomes an Admin', async () => {
    const owner = await makeUser({ presets: ['owner'], passwordHash: await hashPassword('correct horse 1') });
    const next = await makeUser({ presets: ['teacher'] });
    await signInAs(owner);
    const give = (password: string) => transferOwnership(form({ memberId: String(next._id), password }));
    expect(await give('wrong password!')).toMatchObject({ fieldErrors: { password: ['That is not your password.'] } });
    expect(await give('correct horse 1')).toMatchObject({ ok: true });
    const [ownerRole, adminRole] = [await roleOf('owner'), await roleOf('admin')];
    expect((await Membership.findOne({ userId: owner._id }, { roleIds: 1 }).lean())?.roleIds.map(String)).toEqual([
      adminRole,
    ]);
    expect((await Membership.findOne({ userId: next._id }, { roleIds: 1 }).lean())?.roleIds.map(String)).toContain(
      ownerRole,
    );
    expect(String((await Workspace.findById(TEST_WORKSPACE_ID, { ownerId: 1 }).lean())?.ownerId)).toBe(
      String(next._id),
    );
    // Back as it was, for the other tests.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { ownerId: TEST_WORKSPACE_ID } });
  });

  it('lets whoever runs the workspace choose who may join at its address', async () => {
    await signInAs(await makeUser({ presets: ['frontdesk'] }));
    expect(await setJoining(form({ joining: 'added' }))).toMatchObject({ ok: false });
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(await setJoining(form({ joining: 'added' }))).toEqual({ ok: true, data: undefined });
    expect((await Workspace.findById(TEST_WORKSPACE_ID, { joining: 1 }).lean())?.joining).toBe('added');
    await setJoining(form({ joining: 'anyone' }));
  });
});

describe('the reads', () => {
  it('lists people a page at a time, by role and by a word, and shows one with what the viewer may do', async () => {
    const person = await makeUser({ name: `Zebra Kowalski ${++seq}`, presets: ['assistant'] });
    await signInAs(await makeUser({ presets: ['admin'] }));
    const byRole = await listMembers({ roleId: await roleOf('assistant'), page: 1 });
    expect(byRole.rows.map((r) => r.id)).toContain(String(person._id));
    const byWord = await listMembers({ q: 'Kowalski', page: 1 });
    expect(byWord.rows[0]).toMatchObject({ id: String(person._id), roleNames: ['Assistant'], status: 'active' });
    expect(await getMember(String(person._id))).toMatchObject({
      changeable: true,
      self: false,
      roleNames: ['Assistant'],
    });
    expect(await getMember(String(newId()))).toBeNull();
    expect(await getMember('not-an-id')).toBeNull();
  });

  it('lists the roles, presets first, with how many hold each', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const roles = await listRoles();
    expect(roles.slice(0, 3).map((r) => r.preset)).toEqual(['owner', 'admin', 'teacher']);
    expect(roles.find((r) => r.preset === 'frontdesk')).toMatchObject({ name: 'Front desk' });
    const admins = roles.find((r) => r.preset === 'admin');
    expect(admins?.people).toBe(await Membership.countDocuments({ roleIds: admins?.id }));
  });
});

describe('roles (J4)', () => {
  it('makes a role from a preset, with permissions only of parts that are on, and no more than the maker holds', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    await signInAs(admin);
    const make = (name: string, permissions: string[]) =>
      saveRole(form({ basedOn: 'teacher', name, description: 'Looks after the sales', 'permissions[]': permissions }));
    const made = await make(`Accounts ${++seq}`, ['members.view', 'courses.create']);
    expect(made).toMatchObject({ ok: true, data: { roleId: expect.any(String) } });
    // Where the store is off, its permissions cannot be given.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'store' } });
    const sales = await make(`Sales ${++seq}`, ['store.sales']);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'store' } });
    expect(sales).toMatchObject({ code: 'VALIDATION' });
    expect(await make(`Sales ${++seq}`, ['store.sales'])).toMatchObject({ ok: true });
    const name = `Same ${++seq}`;
    await make(name, []);
    expect(await make(name.toUpperCase(), [])).toMatchObject({
      fieldErrors: { name: [expect.stringMatching(/already has a role/)] },
    });
    const preset = await roleOf('teacher');
    expect(
      await saveRole(
        form({ roleId: preset, basedOn: 'teacher', name: 'Teacher', description: 'x', 'permissions[]': [] }),
      ),
    ).toMatchObject(FORBIDDEN);
  });

  it('refuses someone who keeps roles a role that can do more than they can', async () => {
    const keeper = await Role.create({
      name: `Keeper ${++seq}`,
      description: 'x',
      permissions: ['roles.manage'],
      createdBy: newId(),
    });
    const person = await makeUser();
    await Membership.updateOne({ userId: person._id }, { $set: { roleIds: [keeper._id] } });
    await signInAs(person);
    expect(
      await saveRole(
        form({ basedOn: 'support', name: `Desk ${++seq}`, description: 'x', 'permissions[]': ['members.manage'] }),
      ),
    ).toMatchObject(FORBIDDEN);
  });

  it('deletes a role only while nobody holds it', async () => {
    await signInAs(await makeUser({ presets: ['admin'] }));
    const role = await Role.create({ name: `Held ${++seq}`, description: 'x', permissions: [], createdBy: newId() });
    const holder = await makeUser();
    await Membership.updateOne({ userId: holder._id }, { $push: { roleIds: role._id } });
    expect(await deleteRole(form({ roleId: String(role._id) }))).toMatchObject({
      code: 'CONFLICT',
      message: '1 person has this role. Give them another role first.',
    });
    await Membership.updateOne({ userId: holder._id }, { $pull: { roleIds: role._id } });
    expect(await deleteRole(form({ roleId: String(role._id) }))).toEqual({ ok: true, data: undefined });
    expect(await deleteRole(form({ roleId: await roleOf('student') }))).toMatchObject(FORBIDDEN);
  });

  it('stops at 20 roles of its own', async () => {
    const before = await Role.countDocuments({ preset: { $exists: false } });
    await Role.insertMany(
      Array.from({ length: Math.max(0, 20 - before) }, (_, i) => ({
        name: `Filler ${seq}-${i}`,
        description: 'x',
        permissions: [],
        createdBy: newId(),
      })),
    );
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(
      await saveRole(form({ basedOn: 'student', name: `One more ${++seq}`, description: 'x', 'permissions[]': [] })),
    ).toMatchObject({ code: 'CONFLICT', message: 'A workspace can have 20 roles of its own.' });
    await Role.deleteMany({ name: /^Filler / });
  });
});

describe('schools in scope', () => {
  it('is a school the dean is limited to', async () => {
    const school = await School.create({ code: `S${++seq}`, name: 'Science' });
    const person = await makeUser({ presets: ['teacher'] });
    await signInAs(await makeUser({ presets: ['admin'] }));
    expect(
      await changeMemberRoles(
        form({
          memberId: String(person._id),
          'roleIds[]': [await roleOf('dean')],
          'schoolIds[]': [String(school._id)],
        }),
      ),
    ).toMatchObject({ ok: true });
    expect((await getMember(String(person._id)))?.schools).toEqual([{ id: String(school._id), name: 'Science' }]);
  });
});
