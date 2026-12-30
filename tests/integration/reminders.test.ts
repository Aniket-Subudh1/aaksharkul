import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sealData } from 'iron-session';
import type { AnyKeys, Types } from 'mongoose';
import { changeReminderEmails } from '@/app/(auth)/r/[token]/actions';
import { saveReminderEmails } from '@/app/(app)/profile/actions';
import { publishAssessment, updateAssessmentSettings } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { updateSession } from '@/app/(app)/courses/[offeringId]/live/actions';
import { GET, POST } from '@/app/api/reminders/[token]/route';
import { createToken, sealStop } from '@/lib/auth/tokens';
import { getReminderEmails, listOwnReminders } from '@/lib/data/reminders';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { istDayKey, parseIstLocal } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { LiveSession, type LiveSessionDoc } from '@/lib/models/live-session';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Role } from '@/lib/models/role';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { MailSend, ReminderJob } from '@/lib/schemas/jobs';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { startMailWorker } from '@/worker/jobs/mail';
import { findReminders, reminderCheck, reminderDigest } from '@/worker/jobs/reminders';
import {
  enroll,
  makeAssessment,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';

// M23 T9 (INS-06): a class about to start, a test that opened, a batch's day by e-mail, and the link that stops it.

const sendMail = vi.hoisted(() => vi.fn<(message: MailSend) => Promise<void>>(async () => {}));
vi.mock('@/lib/integrations/mail', () => ({ sendMail }));

const MINUTE = 60_000;
const DAY = 86_400_000;
// The clock stands at seven in the morning, in India, of tomorrow.
const TODAY = istDayKey(new Date(Date.now() + DAY));
const at = (time: string, day = TODAY) => parseIstLocal(`${day}T${time}`);
const TOMORROW = istDayKey(new Date(at('07:00').getTime() + DAY));
const YESTERDAY = istDayKey(new Date(at('07:00').getTime() - DAY));
const MODULES = [...KIND_MODULES.institute, 'live', 'batches'] as const;

let worker: ReturnType<typeof startMailWorker>;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: at('07:00') });
  await Workspace.updateOne(
    { _id: TEST_WORKSPACE_ID },
    { $set: { kind: 'institute', modules: [...new Set(MODULES)] } },
  );
  worker = startMailWorker(env().REDIS_URL);
});
beforeEach(() => {
  vi.setSystemTime(at('07:00'));
  sendMail.mockClear();
});
afterAll(async () => {
  vi.useRealTimers();
  await Promise.all([worker.close(), mailQueue().close(), computeQueue().close()]);
  await redis().quit();
});

// Everything the mail queue holds has been worked through.
const settled = () =>
  vi.waitFor(
    async () => {
      const left = await mailQueue().getJobCounts('waiting', 'prioritized', 'active', 'delayed');
      expect(Object.values(left)).toEqual([0, 0, 0, 0]);
    },
    { timeout: 20_000, interval: 20 },
  );
const sent = () => sendMail.mock.calls.map(([message]) => message);
const mailOf = (to: string) => {
  const mail = sent().find((one) => one.to === to);
  if (!mail) throw new Error(`Nothing was sent to ${to}.`);
  return mail;
};

const batch = (title: string, facultyId = newId()) =>
  makeOffering({ title, termId: null, intakeId: null, facultyIds: [facultyId], startsOn: at('00:00') });
const liveClass = (offeringId: Types.ObjectId, title: string, start: Date, over: AnyKeys<LiveSessionDoc> = {}) => {
  const _id = newId();
  return LiveSession.create({
    _id,
    offeringId,
    title,
    scheduledStart: start,
    scheduledEnd: new Date(start.getTime() + 60 * MINUTE),
    roomName: `ls-${String(_id)}`,
    attendanceMode: 'derived',
    createdBy: newId(),
    ...over,
  });
};
const mine = <T>(fn: () => Promise<T>) => withWorkspace(TEST_WORKSPACE_ID, fn);
const ids = (rows: { _id: Types.ObjectId }[]) => rows.map((row) => String(row._id));
const people = (rows: { userId: Types.ObjectId }[]) => rows.map((row) => String(row.userId)).sort();

// What the scheduler's own run adds for a workspace, taken off the queue: no compute worker runs here.
async function asked(name: 'reminderCheck' | 'reminderDigest', workspaceId = TEST_WORKSPACE_ID) {
  await findReminders(name, new Date());
  const jobs = await computeQueue().getJobs(['waiting']);
  const found = jobs.filter((job) => job.name === name && 'workspaceId' in job.data);
  await computeQueue().drain();
  const own = found.filter((job) => 'workspaceId' in job.data && job.data.workspaceId === workspaceId);
  expect(own.length).toBeLessThanOrEqual(1);
  return own[0] ? ReminderJob.parse(own[0].data) : null;
}
const check = async () => {
  const due = await asked('reminderCheck');
  if (due) await mine(() => reminderCheck(due, new Date()));
  await settled();
};
const digest = async () => {
  const due = await asked('reminderDigest');
  if (due) await mine(() => reminderDigest(due, new Date()));
  await settled();
};

describe('the check every five minutes', () => {
  it('finds, in each workspace, only the classes about to start and the tests that just opened', async () => {
    const run = await batch('Find · Morning');
    const [soon, , , , , opened] = [
      await liveClass(run._id, 'Soon', at('07:15')),
      await liveClass(run._id, 'Later', at('07:16')),
      await liveClass(run._id, 'Started', at('07:00')),
      await liveClass(run._id, 'Called off', at('07:10'), { status: 'cancelled' }),
      await liveClass(run._id, 'Told', at('07:10'), { soonNotifiedAt: at('06:55') }),
      await makeAssessment({ offeringId: run._id, opensAt: at('07:00'), closesAt: at('09:00') }),
      await makeAssessment({ offeringId: run._id, opensAt: at('07:01'), closesAt: at('09:00') }),
      await makeAssessment({ offeringId: run._id, opensAt: at('06:00'), closesAt: at('09:00') }),
      await makeAssessment({ offeringId: run._id, opensAt: at('06:30'), closesAt: at('06:50') }),
      await makeAssessment({ offeringId: run._id, opensAt: at('06:30'), closesAt: at('09:00'), status: 'draft' }),
    ];
    await liveClass(run._id, 'A meeting', at('07:10'), { kind: 'meeting', offeringId: undefined });
    const owner = await User.create({ name: 'Second', email: 'second.owner@example.test', status: 'active' });
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: 'Second', email: 'second.owner@example.test' },
      'Second School',
      'institute',
    );
    const theirs = await withWorkspace(other.id, async () => {
      const own = await batch('Theirs');
      return liveClass(own._id, 'Theirs', at('07:05'));
    });

    expect(await asked('reminderCheck')).toEqual({ sessionIds: ids([soon]), assessmentIds: ids([opened]) });
    expect(await asked('reminderCheck', other.id)).toEqual({ sessionIds: ids([theirs]), assessmentIds: [] });
    await Workspace.updateOne({ _id: other.id }, { $set: { status: 'suspended' } });
    expect(await asked('reminderCheck', other.id)).toBeNull();
    await Promise.all([LiveSession, Assessment].map((model) => model.collection.deleteMany({})));
  });

  it('tells a class’s students once, and again when it has moved', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const run = await batch('JEE 2027 · Evening', teacher._id);
    const [asha, ravi, dropped, lapsed, gone] = await Promise.all(Array.from({ length: 5 }, () => makeUser()));
    await Promise.all([enroll(run._id, asha._id), enroll(run._id, ravi._id), enroll(run._id, gone._id)]);
    await enroll(run._id, dropped._id, 'dropped');
    await Enrollment.create({ offeringId: run._id, studentId: lapsed._id, status: 'active', accessUntil: at('06:00') });
    await Membership.updateOne({ userId: gone._id }, { $set: { endsAt: at('00:00') } });
    const session = await liveClass(run._id, 'Kinematics', at('07:12'));
    const told = () =>
      Notification.find({ kind: 'live.soon', href: `/courses/${run._id}/live/${session._id}` })
        .sort({ createdAt: 1 })
        .lean();

    await check();
    const first = await told();
    expect(people(first)).toEqual([asha, ravi].map((p) => String(p._id)).sort());
    expect(first[0].title).toBe('Starts at 7:12 AM: Kinematics (JEE 2027 · Evening)');
    // Gone after a week, where other notices stay for ninety days.
    expect(Math.round((first[0].expiresAt.getTime() - first[0].createdAt.getTime()) / DAY)).toBe(7);
    expect(sent()).toEqual([]);

    // The next check finds nothing, and a fan-out run twice tells nobody twice.
    await check();
    await mailQueue().add('fanout', { kind: 'liveSoon', sessionId: String(session._id) });
    await settled();
    expect(await told()).toHaveLength(2);

    // Renamed, it is not told again; moved, it is, before its new time.
    await signInAs(teacher);
    const input = { offeringId: String(run._id), sessionId: String(session._id), lengthMin: '60' };
    const edit = (title: string, startTime: string) =>
      updateSession({ ...input, title, date: TODAY, startTime, attendanceMode: 'derived' });
    expect(await edit('Kinematics 2', '07:12')).toMatchObject({ ok: true });
    expect((await LiveSession.findById(session._id).lean())?.soonNotifiedAt).toBeInstanceOf(Date);
    expect(await edit('Kinematics 2', '09:00')).toMatchObject({ ok: true });
    await check();
    expect(await told()).toHaveLength(2);
    vi.setSystemTime(at('08:50'));
    await check();
    const again = await told();
    expect(again).toHaveLength(4);
    expect(again[3].title).toBe('Starts at 9:00 AM: Kinematics 2 (JEE 2027 · Evening)');
  });

  it('leaves alone a class that was called off or moved after it was found, and one of a run that is not open', async () => {
    const run = await batch('Changed');
    const student = await makeUser();
    await enroll(run._id, student._id);
    const [off, moved] = [await liveClass(run._id, 'Off', at('07:10')), await liveClass(run._id, 'Moved', at('07:10'))];
    const closed = await batch('Not open yet');
    await enroll(closed._id, student._id);
    await Offering.updateOne({ _id: closed._id }, { $set: { status: 'draft' } });
    const early = await liveClass(closed._id, 'Early', at('07:10'));
    const due = await asked('reminderCheck');
    expect(due?.sessionIds.sort()).toEqual(ids([off, moved, early]).sort());
    await LiveSession.updateOne({ _id: off._id }, { $set: { status: 'cancelled' } });
    await LiveSession.updateOne({ _id: moved._id }, { $set: { scheduledStart: at('12:00') } });
    if (due) await mine(() => reminderCheck(due, new Date()));
    await settled();
    expect(await Notification.countDocuments({ kind: 'live.soon', userId: student._id })).toBe(0);
    expect((await LiveSession.findById(moved._id).lean())?.soonNotifiedAt).toBeNull();
  });

  it('tells everyone who can take a test that opened: a course’s students, or those it, its series or a link gives it', async () => {
    const [run, other] = [await batch('Physics · A'), await batch('Physics · B')];
    const [inRun, inOther, inGroup, bySeries, byLink, outside] = await Promise.all(
      Array.from({ length: 6 }, () => makeUser()),
    );
    await Promise.all([enroll(run._id, inRun._id), enroll(other._id, inOther._id)]);
    const group = await Group.create({ name: 'Droppers', createdBy: newId() });
    await Membership.updateOne({ userId: inGroup._id }, { $set: { groupIds: [group._id] } });
    const window = { opensAt: at('07:00'), closesAt: at('10:00') };
    const quiz = await makeAssessment({ ...window, offeringId: run._id, title: 'Quiz 4' });
    const alone = await makeAssessment({
      ...window,
      offeringId: null,
      ownerIds: [newId()],
      title: 'Mock 1',
      givenTo: { everyone: false, groupIds: [group._id], batchIds: [other._id] },
    });
    const seriesRun = await batch('Physics · C');
    await enroll(seriesRun._id, bySeries._id);
    await TestSeries.create({
      title: 'Mocks',
      testIds: [alone._id],
      givenTo: { batchIds: [seriesRun._id] },
      status: 'published',
      createdBy: newId(),
    });
    await TestGrant.create({ assessmentId: alone._id, userId: byLink._id, linkId: newId(), grantedAt: new Date() });

    await check();
    const of = (href: string) => Notification.find({ kind: 'test.open', href }).lean();
    const course = await of(`/courses/${run._id}/assessments/${quiz._id}`);
    expect(people(course)).toEqual([String(inRun._id)]);
    expect(course[0].title).toMatch(/^Open now, until .*10:00 AM: Quiz 4 \(Physics · A\)$/);
    const own = await of(`/tests/${alone._id}`);
    expect(people(own)).toEqual([inOther, inGroup, bySeries, byLink].map((p) => String(p._id)).sort());
    expect(own[0].title).toMatch(/^Open now, until .*10:00 AM: Mock 1$/);
    expect(await Notification.countDocuments({ kind: 'test.open', userId: outside._id })).toBe(0);
    await check();
    expect(await Notification.countDocuments({ kind: 'test.open' })).toBe(5);
  });

  it('says nothing of a test published when it was open already, and tells of one whose opening moved', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const student = await makeUser();
    const run = await batch('Marks', teacher._id);
    await enroll(run._id, student._id);
    const items = [{ _id: newId(), type: 'text', prompt: { type: 'doc', content: [] }, maxMarks: 5 }];
    const draft = (opensAt: Date) =>
      makeAssessment({
        offeringId: run._id,
        status: 'draft',
        items,
        maxMarks: 5,
        opensAt,
        closesAt: at('20:00'),
        createdBy: teacher._id,
      });
    // Opened within a minute of now, at some second of it, as a lesson's own quiz does.
    const [open, ahead] = [await draft(new Date(at('06:58').getTime() + 12_345)), await draft(at('09:00'))];
    await signInAs(teacher);
    for (const one of [open, ahead]) {
      expect(await publishAssessment({ assessmentId: String(one._id) })).toMatchObject({ ok: true });
    }
    const mark = async (id: Types.ObjectId) => (await Assessment.findById(id).lean())?.openNotifiedAt ?? null;
    expect([await mark(open._id), await mark(ahead._id)]).toEqual([expect.any(Date), null]);
    const settings = (id: Types.ObjectId, opensAt: string) =>
      updateAssessmentSettings({
        assessmentId: String(id),
        title: 'Weekly test',
        opensAt: `${TODAY}T${opensAt}`,
        closesAt: `${TODAY}T20:00`,
      });
    // Saved without another opening, the seconds the form does not show are no move.
    expect(await settings(open._id, '06:58')).toMatchObject({ ok: true });
    await check();
    expect(await Notification.countDocuments({ kind: 'test.open', userId: student._id })).toBe(0);

    vi.setSystemTime(at('09:00'));
    await check();
    expect(await Notification.countDocuments({ kind: 'test.open', userId: student._id })).toBe(1);
    expect(await settings(ahead._id, '11:00')).toMatchObject({ ok: true });
    expect(await mark(ahead._id)).toBeNull();
    await check();
    vi.setSystemTime(at('11:00'));
    await check();
    expect(await Notification.countDocuments({ kind: 'test.open', userId: student._id })).toBe(2);
  });

  it('is only of the modules the workspace has', async () => {
    const student = await makeUser();
    const run = await batch('Modules');
    await enroll(run._id, student._id);
    const window = { opensAt: at('07:00'), closesAt: at('10:00') };
    const [session, quiz, alone, code] = [
      await liveClass(run._id, 'Class', at('07:10')),
      await makeAssessment({ ...window, offeringId: run._id }),
      await makeAssessment({ ...window, offeringId: null, ownerIds: [newId()], givenTo: { batchIds: [run._id] } }),
      await makeAssessment({ ...window, offeringId: run._id, mode: 'lab_record' }),
    ];
    const due = await asked('reminderCheck');
    const without = async (...off: string[]) => {
      await Workspace.updateOne(
        { _id: TEST_WORKSPACE_ID },
        { $set: { modules: MODULES.filter((m) => !off.includes(m)) } },
      );
      if (due) await mine(() => reminderCheck(due, new Date()));
      const [classes, tests] = await Promise.all([
        LiveSession.find({ _id: session._id, soonNotifiedAt: { $ne: null } }, { _id: 1 }).lean(),
        Assessment.find({ _id: { $in: [quiz, alone, code] }, openNotifiedAt: { $ne: null } }, { _id: 1 }).lean(),
      ]);
      return ids([...classes, ...tests]).sort();
    };
    expect(await without('live', 'assessments', 'tests')).toEqual([]);
    expect(await without('live', 'assessments')).toEqual(ids([alone]));
    expect(await without('live')).toEqual(ids([alone, quiz]).sort());
    // A lab record is the lab's, which an institute starts without.
    expect(await without()).toEqual(ids([alone, quiz, session]).sort());
    await settled();
  });
});

describe('the morning e-mail', () => {
  beforeAll(() => Promise.all([LiveSession, Assessment, TestSeries].map((model) => model.collection.deleteMany({}))));

  it('tells each batch’s students once what the day still holds, with the time and the link of each', async () => {
    const [evening, morning, quiet] = [
      await batch('NEET · Evening'),
      await batch('NEET · Morning'),
      await batch('NEET · Quiet'),
    ];
    const [asha, both, silent, left, gone, lapsed] = await Promise.all(Array.from({ length: 6 }, () => makeUser()));
    const { user: noMail } = await makeIdStudent();
    for (const one of [asha, both, silent, noMail]) await enroll(evening._id, one._id);
    // Who left the batch or the workspace, or whose paid access is over, is written to no more.
    await Promise.all([enroll(evening._id, left._id, 'dropped'), enroll(evening._id, gone._id)]);
    await Membership.updateOne({ userId: gone._id }, { $set: { endsAt: at('00:00') } });
    await Enrollment.create({
      offeringId: evening._id,
      studentId: lapsed._id,
      status: 'active',
      accessUntil: at('06:00'),
    });
    await Promise.all([enroll(morning._id, both._id), enroll(quiet._id, asha._id)]);
    await Membership.updateOne({ userId: silent._id }, { $set: { reminderEmails: false } });

    const kinematics = await liveClass(evening._id, 'Kinematics', at('18:00'));
    await liveClass(evening._id, 'Before seven', at('06:30'));
    await liveClass(evening._id, 'Another day', at('18:00', TOMORROW));
    await liveClass(morning._id, 'Cells & tissues', at('08:00'));
    // A run that is not open yet reminds nobody.
    const draft = await batch('NEET · Draft');
    await enroll(draft._id, asha._id);
    await Offering.updateOne({ _id: draft._id }, { $set: { status: 'draft' } });
    await liveClass(draft._id, 'Hidden', at('08:00'));
    const quiz = await makeAssessment({
      offeringId: evening._id,
      title: 'Unit Test 3',
      opensAt: at('10:00'),
      closesAt: at('13:00'),
    });
    const homework = await makeAssessment({
      offeringId: evening._id,
      mode: 'assignment',
      title: 'Homework 2',
      opensAt: at('10:00', YESTERDAY),
      closesAt: at('23:59'),
    });
    // Opened before seven with days to go: told in the app when it did.
    await makeAssessment({
      offeringId: evening._id,
      title: 'Open since six',
      opensAt: at('06:00'),
      closesAt: at('20:00', TOMORROW),
    });
    // On its own, given to the batch by its line and by a series: once. The other one was told the evening before.
    const alone = { offeringId: null, ownerIds: [newId()], opensAt: at('15:00'), closesAt: at('18:00') };
    const mock = await makeAssessment({ ...alone, title: 'Mock 7', givenTo: { batchIds: [evening._id] } });
    const announced = await makeAssessment({
      ...alone,
      title: 'Announced',
      givenTo: { batchIds: [evening._id] },
      reminderSentAt: at('18:00', YESTERDAY),
    });
    await TestSeries.create({
      title: 'Series',
      testIds: [mock._id, announced._id],
      givenTo: { batchIds: [evening._id] },
      status: 'published',
      createdBy: newId(),
    });

    await digest();
    expect(
      sent()
        .map((mail) => `${mail.to} ${mail.subject}`)
        .sort(),
    ).toEqual(
      [
        `${asha.email} Today in NEET · Evening`,
        `${both.email} Today in NEET · Evening`,
        `${both.email} Today in NEET · Morning`,
      ].sort(),
    );
    const mail = mailOf(asha.email);
    const site = `http://test-${TEST_WORKSPACE_ID}.localhost:3000`;
    expect(mail.fromName).toBe('Test workspace');
    expect(mail.text.slice(0, mail.text.indexOf('Stop reminder'))).toBe(
      [
        `Hello ${asha.name},`,
        'Today in NEET · Evening:',
        `10:00 AM to 1:00 PM · Unit Test 3 (Quiz)\n${site}/courses/${evening._id}/assessments/${quiz._id}`,
        `3:00 PM to 6:00 PM · Mock 7 (Quiz)\n${site}/tests/${mock._id}`,
        `6:00 PM · Kinematics (Live class)\n${site}/courses/${evening._id}/live/${kinematics._id}`,
        `Closes 11:59 PM · Homework 2 (Assignment)\n${site}/courses/${evening._id}/assessments/${homework._id}`,
        '',
      ].join('\n\n'),
    );
    expect(sent().find((one) => one.subject.endsWith('Morning'))?.html).toContain('>Cells &#38; tissues</a>');
    // The worker sends what the schema lets through.
    expect(MailSend.parse(mail)).toEqual(mail);

    // A second run the same day writes to nobody, even when the queue has forgotten the first.
    await mailQueue().clean(0, 1_000, 'completed');
    await digest();
    expect(sent()).toHaveLength(3);
    expect((await Offering.findById(evening._id).lean())?.remindedOn).toBe(TODAY);
    // The next day has its own.
    vi.setSystemTime(at('07:00', TOMORROW));
    await digest();
    expect(sent()).toHaveLength(5);
    expect(sent()[4].text).toContain('6:00 PM · Another day (Live class)');
    expect(sent()[4].text).toContain('Closes 8:00 PM · Open since six (Quiz)');
  });

  it('goes on past the first five hundred, each student once', async () => {
    const run = await batch('Large');
    const student = await Membership.findOne({ groupIds: [] }, { roleIds: 1 }).lean();
    if (!student) throw new Error('No student yet.');
    const accounts = await User.insertMany(
      Array.from({ length: 501 }, (_, i) => ({ name: `L${i}`, email: `large${i}@example.test`, status: 'active' })),
    );
    await Membership.insertMany(
      accounts.map((a) => ({ userId: a._id, name: a.name, email: a.email, roleIds: student.roleIds, addedBy: a._id })),
    );
    await Enrollment.insertMany(accounts.map((a) => ({ offeringId: run._id, studentId: a._id, status: 'active' })));
    await liveClass(run._id, 'Everyone', at('12:00'));
    await digest();
    const to = sent()
      .filter((mail) => mail.subject === 'Today in Large')
      .map((mail) => mail.to);
    expect(to).toHaveLength(501);
    expect(new Set(to).size).toBe(501);
  }, 60_000);
});

describe('the link that stops reminders', () => {
  const tokenOf = (mail: MailSend) => /\/r\/(\S+)/.exec(mail.text)?.[1] ?? '';
  const context = (token: string) => ({ params: Promise.resolve({ token }) });
  const press = (token: string) => POST(new Request('http://localhost', { method: 'POST' }), context(token));

  it('needs no sign-in, stops both e-mails of that workspace alone, and turns them on again', async () => {
    const student = await makeUser();
    const run = await batch('Stop');
    await enroll(run._id, student._id);
    await liveClass(run._id, 'One', at('12:00'));
    const owner = await User.create({ name: 'Third', email: 'third.owner@example.test', status: 'active' });
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: 'Third', email: 'third.owner@example.test' },
      'Third School',
      'institute',
    );
    await withWorkspace(other.id, () =>
      Membership.create({ userId: student._id, name: 'S', email: student.email, roleIds: [], addedBy: owner._id }),
    );
    await digest();
    const mail = mailOf(student.email);
    const token = tokenOf(mail);
    const site = `http://test-${TEST_WORKSPACE_ID}.localhost:3000`;
    expect(mail.text).toContain(`Stop reminder e-mails from Test workspace: ${site}/r/${token}`);
    expect(mail.html).toContain(`href="${site}/r/${token}"`);
    expect(mail.unsubscribe).toBe(`${site}/api/reminders/${token}`);

    // Opening it changes nothing: a mail scanner opens every link.
    const opened = await GET(new Request('http://localhost'), context(token));
    expect([opened.status, opened.headers.get('Location')]).toEqual([303, `/r/${token}`]);
    expect(await getReminderEmails(token)).toEqual({ workspace: 'Test workspace', on: true });
    expect((await press(token)).status).toBe(200);
    expect(await getReminderEmails(token)).toEqual({ workspace: 'Test workspace', on: false });
    const inOther = await withWorkspace(other.id, () => Membership.findOne({ userId: student._id }).lean());
    expect(inOther?.reminderEmails).toBe(true);

    // The evening e-mail of a test on its own stops with it; the notice in the app does not.
    const second = await makeUser();
    await enroll(run._id, second._id);
    const mock = await makeAssessment({
      offeringId: null,
      ownerIds: [newId()],
      opensAt: at('10:00', TOMORROW),
      closesAt: at('12:00', TOMORROW),
      givenTo: { batchIds: [run._id] },
    });
    sendMail.mockClear();
    await mailQueue().add('fanout', { kind: 'testTomorrow', assessmentId: String(mock._id) });
    await settled();
    expect(sent().map((one) => one.to)).toEqual([second.email]);
    expect(tokenOf(sent()[0])).not.toBe('');
    expect(await Notification.countDocuments({ kind: 'test.tomorrow', href: `/tests/${mock._id}` })).toBe(2);

    expect(await changeReminderEmails({ token, on: 'true' })).toMatchObject({ ok: true });
    expect(await getReminderEmails(token)).toEqual({ workspace: 'Test workspace', on: true });
    // An e-mail of months ago still works.
    vi.setSystemTime(new Date(at('07:00').getTime() + 400 * DAY));
    expect((await press(token)).status).toBe(200);
  });

  it('is refused when it is not ours, is another kind of link, or names a membership that is gone', async () => {
    const student = await makeUser();
    const member = await Membership.findOne({ userId: student._id }, { _id: 1 }).lean();
    const token = await sealStop(TEST_WORKSPACE_ID, String(member?._id));
    const invite = await createToken({ uid: String(student._id), sv: 0, purpose: 'invite' });
    const elsewhere = await sealStop(String(newId()), String(member?._id));
    const other = await sealData(
      { purpose: 'other', workspaceId: TEST_WORKSPACE_ID, membershipId: String(member?._id) },
      { password: env().SESSION_PASSWORD },
    );
    for (const bad of ['x', `${token.slice(0, -4)}aaaa`, invite, elsewhere, other]) {
      expect((await press(bad)).status).toBe(404);
      expect(await getReminderEmails(bad)).toBeNull();
      expect(await changeReminderEmails({ token: bad, on: 'false' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    }
    expect((await Membership.findById(member?._id).lean())?.reminderEmails).toBe(true);
    await Membership.deleteOne({ _id: member?._id });
    expect((await press(token)).status).toBe(404);
  });
});

describe('the setting on Profile', () => {
  const FIRST = { id: TEST_WORKSPACE_ID, workspace: 'Test workspace' };
  const school = (id: string) => withWorkspace(id, () => Membership.find().lean());
  // The form as it is sent: a hidden field for each workspace shown, a box for each ticked.
  const save = (shown: string[], on: string[]) => {
    const fields = new FormData();
    for (const id of shown) fields.append('shown[]', id);
    for (const id of on) fields.append('on[]', id);
    return saveReminderEmails(fields);
  };

  it('names every place the person learns at, and turns each on or off by itself', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const open = (name: string) =>
      createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name, 'institute');
    const [learnt, guest, taught, joined] = [
      await open('Learnt at'),
      await open('A guest of'),
      await open('Taught at'),
      await open('Joined later'),
    ];
    const student = await makeUser();
    const other = await makeUser();
    const join = (place: { id: string }, preset: 'student' | 'teacher' | null, user = student) =>
      withWorkspace(place.id, async () => {
        const role = preset && (await Role.findOne({ preset }, { _id: 1 }).lean());
        await Membership.create({
          userId: user._id,
          name: user.name,
          email: user.email,
          roleIds: role ? [role._id] : [],
          candidate: preset === null,
          addedBy: owner._id,
        });
      });
    await join(learnt, 'student');
    await join(learnt, 'student', other);
    await join(guest, null);
    await join(taught, 'teacher');
    const LEARNT = { id: learnt.id, workspace: 'Learnt at' };
    const GUEST = { id: guest.id, workspace: 'A guest of' };
    const mine = async () => new Map((await listOwnReminders()).map((row) => [row.id, row]));

    await signInAs(student);
    // Not where they teach: reminders go to those who learn.
    expect(await mine()).toEqual(new Map([FIRST, LEARNT, GUEST].map((place) => [place.id, { ...place, on: true }])));
    // One joined while the form stood open is left as it is; one never shown is not touched.
    await join(joined, 'student');
    expect(await save([FIRST.id, learnt.id, guest.id], [guest.id])).toMatchObject({ ok: true });
    const after = await mine();
    expect([FIRST.id, learnt.id, guest.id, joined.id].map((id) => after.get(id)?.on)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    // Somebody else's stays on, there and everywhere.
    const there = await school(learnt.id);
    expect(there.find((one) => one.userId.equals(other._id))?.reminderEmails).toBe(true);

    // At one school's address: that school alone, whatever the form says.
    await signInAtAddress(student, learnt.slug);
    expect(await listOwnReminders()).toEqual([{ ...LEARNT, on: false }]);
    expect(await save([learnt.id, guest.id], [learnt.id])).toMatchObject({ ok: true });
    expect(await listOwnReminders()).toEqual([{ ...LEARNT, on: true }]);
    await signInAs(student);
    expect((await mine()).get(guest.id)?.on).toBe(true);
  });

  it('is what the morning goes by, and is not there for someone without an e-mail', async () => {
    const student = await makeUser();
    const run = await batch('Profile');
    await enroll(run._id, student._id);
    await liveClass(run._id, 'One', at('12:00'));
    await signInAs(student);
    await save([TEST_WORKSPACE_ID], []);
    await digest();
    expect(sent()).toEqual([]);

    const { user } = await makeIdStudent();
    await signInAs(user);
    expect(await listOwnReminders()).toEqual([]);
  });
});

describe('the message a mailbox gets', () => {
  it('has the headers of one-click unsubscribe, for a reminder alone', async () => {
    const raw: string[] = [];
    vi.doMock('nodemailer', async (original) => {
      const { default: real } = await original<typeof import('nodemailer')>();
      const stream = real.createTransport({ streamTransport: true, buffer: true });
      const keep = async (message: Parameters<typeof stream.sendMail>[0]) => {
        raw.push(String((await stream.sendMail(message)).message));
      };
      return { default: { createTransport: () => ({ sendMail: keep }) } };
    });
    const { sendMail: send } =
      await vi.importActual<typeof import('@/lib/integrations/mail')>('@/lib/integrations/mail');
    const message = { to: 'asha@example.test', subject: 'Today', text: 'Hello', html: '<p>Hello</p>' };
    const unsubscribe = `http://school.localhost:3000/api/reminders/${await sealStop(TEST_WORKSPACE_ID, String(newId()))}`;
    await send({ ...message, unsubscribe });
    await send(message);
    const lines = raw.map((one) => one.replace(/\r\n[ \t]+/g, ' ').split('\r\n'));
    expect(lines[0].filter((line) => line.startsWith('List-'))).toEqual([
      `List-Unsubscribe: <${unsubscribe}>`,
      'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    ]);
    expect(lines[1].filter((line) => line.startsWith('List-'))).toEqual([]);
    vi.doUnmock('nodemailer');
  });
});
