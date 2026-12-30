import { Types } from 'mongoose';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmDevice, login } from '@/app/(auth)/actions';
import { keepWorkspace } from '@/app/(auth)/keep/actions';
import { changeMemberRoles, setJoining, transferOwnership } from '@/app/(app)/people/actions';
import {
  platformAskTransfer,
  platformCancelTransfer,
  platformCompleteTransfer,
  platformCreateWorkspace,
  platformEnter,
  platformLeave,
  platformRestore,
  platformRetryJob,
  platformSetKind,
  platformSetModules,
  platformSuspend,
} from '@/app/(platform)/platform/actions';
import { pendingKeep } from '@/lib/auth/keep';
import { hashPassword } from '@/lib/auth/password';
import {
  ENTRY_MS,
  getViewer,
  loadViewer,
  requirePlatform,
  requireViewer,
  session,
  setWorkspace,
  signIn,
} from '@/lib/auth/session';
import { listAudit } from '@/lib/data/audit';
import { allVideoBytes, getWorkspace, listWorkspaces, queueHealth } from '@/lib/data/platform';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { Upload } from '@/lib/models/upload';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, forEachWorkspace, mailQueue, mediaQueue, syncQueue } from '@/lib/queue';
import { PERMISSION_KEYS, PERMISSIONS, type PresetKey } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import { enroll, form, makeOffering, makeUser, newId, signInAs } from '../factories';
import { browser, switchBrowser } from '../next-request';

// M19 T9 (WSP-09, WSP-10, WSP-18; J8): the superadmin's console, their visits, and passing a workspace on.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const DAY = 24 * 3_600_000;
let seq = 0;
const nextEmail = () => `customer${++seq}.${Date.now()}@example.test`;

beforeAll(async () => {
  await db();
  await Promise.all([User, Workspace, Membership, AuditLog].map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await Promise.all([mailQueue(), computeQueue(), mediaQueue(), syncQueue()].map((q) => q.close()));
});

async function makeSuperadmin() {
  const user = await makeUser({ presets: ['teacher'] });
  await User.updateOne({ _id: user._id }, { $set: { platformRoles: ['superadmin'] } });
  return user;
}
async function makeSchool(name = `School ${++seq}`, kind: 'individual' | 'institute' | 'university' = 'individual') {
  const owner = await makeUser({ presets: ['student'] });
  const { id, slug } = await createWorkspaceFor(
    { id: String(owner._id), name: owner.name, email: owner.email },
    name,
    kind,
  );
  return { id, slug, name, owner };
}
const addTo = (workspaceId: string, person: Awaited<ReturnType<typeof makeUser>>, preset: PresetKey) =>
  withWorkspace(workspaceId, async () => {
    const role = await Role.findOne({ preset }, { _id: 1 }).lean();
    await Membership.create({
      userId: person._id,
      name: person.name,
      email: person.email,
      roleIds: role ? [role._id] : [],
      addedBy: person._id,
    });
  });
async function mailsTo(to: string) {
  const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
  return jobs.flatMap((j) => ('to' in j.data && j.data.to === to ? [j.data] : []));
}
const logOf = (workspaceId: string, action: string) =>
  AuditLog.findOne({ workspaceId, action }).sort({ at: -1 }).lean();

describe('the console is the superadmin’s alone', () => {
  it('finds nothing and changes nothing for anyone else, an Owner included', async () => {
    const school = await makeSchool();
    await signInAs(await makeUser({ presets: ['owner'] }));
    await expect(requirePlatform()).rejects.toMatchObject(NOT_FOUND);
    await expect(listWorkspaces({ page: 1 })).rejects.toMatchObject(NOT_FOUND);
    await expect(getWorkspace(school.id)).rejects.toMatchObject(NOT_FOUND);
    await expect(queueHealth()).rejects.toMatchObject(NOT_FOUND);
    await expect(allVideoBytes()).rejects.toMatchObject(NOT_FOUND);
    const ref = { workspaceId: school.id, reason: 'just looking' };
    for (const tried of [
      platformEnter(form(ref)),
      platformSuspend(form(ref)),
      platformRestore(form(ref)),
      platformSetKind(form({ ...ref, kind: 'university' })),
      platformSetModules(form(ref)),
      platformAskTransfer(form({ ...ref, email: nextEmail() })),
      platformCreateWorkspace(form({ name: 'Mine now', kind: 'individual', ownerEmail: nextEmail() })),
      platformRetryJob(form({ queue: 'mail', jobId: 'x' })),
    ]) {
      expect(await tried).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect((await Workspace.findById(school.id).lean())?.status).toBe('active');
  });

  it('is nobody’s at a workspace’s address or in the app', async () => {
    const admin = await makeSuperadmin();
    const school = await makeSchool();
    await addTo(school.id, admin, 'student');
    const id = String(admin._id);
    expect((await loadViewer(id, admin.sessionVersion))?.platformRoles).toEqual(['superadmin']);
    expect((await loadViewer(id, admin.sessionVersion, { slug: school.slug }))?.platformRoles).toEqual([]);
    expect((await loadViewer(id, admin.sessionVersion, { learner: true }))?.platformRoles).toEqual([]);
  });
});

describe('workspaces (J8 steps 1 to 3)', () => {
  it('lists them newest first, by a word, an address, a kind and a status, with how many are in each', async () => {
    const word = `Zephyr${Date.now()}`;
    const one = await makeSchool(`${word} Maths`, 'institute');
    const two = await makeSchool(`${word} Physics`);
    await addTo(two.id, await makeUser(), 'student');
    await withWorkspace(two.id, () => enroll(newId(), newId()));
    await signInAs(await makeSuperadmin());
    await platformSuspend(form({ workspaceId: one.id, reason: 'unpaid', students: 'refund' }));
    const found = await listWorkspaces({ q: word, page: 1 });
    expect(found.total).toBe(2);
    expect(found.rows.map((w) => [w.name, w.kind, w.status, w.members, w.courses])).toEqual([
      [`${word} Physics`, 'individual', 'active', 2, 0],
      [`${word} Maths`, 'institute', 'suspended', 1, 0],
    ]);
    expect((await listWorkspaces({ q: two.slug, page: 1 })).rows.map((w) => w.id)).toContain(two.id);
    expect((await listWorkspaces({ q: word, kind: 'institute', page: 1 })).rows.map((w) => w.id)).toEqual([one.id]);
    expect((await listWorkspaces({ q: word, status: 'active', page: 1 })).rows.map((w) => w.id)).toEqual([two.id]);
    expect(await getWorkspace(one.id)).toMatchObject({
      suspendedReason: 'unpaid',
      owner: { name: one.owner.name, email: one.owner.email },
      transfer: null,
    });
    expect(await getWorkspace('nonsense')).toBeNull();
  });

  // M22b (VID-14)
  it('says what a workspace’s videos take, as sent and as watched, and what all of them do', async () => {
    const [one, two] = [await makeSchool(), await makeSchool()];
    await signInAs(await makeSuperadmin());
    const before = await allVideoBytes();
    const sent = (size: number, wholeAt: Date | null) =>
      Upload.create({
        ...{ key: `${newId()}.mp4`, offeringId: newId(), userId: newId(), mark: String(newId()), size, wholeAt },
        ...{ fileName: 'Lecture.mp4', contentType: 'video/mp4', startedAt: new Date() },
      });
    await withWorkspace(one.id, async () => {
      await sent(1_500_000_000, new Date());
      // Still on its way: the store has only part of it.
      await sent(9_000_000_000, null);
      await VideoPackage.create({
        ...{ fileKey: 'a.mp4', ladder: 'v1', prefix: 'a-hls-v1/', master: '#EXTM3U', rungs: [], bytes: 200_000_000 },
      });
    });
    await withWorkspace(two.id, () => sent(300_000_000, new Date()));
    expect((await getWorkspace(one.id))?.videoBytes).toBe(1_700_000_000);
    expect((await getWorkspace(two.id))?.videoBytes).toBe(300_000_000);
    expect((await getWorkspace((await makeSchool()).id))?.videoBytes).toBe(0);
    expect((await allVideoBytes()) - before).toBe(2_000_000_000);
  });

  it('makes one for a customer, whose owner is invited', async () => {
    const admin = await makeSuperadmin();
    await signInAs(admin);
    const ownerEmail = nextEmail();
    const name = `Riverside ${Date.now()}`;
    expect(await platformCreateWorkspace(form({ name, kind: 'university', ownerEmail }))).toMatchObject({
      ok: true,
      data: { message: `${name} is ready. ${ownerEmail} was invited as its owner.` },
    });
    const made = await Workspace.findOne({ name }).lean();
    const owner = await User.findOne({ email: ownerEmail }).lean();
    expect(made).toMatchObject({ kind: 'university', joining: 'added', ownerId: owner?._id, createdBy: admin._id });
    expect(owner?.status).toBe('invited');
    const id = String(made?._id);
    expect(await withWorkspace(id, () => Membership.countDocuments({ userId: owner?._id }))).toBe(1);
    expect(await withWorkspace(id, () => Membership.countDocuments({ userId: admin._id }))).toBe(0);
    expect(await logOf(id, 'workspace.create')).toMatchObject({ support: true, actorId: admin._id });
    const jobs = await mailQueue().getJobs(['waiting', 'prioritized']);
    expect(jobs.some((j) => j.name === 'fanout' && 'workspaceId' in j.data && j.data.workspaceId === id)).toBe(true);
  });

  it('changes the kind with its starting modules and roles, then single modules; the workspace part stays', async () => {
    const school = await makeSchool();
    await signInAs(await makeSuperadmin());
    const ref = { workspaceId: school.id };
    expect(await platformSetKind(form({ ...ref, kind: 'individual' }))).toMatchObject({ code: 'CONFLICT' });
    expect(await platformSetKind(form({ ...ref, kind: 'university' }))).toMatchObject({ ok: true });
    expect(await Workspace.findById(school.id).lean()).toMatchObject({
      kind: 'university',
      // M20: courses are a module of their own; live classes are in no starting set (D27).
      modules: ['core', 'courses', 'assessments', 'tests', 'batches', 'structure'],
      joining: 'added',
    });
    const presets = await withWorkspace(school.id, async () =>
      (await Role.find({}, { preset: 1 }).lean()).map((r) => r.preset),
    );
    expect(presets).toContain('dean');
    expect(new Set(presets).size).toBe(presets.length);
    expect(await platformSetModules(form({ ...ref, 'modules[]': ['tests', 'store'] }))).toMatchObject({ ok: true });
    expect((await Workspace.findById(school.id).lean())?.modules).toEqual(['core', 'tests', 'store']);
    expect(await platformSetModules(form(ref))).toMatchObject({ ok: true });
    expect((await Workspace.findById(school.id).lean())?.modules).toEqual(['core']);
    expect(await logOf(school.id, 'workspace.kind')).toMatchObject({ before: { kind: 'individual' } });
  });

  it('turns on nothing that reads a whole class while a run holds more than a thousand (M23)', async () => {
    const school = await makeSchool('A Big Institute', 'institute');
    const run = await withWorkspace(school.id, async () => {
      const made = await makeOffering({ title: 'Physics 2027' });
      await Enrollment.insertMany(
        Array.from({ length: 1_001 }, () => ({ offeringId: made._id, studentId: newId(), status: 'dropped' })),
      );
      return made;
    });
    await signInAs(await makeSuperadmin());
    const ref = { workspaceId: school.id };
    const before = (await Workspace.findById(school.id).lean())?.modules;
    expect(await platformSetModules(form({ ...ref, 'modules[]': ['courses', 'live', 'engagement'] }))).toMatchObject({
      code: 'CONFLICT',
      message: 'Physics 2027 has 1,001 students. Engagement and Live classes take at most 1,000 in a batch.',
    });
    expect(await platformSetKind(form({ ...ref, kind: 'university' }))).toMatchObject({
      code: 'CONFLICT',
      message: 'Physics 2027 has 1,001 students. Academic structure takes at most 1,000 in a batch.',
    });
    expect((await Workspace.findById(school.id).lean())?.modules).toEqual(before);
    // Without courses none of them has effect, and one student fewer is few enough.
    expect(await platformSetModules(form({ ...ref, 'modules[]': ['courses', 'tests'] }))).toMatchObject({ ok: true });
    await withWorkspace(school.id, () => Enrollment.deleteOne({ offeringId: run._id }));
    expect(await platformSetModules(form({ ...ref, 'modules[]': ['courses', 'live'] }))).toMatchObject({ ok: true });
  });

  it('suspends with a reason: its members are told, the sweeps pass it by, and restoring undoes it', async () => {
    const school = await makeSchool('Closed For Now');
    const admin = await makeSuperadmin();
    await signInAs(admin);
    const ref = { workspaceId: school.id };
    expect(await platformSuspend(form({ ...ref, reason: '' }))).toMatchObject({
      fieldErrors: { reason: ['Say why, in a few words.'] },
    });
    expect(await platformSuspend(form({ ...ref, reason: 'Sends spam', students: 'refund' }))).toMatchObject({
      ok: true,
    });
    expect(await platformSuspend(form({ ...ref, reason: 'again', students: 'refund' }))).toMatchObject({
      code: 'CONFLICT',
    });
    const owner = await loadViewer(String(school.owner._id), school.owner.sessionVersion, { ws: school.id });
    expect(owner).toMatchObject({ workspace: null, suspended: { name: 'Closed For Now' } });
    expect(await loadViewer(String(school.owner._id), school.owner.sessionVersion, { slug: school.slug })).toBeNull();
    const swept: string[] = [];
    await forEachWorkspace('activityDay', async (id) => swept.push(id));
    expect(swept).not.toContain(school.id);
    expect(await platformRestore(form(ref))).toMatchObject({ ok: true });
    expect(await Workspace.findById(school.id).lean()).not.toHaveProperty('suspendedReason');
    expect(
      (await loadViewer(String(school.owner._id), school.owner.sessionVersion, { ws: school.id }))?.workspace?.id,
    ).toBe(school.id);
  });
});

describe('a visit (WSP-10)', () => {
  it('opens with a reason, gives every permission, and marks every change with the visit', async () => {
    const school = await makeSchool();
    const teacher = await makeUser();
    await addTo(school.id, teacher, 'teacher');
    const admin = await makeSuperadmin();
    await signInAs(admin);
    expect(await platformEnter(form({ workspaceId: school.id, reason: ' ' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await platformEnter(form({ workspaceId: school.id, reason: 'Asked to look' }))).toEqual({
      ok: true,
      data: { next: '/home' },
    });
    const viewer = await getViewer();
    const modules = new Set((await Workspace.findById(school.id).lean())?.modules);
    expect(viewer?.workspace?.id).toBe(school.id);
    expect(viewer?.permissions).toEqual(
      new Set(PERMISSION_KEYS.filter((p) => PERMISSIONS[p].module === 'core' || modules.has(PERMISSIONS[p].module))),
    );
    const entered = await logOf(school.id, 'workspace.enter');
    expect(entered).toMatchObject({ reason: 'Asked to look', support: true, actorId: admin._id });
    expect(viewer?.entry?.id).toBe(String(entered?._id));

    // What its owner can do: settings, and people who hold anything but the Owner's role.
    expect(await setJoining(form({ joining: 'added' }))).toMatchObject({ ok: true });
    expect(await logOf(school.id, 'workspace.joining')).toMatchObject({ entryId: entered?._id, support: true });
    const roleId = await withWorkspace(school.id, async () =>
      String((await Role.findOne({ preset: 'admin' }, { _id: 1 }).lean())?._id),
    );
    expect(await changeMemberRoles(form({ memberId: String(teacher._id), 'roleIds[]': [roleId] }))).toMatchObject({
      ok: true,
    });
    expect(await changeMemberRoles(form({ memberId: String(school.owner._id), 'roleIds[]': [roleId] }))).toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(await transferOwnership(form({ memberId: String(teacher._id), password: 'anything' }))).toMatchObject({
      code: 'FORBIDDEN',
    });

    // The workspace sees the platform's support, never whose account it was.
    const { rows } = await withWorkspace(school.id, () => listAudit(1, {}));
    expect(new Set(rows.filter((r) => r.action !== 'workspace.create').map((r) => r.actor))).toEqual(
      new Set(['Platform support']),
    );

    await expect(platformLeave(form({}))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;\w+;\/platform;/),
    });
    expect(await logOf(school.id, 'workspace.leave')).toMatchObject({ entryId: entered?._id });
    expect((await getViewer())?.entry).toBeUndefined();
    expect((await getViewer())?.workspace?.id).not.toBe(school.id);
  });

  it('tells someone whose workspace was suspended, and never for one they were not working in', async () => {
    const [closed, open] = [await makeSchool('Shut Shop'), await makeSchool('Open Shop')];
    await addTo(open.id, closed.owner, 'teacher');
    await signInAs(await makeSuperadmin());
    await platformSuspend(form({ workspaceId: closed.id, reason: 'unpaid', students: 'refund' }));
    const load = (ws?: string) => loadViewer(String(closed.owner._id), closed.owner.sessionVersion, { ws });
    expect(await load(closed.id)).toMatchObject({ workspace: null, suspended: { name: 'Shut Shop' } });
    await withWorkspace(closed.id, () =>
      Membership.updateOne({ userId: closed.owner._id }, { $set: { lastUsedAt: new Date(Date.now() + 1000) } }),
    );
    expect((await load())?.workspace?.name).toBe('Open Shop');
  });

  it('ends after an hour, with the role, and never opens for someone who only copies the cookie', async () => {
    const school = await makeSchool();
    const admin = await makeSuperadmin();
    await signInAs(admin);
    await platformEnter(form({ workspaceId: school.id, reason: 'Asked to look' }));
    const { entry } = await session();
    if (!entry) throw new Error('no visit');
    const load = (over: Partial<typeof entry>, ws = school.id) =>
      loadViewer(String(admin._id), admin.sessionVersion, { ws, entry: { ...entry, ...over } });
    expect((await load({}))?.entry?.id).toBe(entry.id);
    expect((await load({ at: Date.now() - ENTRY_MS - 1 }))?.workspace?.id).not.toBe(school.id);
    // A visit is to one workspace.
    const other = await makeSchool();
    expect((await load({}, other.id))?.entry).toBeUndefined();
    await User.updateOne({ _id: admin._id }, { $set: { platformRoles: [] } });
    expect((await load({}))?.entry).toBeUndefined();
  });

  it('reaches a suspended workspace, which its members cannot', async () => {
    const school = await makeSchool();
    await signInAs(await makeSuperadmin());
    await platformSuspend(form({ workspaceId: school.id, reason: 'Complaint', students: 'refund' }));
    await platformEnter(form({ workspaceId: school.id, reason: 'Reading the complaint' }));
    expect((await getViewer())?.workspace?.id).toBe(school.id);
    switchBrowser(new Map());
    await signIn({ id: String(school.owner._id), sessionVersion: school.owner.sessionVersion });
    await setWorkspace(school.id);
    await expect(requireViewer('member')).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;\w+;\/not-a-member;/),
    });
  });
});

describe('passing a workspace on (WSP-18)', () => {
  const asked = async () => {
    const school = await makeSchool();
    const next = await makeUser();
    await addTo(school.id, next, 'teacher');
    const admin = await makeSuperadmin();
    await signInAs(admin);
    const result = await platformAskTransfer(
      form({ workspaceId: school.id, email: next.email, reason: 'The owner cannot be reached' }),
    );
    expect(result).toEqual({ ok: true, data: undefined });
    const mail = (await mailsTo(school.owner.email)).find((m) => / is to pass to /.test(m.subject));
    const token = new URL(/http\S+\/keep\?token=\S+/.exec(mail?.text ?? '')?.[0] ?? 'http://none').searchParams.get(
      'token',
    );
    return { school, next, admin, token: token ?? '' };
  };

  it('tells the owner, waits seven days, and only then makes the other the owner', async () => {
    const { school, next, admin } = await asked();
    const ref = form({ workspaceId: school.id });
    const waiting = await getWorkspace(school.id);
    expect(waiting?.transfer).toMatchObject({ to: next.name, reason: 'The owner cannot be reached' });
    expect(Math.round(((waiting?.transfer?.readyAt.getTime() ?? 0) - Date.now()) / DAY)).toBe(7);
    expect(await platformCompleteTransfer(ref)).toMatchObject({
      code: 'CONFLICT',
      message: 'The owner still has time to object. Complete it after the seven days.',
    });
    expect((await Workspace.findById(school.id).lean())?.ownerId).toEqual(school.owner._id);
    await Workspace.updateOne({ _id: school.id }, { $set: { 'transfer.readyAt': new Date(Date.now() - 1) } });
    expect(await platformCompleteTransfer(ref)).toMatchObject({ ok: true });
    const after = await Workspace.findById(school.id).lean();
    expect(after?.ownerId).toEqual(next._id);
    expect(after?.transfer).toBeUndefined();
    const presetsOf = (userId: Types.ObjectId) =>
      withWorkspace(school.id, async () => {
        const member = await Membership.findOne({ userId }, { roleIds: 1 }).lean();
        return (await Role.find({ _id: { $in: member?.roleIds } }, { preset: 1 }).lean()).map((r) => r.preset).sort();
      });
    expect(await presetsOf(next._id)).toEqual(['owner', 'teacher']);
    expect(await presetsOf(school.owner._id)).toEqual(['admin']);
    expect(await logOf(school.id, 'workspace.owner')).toMatchObject({ support: true, actorId: admin._id });
  });

  it('is stopped by the owner’s button, once, and whoever asked is told', async () => {
    const { school, next, admin, token } = await asked();
    expect(await pendingKeep(token)).toMatchObject({ name: school.name, to: next.name });
    expect(await keepWorkspace(form({ token }))).toEqual({
      ok: true,
      data: { message: `${school.name} stays yours. We have been told.` },
    });
    expect((await Workspace.findById(school.id).lean())?.transfer).toBeUndefined();
    expect((await mailsTo(admin.email)).map((m) => m.subject)).toEqual([`${school.name} stays with its owner`]);
    expect(await keepWorkspace(form({ token }))).toMatchObject({ code: 'CLOSED' });
    expect(await platformCompleteTransfer(form({ workspaceId: school.id }))).toMatchObject({ code: 'CONFLICT' });
    // An old link stops no later request.
    await platformAskTransfer(form({ workspaceId: school.id, email: next.email, reason: 'Asked again' }));
    expect(await keepWorkspace(form({ token }))).toMatchObject({ code: 'CLOSED' });
    expect(await platformCancelTransfer(form({ workspaceId: school.id }))).toMatchObject({ ok: true });
    expect(await getWorkspace(school.id)).toMatchObject({ transfer: null });
  });

  it('goes only to someone who works there, and one at a time', async () => {
    const school = await makeSchool();
    const [student, stranger, teacher] = [await makeUser(), await makeUser(), await makeUser()];
    await addTo(school.id, student, 'student');
    await addTo(school.id, teacher, 'teacher');
    await signInAs(await makeSuperadmin());
    const ask = (email: string) => platformAskTransfer(form({ workspaceId: school.id, email, reason: 'Asked to' }));
    for (const email of [student.email, stranger.email]) {
      expect(await ask(email)).toMatchObject({
        fieldErrors: { email: ['Nobody who works in this workspace has this e-mail.'] },
      });
    }
    expect(await ask(school.owner.email)).toMatchObject({ fieldErrors: { email: ['This is its owner already.'] } });
    expect(await ask(teacher.email)).toMatchObject({ ok: true });
    expect(await ask(teacher.email)).toMatchObject({ code: 'CONFLICT' });
  });
});

describe('health (J8 step 4)', () => {
  it('counts every queue’s work and names the failed jobs with their workspace; a retry puts one back', async () => {
    const school = await makeSchool();
    const job = await withWorkspace(school.id, () =>
      syncQueue().add('githubProject', { projectId: String(newId()) }, { attempts: 1 }),
    );
    const id = job.id ?? '';
    const worker = new Worker('sync', () => Promise.reject(new Error('It broke')), {
      connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }),
    });
    await expect.poll(() => job.isFailed(), { timeout: 10_000 }).toBe(true);
    await worker.close();

    await signInAs(await makeSuperadmin());
    const health = await queueHealth();
    expect(health.queues.map((q) => q.name)).toEqual(['mail', 'compute', 'media', 'sync']);
    expect(health.queues.find((q) => q.name === 'sync')?.failed).toBeGreaterThan(0);
    expect(health.failed.find((j) => j.id === id)).toMatchObject({
      queue: 'sync',
      name: 'githubProject',
      workspace: school.name,
      reason: 'It broke',
      attempts: 1,
    });
    expect(await platformRetryJob(form({ queue: 'sync', jobId: id }))).toMatchObject({ ok: true });
    expect(await job.isFailed()).toBe(false);
    expect(await platformRetryJob(form({ queue: 'sync', jobId: id }))).toMatchObject({ code: 'NOT_FOUND' });
    await job.remove();
  });
});

describe('a new browser asks the people with most power for a code (WSP-19, J15)', () => {
  const PASSWORD = 'correct-horse-1';
  const KNOWN = 'lms_known';
  const toCode = /^NEXT_REDIRECT;\w+;\/login\/code\?otp=(\w+);/;

  async function withPassword(person: Awaited<ReturnType<typeof makeUser>>) {
    await User.updateOne({ _id: person._id }, { $set: { passwordHash: await hashPassword(PASSWORD) } });
    return person;
  }
  // The code step `login` sends to, and the code in the e-mail.
  async function codeFor(email: string) {
    const error: unknown = await login(form({ email, password: PASSWORD })).catch((e: unknown) => e);
    const digest = error instanceof Error && 'digest' in error ? String(error.digest) : '';
    const otpId = toCode.exec(digest)?.[1];
    const mail = (await mailsTo(email)).find((m) => m.subject.endsWith('sign-in code'));
    const code = mail?.subject.slice(0, 6);
    if (!otpId || !code) throw new Error(`no code step for ${email}`);
    return { otpId, code };
  }
  const signedInAs = async () => (await getViewer())?.id ?? null;

  it('signs an Owner in only with the e-mailed code, then knows that browser and no other', async () => {
    const school = await makeSchool();
    const owner = await withPassword(school.owner);
    switchBrowser(new Map());
    const { otpId, code } = await codeFor(owner.email);
    expect(await signedInAs()).toBeNull();

    await expect(confirmDevice(form({ otpId, code }))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;/),
    });
    expect(await signedInAs()).toBe(String(owner._id));
    expect(await confirmDevice(form({ otpId, code }))).toMatchObject({ code: 'CLOSED' });

    // The same browser, signed out: the password alone. Another browser: a code again.
    switchBrowser(new Map([[KNOWN, browser.cookies.get(KNOWN) ?? '']]));
    await expect(login(form({ email: owner.email, password: PASSWORD }))).rejects.toMatchObject({
      digest: expect.not.stringMatching(/otp=/),
    });
    expect(await signedInAs()).toBe(String(owner._id));
    switchBrowser(new Map());
    await codeFor(owner.email);
    expect(await signedInAs()).toBeNull();
  });

  it('forgets every browser when the password changes', async () => {
    const school = await makeSchool();
    const owner = await withPassword(school.owner);
    switchBrowser(new Map());
    const first = await codeFor(owner.email);
    await confirmDevice(form(first)).catch(() => null);
    const known = browser.cookies.get(KNOWN) ?? '';
    await User.updateOne({ _id: owner._id }, { $inc: { sessionVersion: 1 } });
    switchBrowser(new Map([[KNOWN, known]]));
    await codeFor(owner.email);
    expect(await signedInAs()).toBeNull();
  });

  it('asks an Admin and the superadmin, and not a teacher or an Owner of a suspended workspace', async () => {
    const school = await makeSchool();
    const admin = await withPassword(await makeUser({ presets: ['student'] }));
    const teacher = await withPassword(await makeUser({ presets: ['student'] }));
    await addTo(school.id, admin, 'admin');
    await addTo(school.id, teacher, 'teacher');
    const superadmin = await withPassword(await makeSuperadmin());
    for (const person of [admin, superadmin]) {
      switchBrowser(new Map());
      await codeFor(person.email);
      expect(await signedInAs()).toBeNull();
    }
    switchBrowser(new Map());
    await expect(login(form({ email: teacher.email, password: PASSWORD }))).rejects.toMatchObject({
      digest: expect.not.stringMatching(/otp=/),
    });
    expect(await signedInAs()).toBe(String(teacher._id));

    const closed = await makeSchool();
    await Workspace.updateOne({ _id: closed.id }, { $set: { status: 'suspended' } });
    const closedOwner = await withPassword(closed.owner);
    switchBrowser(new Map());
    await login(form({ email: closedOwner.email, password: PASSWORD })).catch(() => null);
    expect(await signedInAs()).toBe(String(closedOwner._id));
  });

  it('allows five tries a code, counting each before the check', async () => {
    const school = await makeSchool();
    const owner = await withPassword(school.owner);
    switchBrowser(new Map());
    const { otpId, code } = await codeFor(owner.email);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) {
      expect(await confirmDevice(form({ otpId, code: wrong }))).toMatchObject({ code: 'VALIDATION' });
    }
    expect(await confirmDevice(form({ otpId, code }))).toMatchObject({ code: 'CLOSED' });
    expect(await signedInAs()).toBeNull();
  });
});
