import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmMove } from '@/app/(auth)/move/actions';
import { setMemberStatus, startMove } from '@/app/(app)/people/actions';
import { pendingMove } from '@/lib/auth/move';
import { schoolOf } from '@/lib/auth/host';
import { hashPassword } from '@/lib/auth/password';
import { getViewer } from '@/lib/auth/session';
import { getMember } from '@/lib/data/people';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { PERSON_FIELDS, type PersonField } from '@/lib/models/person-fields';
import { Submission } from '@/lib/models/submission';
import { TestStats } from '@/lib/models/test-stats';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { moveRecords } from '@/worker/jobs/move-records';
import {
  addressHost,
  enroll,
  form,
  makeAssessment,
  makeIdStudent,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M19 T8 (WSP-17, §8.11): a student's records go to the account of their new e-mail.

type Person = Awaited<ReturnType<typeof makeUser>>;
let slug = '';
let seq = 0;
const nextEmail = () => `new${++seq}.${Date.now()}@example.test`;
const ws = new Types.ObjectId(TEST_WORKSPACE_ID);

beforeAll(async () => {
  await db();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  const models = new Set(['User', 'Membership', ...PERSON_FIELDS.map((f) => f.model)]);
  await Promise.all([...models].map((name) => mongoose.model(name).syncIndexes()));
});

afterAll(async () => {
  await Promise.all([mailQueue().close(), computeQueue().close()]);
});

const school = async () => {
  const found = await schoolOf(slug);
  if (!found) throw new Error('no school');
  return found;
};
const asAdmin = async () => signInAs(await makeUser({ presets: ['admin'] }));
const atAddress = () => switchBrowser(new Map(), `198.51.100.${(++seq % 200) + 1}`, addressHost(slug));

async function mailsTo(to: string) {
  const jobs = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
  return jobs
    .sort((a, b) => b.timestamp - a.timestamp)
    .flatMap((j) => ('to' in j.data && j.data.to === to ? [j.data] : []));
}
async function tokenTo(to: string): Promise<string> {
  const link = (await mailsTo(to)).map((m) => /https?:\S+\/move\?token=\S+/.exec(m.text)?.[0]).find(Boolean);
  const token = link && new URL(link).searchParams.get('token');
  if (!token) throw new Error(`no link was sent to ${to}`);
  return token;
}

const membershipOf = async (userId: Types.ObjectId) => {
  const member = await Membership.findOne({ userId }).lean();
  if (!member) throw new Error('no membership');
  return member;
};

describe('a mistyped or lost e-mail, the simple case', () => {
  it('changes the account’s e-mail once the new address confirms, and ends the old sign-ins', async () => {
    const student = await makeUser({ rollNo: `MV${Date.now()}` });
    await signInAtAddress(student, slug);
    const phone = browser.cookies;
    await asAdmin();
    const email = nextEmail();
    expect(await startMove(form({ memberId: String(student._id), email }))).toMatchObject({ ok: true });
    expect((await User.findById(student._id).lean())?.email).toBe(student.email);
    expect((await getMember(String(student._id)))?.moveTo).toBe(email);
    const token = await tokenTo(email);
    expect(await pendingMove(await school(), token)).toEqual({ name: student.name, email });

    atAddress();
    expect(await confirmMove(form({ token }))).toEqual({
      ok: true,
      data: { message: `Done. Sign in with ${email} from now on.` },
    });
    expect((await User.findById(student._id).lean())?.email).toBe(email);
    expect(await membershipOf(student._id)).toMatchObject({ email, status: 'active', rollNo: student.rollNo });
    expect((await mailsTo(student.email)).map((m) => m.subject)).toEqual(['Your e-mail was changed']);
    expect(await AuditLog.findOne({ action: 'member.moved', entityId: String(student._id) }).lean()).toMatchObject({
      before: { email: student.email },
      after: { email },
    });
    switchBrowser(phone, '198.51.100.1', addressHost(slug));
    expect(await getViewer()).toBeNull();
    // The link works once.
    atAddress();
    expect(await confirmMove(form({ token }))).toMatchObject({ code: 'CLOSED' });
  });

  it('gives a student with only an ID an e-mail, and keeps the ID', async () => {
    const { user, loginId } = await makeIdStudent();
    await asAdmin();
    const email = nextEmail();
    await startMove(form({ memberId: String(user._id), email }));
    atAddress();
    expect(await confirmMove(form({ token: await tokenTo(email) }))).toMatchObject({ ok: true });
    expect(await membershipOf(user._id)).toMatchObject({ email, loginId });
  });

  it('shuts out the first address when the school asks again with the right one', async () => {
    const student = await makeUser();
    await asAdmin();
    const [wrong, right] = [nextEmail(), nextEmail()];
    await startMove(form({ memberId: String(student._id), email: wrong }));
    await startMove(form({ memberId: String(student._id), email: right }));
    atAddress();
    expect(await confirmMove(form({ token: await tokenTo(wrong) }))).toMatchObject({ code: 'CLOSED' });
    expect(await confirmMove(form({ token: await tokenTo(right) }))).toMatchObject({ ok: true });
    expect((await User.findById(student._id).lean())?.email).toBe(right);
  });

  it('is for students only, to an e-mail that is nobody who teaches, and never their own', async () => {
    const [student, teacher] = [await makeUser(), await makeUser({ presets: ['teacher'] })];
    await asAdmin();
    const ask = (person: Person, email: string) => startMove(form({ memberId: String(person._id), email }));
    expect(await ask(teacher, nextEmail())).toMatchObject({
      fieldErrors: { email: ['Only a student is moved by the school. They change their own e-mail in Profile.'] },
    });
    expect(await ask(student, teacher.email)).toMatchObject({
      fieldErrors: { email: [`${teacher.name} has this e-mail, and does more here than study.`] },
    });
    expect(await ask(student, student.email)).toMatchObject({
      fieldErrors: { email: ['This is their e-mail already.'] },
    });
    await signInAs(teacher);
    expect(await ask(student, nextEmail())).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('to an e-mail that has an account', () => {
  it('asks whose result stays only when the other account has some, and waits for a test in progress', async () => {
    const [student, other] = [await makeUser(), await makeUser()];
    await asAdmin();
    const test = await makeAssessment({ offeringId: null, ownerIds: [newId()] });
    const attempt = await Submission.create({
      assessmentId: test._id,
      studentId: other._id,
      attemptNo: 1,
      startedAt: new Date(),
      deadlineAt: new Date(Date.now() + 3_600_000),
    });
    const ref = { memberId: String(student._id), email: other.email };
    expect(await startMove(form(ref))).toMatchObject({ fieldErrors: { keep: ['Choose which result stays.'] } });
    expect(await startMove(form({ ...ref, keep: 'old' }))).toMatchObject({ ok: true });
    const token = await tokenTo(other.email);
    atAddress();
    expect(await confirmMove(form({ token }))).toMatchObject({
      message: 'Hand in the test you are taking first, then open this link again.',
    });
    await Submission.updateOne({ _id: attempt._id }, { $set: { status: 'submitted' } });
    expect(await confirmMove(form({ token }))).toMatchObject({ ok: true });
  });

  it('leaves the old account to its password and its other schools, and hands on the place here', async () => {
    const student = await makeUser({ passwordHash: await hashPassword('correct horse 1'), rollNo: `OLD${Date.now()}` });
    const apaarId = '210987654321';
    await Membership.updateOne({ userId: student._id }, { $set: { apaarId } });
    const own = await createWorkspaceFor(
      { id: String(student._id), name: student.name, email: student.email },
      'Their own class',
    );
    await asAdmin();
    const email = nextEmail();
    await startMove(form({ memberId: String(student._id), email }));
    atAddress();
    expect(await confirmMove(form({ token: await tokenTo(email) }))).toEqual({
      ok: true,
      data: { message: `Done. Sign in with ${email}. Your records follow in a few minutes.` },
    });
    const made = await User.findOne({ email }).lean();
    if (!made) throw new Error('no new account');
    expect(made._id.equals(student._id)).toBe(false);
    expect((await User.findById(student._id).lean())?.email).toBe(student.email);
    expect(await membershipOf(made._id)).toMatchObject({
      rollNo: student.rollNo,
      apaarId,
      status: 'active',
      name: student.name,
    });
    const old = await membershipOf(student._id);
    expect(old).toMatchObject({ status: 'suspended', moved: { to: made._id, keep: 'new', finishedAt: null } });
    expect([old.rollNo, old.apaarId]).toEqual([undefined, undefined]);
    expect(await withWorkspace(own.id, () => Membership.exists({ userId: student._id }))).not.toBeNull();
    const jobs = await computeQueue().getJobs(['delayed', 'waiting']);
    expect(
      jobs.some((j) => j.name === 'moveRecords' && 'membershipId' in j.data && j.data.membershipId === String(old._id)),
    ).toBe(true);

    await asAdmin();
    expect(await getMember(String(student._id))).toMatchObject({ status: 'moved', movedTo: old.moved?.email });
    expect(await setMemberStatus(form({ memberId: String(student._id), status: 'active' }))).toMatchObject({
      code: 'CONFLICT',
    });
    // Nothing else may move to or from either of them until the records have.
    expect(await startMove(form({ memberId: String(made._id), email: nextEmail() }))).toMatchObject({
      fieldErrors: { email: ['Records are still being moved for this student. Try again in a few minutes.'] },
    });
  });
});

// One record of every kind for the old account alone, for the new one alone and, where it can clash, for both; written
// to the collections directly, as only who they name matters here.
type Kind = 'mine' | 'theirs' | 'bothOld' | 'bothNew';
const nameOf = (f: { model: string; field: string }) => `${f.model}.${f.field}`;

async function seedEvery(from: Types.ObjectId, to: Types.ObjectId) {
  const offeringId = newId();
  const made = new Map<string, Partial<Record<Kind, Types.ObjectId>>>();
  const raw = async (step: PersonField, doc: Record<string, unknown>) => {
    const _id = newId();
    await mongoose.model(step.model).collection.insertOne({
      _id,
      workspaceId: ws,
      ...(step.model === 'Enrollment' && { status: 'active' }),
      ...(step.model === 'Submission' && { attemptNo: 1, status: 'submitted' }),
      ...(step.model === 'Commit' && { projectId: newId(), sha: String(_id) }),
      ...(step.model === 'LiveSession' && { roomName: `ls-${String(_id)}` }),
      ...(step.model === 'Order' && { ref: String(_id) }),
      ...doc,
    });
    return _id;
  };
  for (const step of PERSON_FIELDS) {
    const thing = () =>
      Object.fromEntries(
        (step.shape === 'own' ? step.thing : []).map((k) => [k, k === 'day' ? '2026-12-17' : newId()]),
      );
    if (step.shape === 'own') {
      const [mine, theirs, both] = [thing(), thing(), thing()];
      if (step.model === 'Enrollment') mine.offeringId = offeringId;
      made.set(nameOf(step), {
        mine: await raw(step, { ...mine, [step.field]: from }),
        theirs: await raw(step, { ...theirs, [step.field]: to }),
        ...(step.thing.length > 0 && {
          bothOld: await raw(step, { ...both, [step.field]: from }),
          bothNew: await raw(step, { ...both, [step.field]: to }),
        }),
      });
      continue;
    }
    const path = step.field.split('.');
    const leaf = path.at(-1) ?? '';
    const rows = (...who: Types.ObjectId[]) => {
      // M20b: the people of a second chance are a list inside each row of a list.
      if (step.shape === 'idsInRows') return { [path[0]]: [{ [leaf]: who }, { [leaf]: [newId()] }] };
      const [outer, ...inner] = step.shape === 'ids' ? path : path.slice(0, -1);
      const list = step.shape === 'ids' ? who : who.map((id) => ({ [leaf]: id }));
      return { [outer]: inner.reduceRight<unknown>((value, key) => ({ [key]: value }), list) };
    };
    made.set(nameOf(step), {
      mine: await raw(step, { offeringId, ...rows(newId(), from) }),
      bothOld: await raw(step, { offeringId, ...rows(from, to) }),
    });
  }
  return made;
}

async function movedPair(keep: 'new' | 'old') {
  const [old, next] = [await makeUser(), await makeUser()];
  const made = await seedEvery(old._id, next._id);
  await Membership.updateOne(
    { userId: old._id },
    {
      $set: {
        status: 'suspended',
        moved: { to: next._id, email: 'n••@example.test', keep, at: new Date(), steps: [] },
      },
    },
  );
  return { old, next, made, membershipId: String((await membershipOf(old._id))._id) };
}

// Who each record names now, by the list's path.
async function whoIn(step: PersonField, id: Types.ObjectId | undefined): Promise<string[]> {
  const doc = await mongoose.model(step.model).collection.findOne({ _id: id });
  const read = (value: unknown, path: string[]): unknown[] => {
    if (Array.isArray(value)) return value.flatMap((v) => read(v, path));
    const [key, ...rest] = path;
    return key === undefined
      ? [value]
      : typeof value === 'object' && value !== null
        ? read(Object.entries(value).find(([k]) => k === key)?.[1], rest)
        : [];
  };
  return read(doc, step.field.split('.')).map(String);
}

async function expectMoved({ old, next, made }: Awaited<ReturnType<typeof movedPair>>, keep: 'new' | 'old') {
  const [from, to] = [String(old._id), String(next._id)];
  for (const step of PERSON_FIELDS) {
    const ids = made.get(nameOf(step));
    const say = nameOf(step);
    if (step.shape === 'own') {
      expect(await whoIn(step, ids?.mine), say).toEqual([to]);
      expect(await whoIn(step, ids?.theirs), say).toEqual([to]);
      if (step.thing.length === 0) continue;
      expect(await whoIn(step, ids?.bothOld), say).toEqual([keep === 'old' ? to : from]);
      expect(await whoIn(step, ids?.bothNew), say).toEqual([keep === 'old' ? from : to]);
      continue;
    }
    const alone = await whoIn(step, ids?.mine);
    expect(alone, say).toContain(to);
    expect(alone, say).not.toContain(from);
    // The first row was the old account's, the second the new one's.
    const both = await whoIn(step, ids?.bothOld);
    if (step.shape === 'idsInRows') {
      // The row that named both names the new account once; the other row of the list is left as it was.
      expect(
        both.filter((id) => id === to || id === from),
        say,
      ).toEqual([to]);
      expect(both, say).toHaveLength(2);
      continue;
    }
    expect(both, say).toEqual(step.shape === 'ids' ? [to] : keep === 'old' ? [to, from] : [from, to]);
  }
}

describe('the job (§8.11)', () => {
  beforeEach(async () => {
    await computeQueue().drain(true);
  });

  it.each(['new', 'old'] as const)('moves every kind of record, and where both have one keeps the %s', async (keep) => {
    const w = await movedPair(keep);
    const before = await mongoose.model('Submission').collection.countDocuments();
    await moveRecords({ membershipId: w.membershipId }, new Date());
    await expectMoved(w, keep);
    expect(await mongoose.model('Submission').collection.countDocuments()).toBe(before);
    // Whoever was enrolled on either account is enrolled once, on the new one.
    expect(await Enrollment.countDocuments({ studentId: w.old._id, status: 'active' })).toBe(0);
    expect(await Enrollment.countDocuments({ studentId: w.next._id, status: 'active' })).toBe(3);

    const { moved } = await membershipOf(w.old._id);
    expect(moved?.finishedAt).toBeInstanceOf(Date);
    expect(moved?.steps).toHaveLength(PERSON_FIELDS.length);
    const log = await AuditLog.findOne({ action: 'member.moved', entityId: String(w.next._id) }).lean();
    expect(log?.after).toMatchObject({
      keep,
      records: { 'Submission studentId': keep === 'old' ? 2 : 1, 'Notification userId': 1 },
      clashes: { 'Submission studentId': 1, 'Attendance studentId': 1 },
    });
    expect((await mailsTo(w.next.email)).map((m) => m.subject)).toEqual([expect.stringMatching(/^Your records at /)]);
    expect((await mailsTo(w.old.email)).map((m) => m.subject)).toEqual([
      expect.stringMatching(/^You were moved to another e-mail at /),
    ]);
  });

  it('goes on from where it stopped, and once finished does nothing more', async () => {
    const w = await movedPair('old');
    const run = mongoose.connection.transaction.bind(mongoose.connection);
    let left = 7;
    const broken = vi.spyOn(mongoose.connection, 'transaction').mockImplementation((...args) => {
      if (left-- <= 0) throw new Error('the worker stopped');
      return run(...args);
    });
    await expect(moveRecords({ membershipId: w.membershipId }, new Date())).rejects.toThrow('the worker stopped');
    broken.mockRestore();
    expect((await membershipOf(w.old._id)).moved?.steps).toHaveLength(7);
    await moveRecords({ membershipId: w.membershipId }, new Date());
    await expectMoved(w, 'old');
    await moveRecords({ membershipId: w.membershipId }, new Date());
    await expectMoved(w, 'old');
    expect(await AuditLog.countDocuments({ action: 'member.moved', entityId: String(w.next._id) })).toBe(1);
  });

  it('keeps a person’s attempts at a test together, and works the ranks out again', async () => {
    const [old, next] = [await makeUser(), await makeUser()];
    const test = await makeAssessment({ offeringId: null, ownerIds: [newId()] });
    const attempt = (studentId: Types.ObjectId, attemptNo: number, total: number) =>
      Submission.create({
        assessmentId: test._id,
        studentId,
        attemptNo,
        total,
        status: 'graded',
        startedAt: new Date(),
        deadlineAt: new Date(),
      });
    await attempt(old._id, 1, 4);
    await attempt(old._id, 2, 9);
    await attempt(next._id, 1, 6);
    await TestStats.create({ _id: test._id, computedAt: new Date(), takers: 2 });
    await Membership.updateOne(
      { userId: old._id },
      { $set: { status: 'suspended', moved: { to: next._id, email: 'n••', keep: 'old', at: new Date(), steps: [] } } },
    );
    await moveRecords({ membershipId: String((await membershipOf(old._id))._id) }, new Date());
    const totals = async (studentId: Types.ObjectId) =>
      (await Submission.find({ assessmentId: test._id, studentId }, { total: 1 }).sort({ attemptNo: 1 }).lean()).map(
        (s) => s.total,
      );
    expect(await totals(next._id)).toEqual([4, 9]);
    expect(await totals(old._id)).toEqual([6]);
    const jobs = await computeQueue().getJobs(['delayed', 'waiting']);
    expect(jobs.some((j) => j.name === 'testStats' && j.id === `stats-${String(test._id)}`)).toBe(true);
  });

  it('waits for the move to be saved, and never reaches another workspace', async () => {
    const student = await makeUser();
    await expect(
      moveRecords({ membershipId: String((await membershipOf(student._id))._id) }, new Date()),
    ).rejects.toThrow(/no move to make/);
    const w = await movedPair('new');
    const own = await createWorkspaceFor({ id: String(w.old._id), name: w.old.name, email: w.old.email }, 'Elsewhere');
    const there = await withWorkspace(own.id, () => enroll(newId(), w.old._id));
    await moveRecords({ membershipId: w.membershipId }, new Date());
    expect(String((await withWorkspace(own.id, () => Enrollment.findById(there._id).lean()))?.studentId)).toBe(
      String(w.old._id),
    );
  });
});
