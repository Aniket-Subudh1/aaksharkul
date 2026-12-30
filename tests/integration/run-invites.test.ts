import type { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addStudents, changeEnrollments, newJoinLink, setJoinLink } from '@/app/(app)/courses/actions';
import { addStudentList, addStudentsFromRun, batchesToAddFrom } from '@/app/(app)/courses/[offeringId]/people/actions';
import { handStanding } from '@/lib/data/hand-limit';
import { getJoinLink } from '@/lib/data/join';
import { getLatestInvite } from '@/lib/data/run-invites';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Role } from '@/lib/models/role';
import { RunInvite } from '@/lib/models/run-invite';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { tally } from '@/lib/rate-limit';
import { RunInviteJob } from '@/lib/schemas/jobs';
import { KIND_MODULES, type ModuleKey } from '@/lib/schemas/modules';
import { RUN_INVITE } from '@/lib/schemas/runs';
import { MAX_RUN_STUDENTS } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import { runInvite } from '@/worker/jobs/run-invite';
import {
  enroll,
  fillRun,
  form,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M23 T6 (INS-03; J3, §8.4a, §8.7): thousands of students into a batch from one list, in the worker.

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const DAY = 86_400_000;
const yesterday = istDateToDate(istDayKey(new Date(Date.now() - DAY)));
let n = 0;
const email = (name = 's') => `${name}.${++n}.${Date.now()}@example.com`;
const emails = (count: number) => Array.from({ length: count }, () => email());

type Person = Awaited<ReturnType<typeof makeUser>>;
let teacher: Person;

const modulesAre = (modules: readonly ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...modules], kind: 'institute' } });

beforeAll(async () => {
  await db();
  await Promise.all([User, Membership, Enrollment, RunInvite, Offering].map((model) => model.createIndexes()));
  teacher = await makeUser({ presets: ['teacher'] });
});

beforeEach(async () => {
  await modulesAre(KIND_MODULES.institute.filter((key) => key !== 'live'));
  // What is free by hand is a rule of its own (below); every other test has room.
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: 100_000 } });
  await computeQueue().obliterate({ force: true });
  await signInAs(teacher);
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

type Run = { _id: Types.ObjectId };
const id = (doc: Run) => String(doc._id);
const batch = (title = `JEE ${++n}`, over: Parameters<typeof makeOffering>[0] = {}) =>
  makeOffering({
    ...{ title, facultyIds: [teacher._id], status: 'active', category: 'skill' },
    ...{ termId: null, intakeId: null, departmentId: null },
    ...over,
  });

const add = (run: Run, people: readonly string[]) =>
  addStudentList(form({ offeringId: id(run), people: people.join('\n') }));
const latest = async (run: Run) => {
  const invite = await RunInvite.findOne({ offeringId: run._id }).sort({ _id: -1 }).lean();
  if (!invite) throw new Error('no list');
  return invite;
};
// The list's job as the worker gets it, run here.
async function waiting(run: Run) {
  const job = await computeQueue().getJob(`invite-${id(await latest(run))}`);
  if (!job) throw new Error('no job');
  return RunInviteJob.parse(job.data);
}
const work = async (job: RunInviteJob, lastTry = false) =>
  withWorkspace(TEST_WORKSPACE_ID, () => runInvite(job, lastTry));
async function sent(run: Run, people: readonly string[]) {
  expect(await add(run, people)).toEqual({ ok: true, data: { people: people.length } });
  const job = await waiting(run);
  await work(job);
  return { job, invite: await latest(run) };
}
const studying = (run: Run) => Enrollment.countDocuments({ offeringId: run._id, status: 'active' });

describe('a list of students (J3)', () => {
  it('adds 1,200 in three groups, tells each once, and the same list again adds nobody', async () => {
    const run = await batch('JEE 2027 · Evening');
    const list = emails(1_200);
    const { invite } = await sent(run, list);
    expect(invite).toMatchObject({ rows: 1_200, chunks: 3, done: [0, 1, 2], failures: [] });
    expect(invite).toMatchObject({ added: 1_200, already: 0, invited: 1_200, failed: 0 });
    expect(invite.finishedAt).toBeInstanceOf(Date);
    expect(await studying(run)).toBe(1_200);

    const accounts = await User.find({ email: { $in: list } }, { status: 1, name: 1, email: 1 }).lean();
    expect(new Set(accounts.map((account) => account.status))).toEqual(new Set(['invited']));
    expect(accounts[0].name).toBe(accounts[0].email?.split('@')[0]);
    const roleIds = (await Role.find({ preset: 'student' }, { _id: 1 }).lean()).map((role) => role._id);
    const ids = accounts.map((account) => account._id);
    expect(await Membership.countDocuments({ userId: { $in: ids }, roleIds, addedBy: teacher._id })).toBe(1_200);
    expect(await Enrollment.countDocuments({ offeringId: run._id, source: 'csv' })).toBe(1_200);

    // An invitation by e-mail to each, once; who has not signed in yet has no notice in the app.
    const mail = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    const asked = mail.flatMap((job) => ('kind' in job.data && job.data.kind === 'invitation' ? job.data.userIds : []));
    const mine = new Set(ids.map(String));
    expect(asked.filter((one) => mine.has(one)).sort()).toEqual([...mine].sort());
    expect(await Notification.countDocuments({ userId: { $in: ids } })).toBe(0);
    expect(
      await Notification.findOne({ userId: teacher._id, kind: 'students.added' }).sort({ _id: -1 }).lean(),
    ).toMatchObject({
      title: '1,200 students added to JEE 2027 · Evening.',
      href: `/courses/${id(run)}/people`,
    });
    const audits = await AuditLog.find({ offeringId: id(run) })
      .sort({ _id: 1 })
      .lean();
    expect(audits.map((entry) => entry.action)).toEqual(['run.invited', ...Array(3).fill('enrollment.changed')]);
    expect(audits[0]).toMatchObject({ actorId: teacher._id, after: { rows: 1_200, source: 'csv' } });
    expect(audits[3].after).toMatchObject({ added: 200, already: 0, invited: 200, failed: 0, source: 'csv' });

    const again = await sent(run, list);
    expect(again.invite).toMatchObject({ added: 0, already: 1_200, invited: 0, failed: 0 });
    expect(await studying(run)).toBe(1_200);
  });

  it('keeps each row it could not add, with its reason, and adds the others', async () => {
    const run = await batch('Physics');
    const [closed, member, dropped, here] = await Promise.all([
      makeUser({ email: email('closed') }),
      makeUser({ email: email('member') }),
      makeUser({ email: email('dropped') }),
      makeUser({ email: email('here') }),
    ]);
    await User.updateOne({ _id: closed._id }, { $set: { status: 'disabled' } });
    await enroll(run._id, dropped._id, 'dropped');
    await enroll(run._id, here._id);
    const { user, loginId } = await makeIdStudent();
    const elsewhere = await User.create({ name: 'Meera Nair', email: email('elsewhere'), status: 'active' });
    const fresh = email('fresh');
    const list = [
      fresh,
      '',
      closed.email,
      teacher.email,
      'NOBODY-1',
      loginId.toLowerCase(),
      member.email,
      dropped.email,
      here.email,
      elsewhere.email ?? '',
    ];
    expect(await add(run, list)).toEqual({ ok: true, data: { people: 9 } });
    await work(await waiting(run));
    const invite = await latest(run);
    expect(invite.failures).toEqual([
      { row: 3, person: closed.email, reason: 'This account is closed.' },
      { row: 4, person: teacher.email, reason: 'Teaches this batch.' },
      { row: 5, person: 'NOBODY-1', reason: 'No student here has this ID.' },
    ]);
    expect(invite).toMatchObject({ added: 5, already: 1, invited: 1, failed: 3 });
    const invited = await User.findOne({ email: fresh }, { _id: 1 }).lean();
    const active = await Enrollment.distinct('studentId', { offeringId: run._id, status: 'active' });
    const expected = [invited?._id, user._id, member._id, dropped._id, here._id, elsewhere._id];
    expect(active.map(String).sort()).toEqual(expected.map(String).sort());
    // Someone with an account keeps their name here, and is told in the app as well.
    expect(await Membership.findOne({ userId: elsewhere._id }, { name: 1 }).lean()).toMatchObject({
      name: 'Meera Nair',
    });
    const told = await Notification.distinct('userId', { kind: 'course.enrolled', href: `/courses/${id(run)}` });
    expect(told.map(String).sort()).toEqual([user._id, member._id, dropped._id, elsewhere._id].map(String).sort());
    expect(await getLatestInvite(id(run))).toMatchObject({
      ...{ state: 'finished', rows: 9, handled: 9, added: 5, already: 1, failed: 3 },
      failures: invite.failures,
    });
    expect((await Notification.findOne({ userId: teacher._id }).sort({ _id: -1 }).lean())?.title).toBe(
      '5 students added to Physics. 3 could not be added.',
    );
  });

  it('counts a person once who is in the list by e-mail address and by ID', async () => {
    const run = await batch();
    const tag = `RN${Date.now()}${++n}`;
    const student = await makeUser({ rollNo: tag, email: email('roll') });
    const { invite } = await sent(run, [student.email, tag]);
    expect(invite).toMatchObject({ added: 1, already: 1, failed: 0 });
    expect(await studying(run)).toBe(1);
  });

  it('makes a student of someone a test’s link had let in', async () => {
    const run = await batch();
    const guest = await makeUser({ candidate: true, email: email('guest') });
    const { invite } = await sent(run, [guest.email]);
    expect(invite).toMatchObject({ added: 1, invited: 0, failed: 0 });
    const member = await Membership.findOne({ userId: guest._id }, { candidate: 1, roleIds: 1 }).lean();
    expect([member?.candidate, member?.roleIds.length]).toEqual([false, 1]);
  });

  it('keeps the first 200 rows that failed and counts them all', async () => {
    const run = await batch();
    const { invite } = await sent(
      run,
      Array.from({ length: 700 }, (_, i) => `NONE-${i}`),
    );
    expect(invite).toMatchObject({ failed: 700, done: [0, 1], added: 0 });
    expect(invite.failures).toHaveLength(RUN_INVITE.failures);
    expect(invite.failures[199]).toMatchObject({ row: 200, person: 'NONE-199' });
  });
});

describe('what refuses a list as a whole, before anyone is written to', () => {
  async function refused(run: Run, answer: object, list = emails(3)) {
    expect(await add(run, list)).toMatchObject({ ok: false, ...answer });
    expect(await User.countDocuments({ email: { $in: list } })).toBe(0);
    expect(await RunInvite.countDocuments({ offeringId: run._id, rows: list.length })).toBe(0);
    expect(await computeQueue().getJobCountByTypes('waiting', 'delayed')).toBe(0);
  }

  it('a batch that has ended, is locked or has too few places', async () => {
    await refused(await batch('Old', { endsOn: yesterday }), { code: 'CONFLICT', message: 'This batch has ended.' });
    await refused(await batch('Locked', { lockedAt: new Date() }), { code: 'LOCKED' });
    const run = await batch('Nearly full');
    await fillRun(run._id, MAX_RUN_STUDENTS - 2);
    await refused(run, {
      code: 'CONFLICT',
      message: 'A batch holds at most 50,000 students, dropped ones included.',
    });
    expect((await sent(run, emails(2))).invite).toMatchObject({ added: 2, failed: 0 });
  });

  it('more than is free by hand, and more invitations than a day allows', async () => {
    const run = await batch();
    const used = (await withWorkspace(TEST_WORKSPACE_ID, handStanding))?.used ?? 0;
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: used + 2 } });
    await refused(run, { code: 'CONFLICT', message: 'You can add 2 more.' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: used + 100 } });
    const invitedToday = await tally('invite-ws', TEST_WORKSPACE_ID, DAY, 0);
    await tally('invite-ws', TEST_WORKSPACE_ID, DAY, 9_998 - invitedToday);
    await refused(run, { code: 'RATE_LIMITED' });
    // Someone who is a member already is not invited.
    const members = await Promise.all([1, 2, 3].map(() => makeUser({ email: email('member') })));
    expect(
      await add(
        run,
        members.map((member) => member.email),
      ),
    ).toMatchObject({ ok: true });
    await tally('invite-ws', TEST_WORKSPACE_ID, DAY, invitedToday - 9_998);
  });

  it('a second list while one is being added, until that has ended or stopped', async () => {
    const run = await batch();
    expect(await add(run, emails(4))).toMatchObject({ ok: true });
    expect(await getLatestInvite(id(run))).toMatchObject({ state: 'running', handled: 0 });
    const list = emails(3);
    expect(await add(run, list)).toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('still being added'),
    });
    const longAgo = new Date(Date.now() - 31 * 60_000);
    await RunInvite.collection.updateOne({ offeringId: run._id }, { $set: { updatedAt: longAgo } });
    expect(await getLatestInvite(id(run))).toMatchObject({ state: 'stopped' });
    expect(await add(run, list)).toMatchObject({ ok: true });
  });
});

describe('a job that runs again, or late', () => {
  it('goes on with the group that failed, and adds and tells nobody twice', async () => {
    const run = await batch('Chemistry');
    const list = emails(1_001);
    expect(await add(run, list)).toMatchObject({ ok: true });
    const job = await waiting(run);
    const write = Enrollment.bulkWrite.bind(Enrollment);
    let calls = 0;
    vi.spyOn(Enrollment, 'bulkWrite').mockImplementation((...args) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('the database went away')) : write(...args);
    });
    await expect(work(job)).rejects.toThrow('the database went away');
    // The second group left nothing behind: no account, no member.
    expect(await latest(run)).toMatchObject({ done: [0], added: 500, finishedAt: null });
    expect(await User.countDocuments({ email: { $in: list } })).toBe(500);
    await work(job);
    expect(await latest(run)).toMatchObject({ done: [0, 1, 2], added: 1_001, invited: 1_001, failed: 0 });
    await work(job);
    expect(await latest(run)).toMatchObject({ added: 1_001, failed: 0 });
    expect(await studying(run)).toBe(1_001);
    const notices = await Notification.find({ userId: teacher._id, href: `/courses/${id(run)}/people` }).lean();
    expect(notices).toHaveLength(1);
  });

  it.each([0, 9])('counts and tells once when two workers run it at the same time, %i of ten new', async (fresh) => {
    const run = await batch('Biology');
    const members = await Promise.all(Array.from({ length: 10 - fresh }, () => makeUser({ email: email('member') })));
    expect(await add(run, [...emails(fresh), ...members.map((one) => one.email)])).toMatchObject({ ok: true });
    const job = await waiting(run);
    // One of the two may lose the race for the same new account, and is then tried again.
    await Promise.allSettled([work(job), work(job)]);
    await work(job);
    expect(await latest(run)).toMatchObject({ done: [0], added: 10, already: 0, invited: fresh, failed: 0 });
    expect(await studying(run)).toBe(10);
    const told = { userId: { $in: members.map((one) => one._id) }, kind: 'course.enrolled' as const };
    expect(await Notification.countDocuments(told)).toBe(members.length);
    const people = { userId: teacher._id, href: `/courses/${id(run)}/people` };
    expect(await Notification.countDocuments(people)).toBe(1);
  });

  it('leaves out, on its last try, only the group that still fails', async () => {
    const run = await batch();
    expect(await add(run, emails(1_001))).toMatchObject({ ok: true });
    const write = Enrollment.bulkWrite.bind(Enrollment);
    let calls = 0;
    vi.spyOn(Enrollment, 'bulkWrite').mockImplementation((...args) => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('the database went away')) : write(...args);
    });
    await work(await waiting(run), true);
    const invite = await latest(run);
    expect(invite).toMatchObject({ done: [0, 1, 2], added: 501, failed: 500 });
    expect(invite.finishedAt).toBeInstanceOf(Date);
    expect(invite.failures[0]).toMatchObject({ row: 1, reason: 'Something went wrong here. Add this person again.' });
  });

  it('gives the rows their reason when the batch ended, was locked, filled up or passed what is free meanwhile', async () => {
    const reasonAfter = async (change: (run: Run) => Promise<unknown>) => {
      const run = await batch();
      const list = emails(3);
      expect(await add(run, list)).toMatchObject({ ok: true });
      await change(run);
      await work(await waiting(run));
      const { added, failed, failures } = await latest(run);
      expect({ added, failed }).toEqual({ added: 0, failed: 3 });
      expect(await User.countDocuments({ email: { $in: list } })).toBe(0);
      return failures[0].reason;
    };
    const set = (change: object) => (run: Run) => Offering.updateOne({ _id: run._id }, { $set: change });
    expect(await reasonAfter(set({ endsOn: yesterday }))).toBe('This batch has ended.');
    expect(await reasonAfter(set({ lockedAt: new Date() }))).toMatch(/^Marks are locked/);
    expect(await reasonAfter((run) => fillRun(run._id, MAX_RUN_STUDENTS - 2))).toMatch(/^A batch holds at most 50,000/);
    const used = (await withWorkspace(TEST_WORKSPACE_ID, handStanding))?.used ?? 0;
    expect(
      await reasonAfter(() => Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: used } })),
    ).toMatch(/^You have .* students who did not buy here/);
  });

  it('runs in the worker, and leaves no row of the list in the queue', async () => {
    const run = await batch();
    expect(await add(run, emails(2))).toMatchObject({ ok: true });
    const jobId = `invite-${id(await latest(run))}`;
    const worker = startComputeWorker(env().REDIS_URL);
    await vi.waitFor(async () => expect((await latest(run)).finishedAt).toBeInstanceOf(Date), { timeout: 10_000 });
    await vi.waitFor(async () => expect(await computeQueue().getJob(jobId)).toBeUndefined());
    await worker.close();
    expect(await studying(run)).toBe(2);
  });
});

describe('who fills a batch (§6.2)', () => {
  // The front desk: a role of the workspace's own with nothing but the batches.
  async function frontDesk(...runs: Run[]) {
    const role = await Role.create({
      name: `Desk ${++n}`,
      description: 'x',
      permissions: ['batches.manage'],
      createdBy: newId(),
    });
    const person = await makeUser();
    const batchIds = runs.map((run) => run._id);
    await Membership.updateOne({ userId: person._id }, { $set: { roleIds: [role._id], 'scope.batchIds': batchIds } });
    return person;
  }

  it('someone who looks after it: by a list, by hand, by a file and with its join link', async () => {
    const [run, other] = [await batch(), await batch()];
    await signInAs(await frontDesk(run));
    expect(await add(run, emails(1))).toMatchObject({ ok: true });
    expect(await addStudents(form({ offeringId: id(run), people: email() }))).toMatchObject({ data: { added: 1 } });
    expect(await setJoinLink(form({ offeringId: id(run), open: 'true' }))).toMatchObject({ ok: true });
    expect(await getJoinLink(id(run))).toMatchObject({ open: true, url: expect.stringContaining('/j/') });
    expect(await getLatestInvite(id(run))).toMatchObject({ state: 'running', rows: 1 });

    const file = form({ offeringId: id(other) });
    file.set('file', new File(['roll_no,action\nX1,add'], 'people.csv', { type: 'text/csv' }));
    const students = { offeringId: id(other), people: email() };
    await expect(add(other, emails(1))).rejects.toThrow(NOT_FOUND);
    await expect(addStudents(form(students))).rejects.toThrow(NOT_FOUND);
    await expect(changeEnrollments(file)).rejects.toThrow(NOT_FOUND);
    await expect(newJoinLink(form({ offeringId: id(other) }))).rejects.toThrow(NOT_FOUND);
    await expect(getJoinLink(id(other))).rejects.toThrow(NOT_FOUND);
    await expect(getLatestInvite(id(other))).rejects.toThrow(NOT_FOUND);
  });

  it('neither an assistant nor a student of it', async () => {
    const [assistant, student] = [await makeUser({ presets: ['assistant'] }), await makeUser()];
    const run = await batch('Maths', { assistantIds: [assistant._id] });
    await enroll(run._id, student._id);
    for (const person of [assistant, student]) {
      await signInAs(person);
      await expect(add(run, emails(1))).rejects.toThrow(NOT_FOUND);
      await expect(getLatestInvite(id(run))).rejects.toThrow(NOT_FOUND);
    }
  });

  it('nothing to show before the first list', async () => {
    expect(await getLatestInvite(id(await batch()))).toBeNull();
  });
});

describe('students of another batch', () => {
  const from = (run: Run, other: Run) => addStudentsFromRun(form({ offeringId: id(run), fromOfferingId: id(other) }));

  it('adds those who learn there now, and leaves them there', async () => {
    const [morning, evening] = [await batch('Morning'), await batch('Evening')];
    const [asha, ravi, gone, suspended, both] = await Promise.all([1, 2, 3, 4, 5].map(() => makeUser()));
    await Promise.all([asha, ravi, suspended, both].map((one) => enroll(morning._id, one._id)));
    await enroll(morning._id, gone._id, 'dropped');
    await enroll(evening._id, both._id);
    await Membership.updateOne({ userId: suspended._id }, { $set: { status: 'suspended' } });
    expect(await from(evening, morning)).toEqual({ ok: true, data: { people: 3 } });
    const job = await waiting(evening);
    // Ravi leaves the institute while the list waits.
    await Membership.deleteOne({ userId: ravi._id });
    await work(job);
    expect(await latest(evening)).toMatchObject({ added: 1, already: 1, invited: 0, failed: 1 });
    expect((await latest(evening)).failures).toMatchObject([
      { person: ravi.name, reason: 'Is not a student here any more.' },
    ]);
    expect(await Enrollment.findOne({ offeringId: evening._id, studentId: asha._id }).lean()).toMatchObject({
      status: 'active',
      source: 'copy',
    });
    expect(await studying(morning)).toBe(4);
    expect(await Membership.countDocuments({ userId: ravi._id })).toBe(0);
    expect(await AuditLog.findOne({ offeringId: id(evening), action: 'run.invited' }).lean()).toMatchObject({
      after: { rows: 3, source: 'copy' },
    });
  });

  it('refuses itself, an empty batch, one the viewer has no part in, and a workspace without batches', async () => {
    const [run, empty, notMine] = [await batch(), await batch(), await batch('Theirs', { facultyIds: [] })];
    await enroll(notMine._id, newId());
    const offered = () => batchesToAddFrom(form({ offeringId: id(run) }));
    const chosen = async () => {
      const answer = await offered();
      return answer.ok ? answer.data.map((one) => one.id) : answer.code;
    };
    expect(await chosen()).not.toContain(id(empty));
    expect(await chosen()).not.toContain(id(notMine));
    const refusal = (message: string) => ({ code: 'VALIDATION', fieldErrors: { fromOfferingId: [message] } });
    expect(await from(run, run)).toMatchObject(refusal('Choose another batch.'));
    expect(await from(run, empty)).toMatchObject(refusal('No one learns in this batch.'));
    await fillRun(empty._id, RUN_INVITE.rows + 1);
    expect(await chosen()).toContain(id(empty));
    expect(await from(run, empty)).toMatchObject(
      refusal('This batch has more than 10,000 students. Add them from a file.'),
    );
    await expect(from(run, notMine)).rejects.toThrow(NOT_FOUND);
    await expect(from(notMine, run)).rejects.toThrow(NOT_FOUND);
    await modulesAre(['core', 'courses']);
    expect(await from(run, empty)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await chosen()).toBe('NOT_FOUND');
  });
});
