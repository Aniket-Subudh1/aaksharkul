import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { Types } from 'mongoose';

const sendMail = vi.fn<(message: { to: string; subject: string; text: string; html: string }) => Promise<void>>(
  async () => {},
);
vi.mock('@/lib/integrations/mail', () => ({ sendMail }));

type Loaded = {
  mailQueue: typeof import('@/lib/queue').mailQueue;
  redis: typeof import('@/lib/queue').redis;
  User: typeof import('@/lib/models/user').User;
  Course: typeof import('@/lib/models/course').Course;
  Enrollment: typeof import('@/lib/models/enrollment').Enrollment;
  Offering: typeof import('@/lib/models/offering').Offering;
  Program: typeof import('@/lib/models/program').Program;
  Membership: typeof import('@/lib/models/membership').Membership;
  Role: typeof import('@/lib/models/role').Role;
};

let worker: ReturnType<typeof import('@/worker/jobs/mail').startMailWorker>;
let events: QueueEvents;
let m: Loaded;

beforeAll(async () => {
  const { env } = await import('@/lib/env');
  const { db } = await import('@/lib/db');
  const { startMailWorker } = await import('@/worker/jobs/mail');
  m = {
    ...(await import('@/lib/queue')),
    ...(await import('@/lib/models/user')),
    ...(await import('@/lib/models/course')),
    ...(await import('@/lib/models/enrollment')),
    ...(await import('@/lib/models/offering')),
    ...(await import('@/lib/models/program')),
    ...(await import('@/lib/models/membership')),
    ...(await import('@/lib/models/role')),
  };
  await db();
  worker = startMailWorker(env().REDIS_URL);
  events = new QueueEvents('mail', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await events.waitUntilReady();
});

afterAll(async () => {
  await Promise.all([worker.close(), events.close(), m.mailQueue().close()]);
  await m.redis().quit();
});

describe('mail worker', () => {
  it('sends a valid message and fails an invalid one without sending', async () => {
    const message = { to: 'asha@example.org', subject: 'Hello', text: 'Hello', html: '<p>Hello</p>' };

    const sent = await m.mailQueue().add('send', message, { jobId: `mail-test-${process.pid}` });
    await sent.waitUntilFinished(events);
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(message);

    const invalid = await m.mailQueue().add('send', { ...message, to: 'not-an-email' }, { attempts: 1 });
    await expect(invalid.waitUntilFinished(events)).rejects.toThrow();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  // M19 (J3): an invitation to whoever still has no password, a note to an account in use; both name the workspace (the
  // job's) and who added them.
  it('turns an invitation fan-out into an invitation or an added note per person, naming the workspace', async () => {
    sendMail.mockClear();
    const [waiting, other, active, asha, noMail] = await m.User.create([
      { name: 'Waiting', email: 'waiting@example.test', status: 'invited' },
      { name: 'Other', email: 'other@example.test', status: 'invited' },
      { name: 'Active', email: 'active@example.test', status: 'active' },
      { name: 'Asha', email: 'asha.inviter@example.test', status: 'active' },
      // T7b: a student with an ID and no e-mail is left out.
      { name: 'Ritika', status: 'active' },
    ]);
    const userIds = [waiting, other, active, noMail].map((u) => String(u._id));

    const job = await m.mailQueue().add('fanout', { kind: 'invitation', userIds, invitedBy: String(asha._id) });
    await job.waitUntilFinished(events);

    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(3));
    const sent = new Map(sendMail.mock.calls.map(([message]) => [message.to, message]));
    for (const to of ['waiting@example.test', 'other@example.test']) {
      expect(sent.get(to)?.subject).toBe('Asha invited you to Test workspace on Aaksharkul');
      expect(sent.get(to)?.text).toMatch(/http:\/\/localhost:3000\/reset-password\?token=\S+/);
    }
    expect(sent.get('active@example.test')?.subject).toBe('You were added to Test workspace');
    expect(sent.get('active@example.test')?.text).toMatch(/http:\/\/localhost:3000\/home\?w=test-[a-f\d]{24}/);
  });

  // T7b: someone who only studies in the workspace is sent to its address, from its name, to sign in with a code.
  it('invites a student to the address of the workspace, from its name', async () => {
    sendMail.mockClear();
    const student = await m.User.create({ name: 'Meera', email: 'meera.student@example.test', status: 'invited' });
    const role = await m.Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!role) throw new Error('no Student role');
    await m.Membership.create({
      userId: student._id,
      name: 'Meera',
      email: 'meera.student@example.test',
      roleIds: [role._id],
      addedBy: student._id,
    });
    const job = await m.mailQueue().add('fanout', { kind: 'invitation', userIds: [String(student._id)] });
    await job.waitUntilFinished(events);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    const mail = sendMail.mock.calls.at(0)?.[0];
    expect(mail).toMatchObject({
      to: 'meera.student@example.test',
      fromName: 'Test workspace',
      subject: 'You were added to Test workspace',
    });
    expect(mail?.text).toMatch(/Sign in: http:\/\/test-[a-f\d]{24}\.localhost:3000\/login/);
  });

  it('rejects a fan-out with no recipients', async () => {
    const job = await m.mailQueue().add('fanout', { kind: 'invitation', userIds: [] }, { attempts: 1 });
    await expect(job.waitUntilFinished(events)).rejects.toThrow();
  });

  // M20 T9 (SMP-06).
  it('tells each active student of an announcement once, by e-mail and in the app, and nobody of a deleted one', async () => {
    sendMail.mockClear();
    const { Announcement } = await import('@/lib/models/announcement');
    const { Notification } = await import('@/lib/models/notification');
    const course = await m.Course.create({ title: 'Spoken English', status: 'active' });
    const teacher = await m.User.create({ name: 'Meera Iyer', email: 'meera.ann@example.test', status: 'active' });
    await m.Membership.create({
      userId: teacher._id,
      name: 'Meera Iyer',
      email: teacher.email,
      roleIds: [],
      addedBy: teacher._id,
    });
    const offering = await m.Offering.create({
      courseId: course._id,
      category: 'skill',
      credits: { theory: 0, practice: 0, project: 0 },
      title: 'Spoken English',
      facultyIds: [teacher._id],
      status: 'active',
    });
    const [asha, ravi, gone] = await m.User.create([
      { name: 'Asha', email: 'asha.ann@example.test', status: 'active' },
      { name: 'Ravi', email: 'ravi.ann@example.test', status: 'active' },
      { name: 'Gone', email: 'gone.ann@example.test', status: 'active' },
    ]);
    await m.Enrollment.create([
      { offeringId: offering._id, studentId: asha._id, status: 'active' },
      { offeringId: offering._id, studentId: ravi._id, status: 'active' },
      { offeringId: offering._id, studentId: gone._id, status: 'dropped' },
    ]);
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Friday at 5.' }] }] };
    const [post, removed] = await Announcement.create([
      { offeringId: offering._id, authorId: teacher._id, title: 'Class moved', body },
      { offeringId: offering._id, authorId: teacher._id, title: 'Never mind', body, deletedAt: new Date() },
    ]);
    const run = async (id: string, jobId: string) =>
      (await m.mailQueue().add('fanout', { kind: 'announcement', announcementId: id }, { jobId })).waitUntilFinished(
        events,
      );
    await run(String(post._id), `announce-${post._id}-a`);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    await run(String(post._id), `announce-${post._id}-b`);
    await run(String(removed._id), `announce-${removed._id}`);
    const sent = sendMail.mock.calls.map(([message]) => message);
    expect(sent.map((s) => s.to).sort()).toEqual(['asha.ann@example.test', 'ravi.ann@example.test']);
    expect(sent[0]).toMatchObject({ subject: 'Spoken English: Class moved' });
    expect(sent[0].text).toContain('Meera Iyer posted in Spoken English:');
    const notices = await Notification.find({ kind: 'announcement.posted' }, { userId: 1, href: 1 }).lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual([asha._id, ravi._id].map(String).sort());
    expect(notices[0].href).toBe(`/courses/${offering._id}?announcement=${post._id}`);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  // M20 T11c (SMP-14).
  it('sends a notice to two groups once to someone in both, and to no one outside them', async () => {
    sendMail.mockClear();
    const { Announcement } = await import('@/lib/models/announcement');
    const { Notification } = await import('@/lib/models/notification');
    const student = await m.Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!student) throw new Error('no Student role');
    const [evening, weekend] = [new Types.ObjectId(), new Types.ObjectId()];
    const people = await m.User.create([
      { name: 'Both', email: 'both.notice@example.test', status: 'active' },
      { name: 'Evening', email: 'evening.notice@example.test', status: 'active' },
      { name: 'Outside', email: 'outside.notice@example.test', status: 'active' },
    ]);
    const groupsOf = [[evening, weekend], [evening], []];
    await m.Membership.create(
      people.map((p, i) => ({
        userId: p._id,
        name: p.name,
        email: p.email,
        roleIds: [student._id],
        groupIds: groupsOf[i],
        addedBy: p._id,
      })),
    );
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'At 6 pm.' }] }] };
    const notice = await Announcement.create({
      offeringId: null,
      groupIds: [evening, weekend],
      authorId: people[0]._id,
      title: 'Batches move',
      body,
    });
    await (
      await m
        .mailQueue()
        .add('fanout', { kind: 'announcement', announcementId: String(notice._id) }, { jobId: `notice-${notice._id}` })
    ).waitUntilFinished(events);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    const sent = sendMail.mock.calls.map(([message]) => message.to).sort();
    expect(sent).toEqual(['both.notice@example.test', 'evening.notice@example.test']);
    expect(sendMail.mock.calls[0][0].text).toContain('posted a notice:');
    const notices = await Notification.find({ kind: 'notice.posted', href: `/home?notice=${notice._id}` }).lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual([people[0]._id, people[1]._id].map(String).sort());
  });

  // M20b (TST-02).
  it('tells those a test is given to once each, and after a change only those it is new for', async () => {
    sendMail.mockClear();
    const { Assessment } = await import('@/lib/models/assessment');
    const { Notification } = await import('@/lib/models/notification');
    const { TestGrant } = await import('@/lib/models/test-grant');
    const student = await m.Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!student) throw new Error('no Student role');
    const group = new Types.ObjectId();
    const people = await m.User.create([
      { name: 'In the group', email: 'group.given@example.test', status: 'active' },
      { name: 'Group and name', email: 'both.given@example.test', status: 'active' },
      { name: 'By name', email: 'name.given@example.test', status: 'active' },
      { name: 'Later', email: 'later.given@example.test', status: 'active' },
      { name: 'By link', email: 'link.given@example.test', status: 'active' },
    ]);
    const groupsOf = [[group], [group], [], [], []];
    await m.Membership.create(
      people.map((p, i) => ({
        userId: p._id,
        name: p.name,
        email: p.email,
        roleIds: [student._id],
        groupIds: groupsOf[i],
        addedBy: p._id,
      })),
    );
    const test = await Assessment.create({
      offeringId: null,
      ownerIds: [people[0]._id],
      mode: 'written_test',
      title: 'Unit Test 3',
      opensAt: new Date('2027-01-10T04:30:00Z'),
      closesAt: new Date('2027-01-10T07:30:00Z'),
      status: 'published',
      givenTo: { everyone: false, groupIds: [group] },
      createdBy: people[0]._id,
    });
    const by = people[0]._id;
    await TestGrant.create([
      { assessmentId: test._id, userId: people[1]._id, by, grantedAt: new Date() },
      { assessmentId: test._id, userId: people[2]._id, by, grantedAt: new Date() },
      // Someone a link let in knows of the test already: nobody chose them by name.
      { assessmentId: test._id, userId: people[4]._id, linkId: new Types.ObjectId(), grantedAt: new Date() },
    ]);
    const tell = async (run: number) =>
      (
        await m
          .mailQueue()
          .add('fanout', { kind: 'testGiven', assessmentId: String(test._id) }, { jobId: `given-${test._id}-${run}` })
      ).waitUntilFinished(events);
    await tell(1);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(3));
    expect(sendMail.mock.calls.map(([message]) => message.to).sort()).toEqual([
      'both.given@example.test',
      'group.given@example.test',
      'name.given@example.test',
    ]);
    expect(sendMail.mock.calls[0][0].text).toContain('Unit Test 3 is on Sunday 10 Jan, 10:00 AM to 1:00 PM.');
    const href = `/tests/${test._id}`;
    const told = async () =>
      (await Notification.find({ kind: 'test.given', href }, { userId: 1, title: 1 }).lean()).map((n) =>
        String(n.userId),
      );
    expect((await told()).sort()).toEqual([people[0], people[1], people[2]].map((p) => String(p._id)).sort());
    // One more is named: the next run tells only them.
    await TestGrant.create({ assessmentId: test._id, userId: people[3]._id, by, grantedAt: new Date() });
    await tell(2);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(4));
    expect(sendMail.mock.calls[3][0].to).toBe('later.given@example.test');
    expect(await told()).toHaveLength(4);
    // A draft tells nobody.
    await Assessment.updateOne({ _id: test._id }, { $set: { status: 'draft', 'givenTo.everyone': true } });
    await tell(3);
    expect(await told()).toHaveLength(4);
  });

  // COM-03, M23: more people than one page of either list holds, and each of them once however often the job runs.
  it('tells a whole course of an assessment and everyone who took it of its results, once each, by no e-mail', async () => {
    sendMail.mockClear();
    const { Assessment } = await import('@/lib/models/assessment');
    const { Notification } = await import('@/lib/models/notification');
    const { Submission } = await import('@/lib/models/submission');
    const by = new Types.ObjectId();
    const course = await m.Course.create({ title: 'Physics', status: 'active' });
    const offering = await m.Offering.create({
      courseId: course._id,
      category: 'skill',
      title: 'Physics 2027',
      credits: { theory: 1, practice: 0, project: 0 },
      facultyIds: [by],
      status: 'active',
    });
    const students = Array.from({ length: 501 }, () => new Types.ObjectId());
    const dropped = new Types.ObjectId();
    await m.Enrollment.insertMany([
      ...students.map((studentId) => ({ offeringId: offering._id, studentId })),
      { offeringId: offering._id, studentId: dropped, status: 'dropped' },
    ]);
    const test = await Assessment.create({
      offeringId: offering._id,
      mode: 'quiz',
      title: 'Unit quiz 1',
      opensAt: new Date('2027-01-10T04:30:00Z'),
      closesAt: new Date('2027-01-10T07:30:00Z'),
      status: 'draft',
      createdBy: by,
    });
    const run = async (kind: 'assessmentPublished' | 'resultsPublished', n: number) =>
      (
        await m
          .mailQueue()
          .add('fanout', { kind, assessmentId: String(test._id) }, { jobId: `${kind}-${test._id}-${n}` })
      ).waitUntilFinished(events);
    const told = async (kind: 'assessment.published' | 'results.published') =>
      Notification.find({ kind, href: `/courses/${offering._id}/assessments/${test._id}` }).lean();
    // Neither a draft nor a test whose results are not out tells anyone.
    await run('assessmentPublished', 1);
    await Assessment.updateOne({ _id: test._id }, { $set: { status: 'published' } });
    await run('resultsPublished', 1);
    expect([await told('assessment.published'), await told('results.published')]).toEqual([[], []]);

    await run('assessmentPublished', 2);
    await run('assessmentPublished', 3);
    const first = await told('assessment.published');
    expect(first.map((n) => String(n.userId)).sort()).toEqual(students.map(String).sort());
    expect(first[0].title).toBe('Unit quiz 1 — open until 10 Jan 2027, 1:00 PM (Physics 2027)');

    // Whoever took it, one of them twice, and one who has left since.
    const taker = (studentId: Types.ObjectId, attemptNo = 1) => ({
      workspaceId: offering.workspaceId,
      offeringId: offering._id,
      assessmentId: test._id,
      studentId,
      attemptNo,
      status: 'graded',
    });
    const takers = [...students, dropped];
    await Submission.collection.insertMany([...takers.map((id) => taker(id)), taker(students[499], 2)]);
    await Assessment.updateOne({ _id: test._id }, { $set: { status: 'results_published' } });
    await run('resultsPublished', 2);
    await run('resultsPublished', 3);
    const second = await told('results.published');
    expect(second.map((n) => String(n.userId)).sort()).toEqual(takers.map(String).sort());
    expect(second[0].title).toBe('Results: Unit quiz 1 (Physics 2027)');
    expect(sendMail).not.toHaveBeenCalled();
  });

  // M20b (TST-06).
  it('tells those a second chance names, and the members of its groups, once each and by no e-mail', async () => {
    sendMail.mockClear();
    const { Assessment } = await import('@/lib/models/assessment');
    const { Notification } = await import('@/lib/models/notification');
    const student = await m.Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!student) throw new Error('no Student role');
    const group = new Types.ObjectId();
    const people = await m.User.create([
      { name: 'Named', email: 'named.chance@example.test', status: 'active' },
      { name: 'In the group', email: 'group.chance@example.test', status: 'active' },
      { name: 'Named and in the group', email: 'both.chance@example.test', status: 'active' },
      { name: 'Not in it', email: 'none.chance@example.test', status: 'active' },
    ]);
    const groupsOf = [[], [group], [group], []];
    await m.Membership.create(
      people.map((p, i) => ({
        userId: p._id,
        name: p.name,
        email: p.email,
        roleIds: [student._id],
        groupIds: groupsOf[i],
        addedBy: p._id,
      })),
    );
    const chanceId = new Types.ObjectId();
    const test = await Assessment.create({
      offeringId: null,
      ownerIds: [people[3]._id],
      mode: 'written_test',
      title: 'Unit Test 4',
      opensAt: new Date('2027-01-10T04:30:00Z'),
      closesAt: new Date('2027-01-10T07:30:00Z'),
      status: 'published',
      chances: [
        {
          _id: chanceId,
          userIds: [people[0]._id, people[2]._id],
          groupIds: [group],
          opensAt: new Date('2027-01-12T10:30:00Z'),
          closesAt: new Date('2027-01-12T13:30:00Z'),
          by: people[3]._id,
          at: new Date(),
        },
      ],
      createdBy: people[3]._id,
    });
    const tell = async (run: number, chance = chanceId) =>
      (
        await m
          .mailQueue()
          .add(
            'fanout',
            { kind: 'testChance', assessmentId: String(test._id), chanceId: String(chance) },
            { jobId: `chance-${chance}-${run}` },
          )
      ).waitUntilFinished(events);
    await tell(1);
    await tell(2);
    const notices = await Notification.find({ kind: 'test.given', href: `/tests/${test._id}?chance=${chanceId}` })
      .select({ userId: 1, title: 1 })
      .lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual(
      [people[0], people[1], people[2]].map((p) => String(p._id)).sort(),
    );
    expect(notices[0].title).toBe('Unit Test 4: you can take it once more, on Tuesday 12 Jan, 4:00 PM to 7:00 PM.');
    // A chance taken back by the time the job runs tells nobody.
    await tell(3, new Types.ObjectId());
    expect(await Notification.countDocuments({ kind: 'test.given', userId: { $in: people.map((p) => p._id) } })).toBe(
      3,
    );
    expect(sendMail).not.toHaveBeenCalled();
  });

  // M20b (TST-08).
  it('tells everyone who can take a test, the evening before, to sign in today: once each', async () => {
    sendMail.mockClear();
    const { Assessment } = await import('@/lib/models/assessment');
    const { Notification } = await import('@/lib/models/notification');
    const { TestGrant } = await import('@/lib/models/test-grant');
    const { TestSeries } = await import('@/lib/models/test-series');
    const student = await m.Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
    if (!student) throw new Error('no Student role');
    const [group, seriesGroup] = [new Types.ObjectId(), new Types.ObjectId()];
    const people = await m.User.create([
      { name: 'In the group', email: 'group.tomorrow@example.test', status: 'active' },
      { name: 'By link', email: 'link.tomorrow@example.test', status: 'active' },
      { name: 'In the series', email: 'series.tomorrow@example.test', status: 'active' },
      { name: 'Not in it', email: 'none.tomorrow@example.test', status: 'active' },
    ]);
    const groupsOf = [[group], [], [seriesGroup], []];
    await m.Membership.create(
      people.map((p, i) => ({
        userId: p._id,
        name: p.name,
        email: p.email,
        roleIds: [student._id],
        groupIds: groupsOf[i],
        addedBy: p._id,
      })),
    );
    const long = 'Unit Test 5: mechanics, waves and heat, the whole of the first term';
    const test = await Assessment.create({
      offeringId: null,
      ownerIds: [people[3]._id],
      mode: 'written_test',
      title: long,
      opensAt: new Date('2027-01-10T04:30:00Z'),
      closesAt: new Date('2027-01-10T07:30:00Z'),
      status: 'published',
      givenTo: { everyone: false, groupIds: [group] },
      createdBy: people[3]._id,
    });
    await TestGrant.create({
      assessmentId: test._id,
      userId: people[1]._id,
      linkId: new Types.ObjectId(),
      grantedAt: new Date(),
    });
    await TestSeries.create({
      title: 'Sunday Mock Tests',
      testIds: [test._id],
      givenTo: { groupIds: [seriesGroup] },
      status: 'published',
      createdBy: people[3]._id,
    });
    const tell = async (run: number) =>
      (
        await m
          .mailQueue()
          .add(
            'fanout',
            { kind: 'testTomorrow', assessmentId: String(test._id) },
            { jobId: `tomorrow-${test._id}-${run}` },
          )
      ).waitUntilFinished(events);
    await tell(1);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(3));
    expect(sendMail.mock.calls.map(([message]) => message.to).sort()).toEqual([
      'group.tomorrow@example.test',
      'link.tomorrow@example.test',
      'series.tomorrow@example.test',
    ]);
    const advice = 'Sign in once today on the phone or computer you will use, so you do not wait for a code tomorrow.';
    expect(sendMail.mock.calls[0][0].text).toContain(`Tomorrow at 10:00 AM: ${long}.`);
    expect(sendMail.mock.calls[0][0].text).toContain(advice);
    const notices = await Notification.find({ kind: 'test.tomorrow', href: `/tests/${test._id}` })
      .select({ userId: 1, title: 1 })
      .lean();
    expect(notices.map((n) => String(n.userId)).sort()).toEqual(
      [people[0], people[1], people[2]].map((p) => String(p._id)).sort(),
    );
    // In the notice the advice stays whole: the long name gives way.
    expect(notices[0].title).toHaveLength(160);
    expect(notices[0].title.startsWith('Tomorrow at 10:00 AM: Unit Test 5: mechanics')).toBe(true);
    expect(notices[0].title.endsWith(`…. ${advice}`)).toBe(true);
    await tell(2);
    expect(sendMail).toHaveBeenCalledTimes(3);
    expect(await Notification.countDocuments({ kind: 'test.tomorrow', href: `/tests/${test._id}` })).toBe(3);
  });

  it('emails the course plan once to each active student of the offering (COM-01, AC-M02-04)', async () => {
    sendMail.mockClear();
    const departmentId = new Types.ObjectId();
    const program = await m.Program.create({
      code: 'BTCSE',
      name: 'B.Tech CSE',
      departmentId,
      durationSemesters: 8,
      outcomes: [
        { code: 'PO1', kind: 'po', name: 'Engineering knowledge', statement: 'Apply what engineers know.' },
        { code: 'PSO1', kind: 'pso', name: 'Higher education', statement: '' },
      ],
    });
    const course = await m.Course.create({
      code: 'DEMO1602',
      title: 'Programming in C',
      credits: { theory: 1, practice: 2, project: 1 },
      objectives: ['Choose the right structure for a problem'],
      cos: [{ code: 'CO1', statement: 'Explain stacks and queues', bloomLevels: ['understand', 'apply'] }],
      modules: [{ title: 'Arrays', hours: '2+4+2', topics: 'Unit 1: Arrays', practicals: ['Reverse an array'] }],
      textbooks: ['Kernighan and Ritchie'],
      status: 'active',
    });
    const offering = await m.Offering.create({
      courseId: course._id,
      termId: new Types.ObjectId(),
      intakeId: new Types.ObjectId(),
      programId: program._id,
      departmentId,
      category: 'ugc',
      credits: course.credits,
      title: 'DEMO1602 · Programming in C · 2026-ODD',
      facultyIds: [new Types.ObjectId()],
      status: 'active',
      plan: {
        doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Weekly' }] }] },
        version: 1,
      },
      calendar: [{ date: new Date('2026-10-19T18:30:00Z'), topic: 'Stacks', coIds: [course.cos[0]._id] }],
    });
    const [asha, ravi, gone] = await m.User.create([
      { name: 'Asha', email: 'asha.plan@example.test', status: 'active' },
      { name: 'Ravi', email: 'ravi.plan@example.test', status: 'invited' },
      { name: 'Gone', email: 'gone.plan@example.test', status: 'active' },
    ]);
    await m.Enrollment.create([
      { offeringId: offering._id, studentId: asha._id, status: 'active' },
      { offeringId: offering._id, studentId: ravi._id, status: 'active' },
      { offeringId: offering._id, studentId: gone._id, status: 'dropped' },
    ]);
    const payload = { kind: 'coursePlanPublished' as const, offeringId: String(offering._id), version: 1 };

    await (await m.mailQueue().add('fanout', payload, { jobId: `plan-${offering._id}-1-a` })).waitUntilFinished(events);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(2));
    // A re-run of the same version adds no email: the per-student job ids already exist.
    await (await m.mailQueue().add('fanout', payload, { jobId: `plan-${offering._id}-1-b` })).waitUntilFinished(events);

    const sent = sendMail.mock.calls.map(([message]) => message);
    expect(sent.map((s) => s.to).sort()).toEqual(['asha.plan@example.test', 'ravi.plan@example.test']);
    for (const mail of sent) {
      expect(mail.subject).toBe('Course plan: DEMO1602 Programming in C');
      for (const part of ['Course calendar', 'Syllabus', 'Course objectives', 'Course outcomes', 'Program outcomes']) {
        expect(mail.html).toContain(`>${part}</h2>`);
      }
      expect(mail.html).toContain('Stacks');
      expect(mail.html).toContain('Unit 1: Arrays');
      expect(mail.html).toContain('Arrays (2+4+2 hours)');
      expect(mail.html).toContain('Understand, Apply');
      expect(mail.html).toContain('credits 1-2-1');
      // The programme's outcomes by name, in code order.
      expect(mail.html.indexOf('Engineering knowledge')).toBeLessThan(mail.html.indexOf('Higher education'));
      // T7b: students open their course at the workspace's address.
      expect(mail.html).toMatch(new RegExp(`http://test-[a-f\\d]{24}\\.localhost:3000/courses/${offering._id}`));
    }
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});
