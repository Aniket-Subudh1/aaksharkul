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

  it('emails the course plan once to each active student of the offering (COM-01, AC-M02-04)', async () => {
    sendMail.mockClear();
    const departmentId = new Types.ObjectId();
    const program = await m.Program.create({
      code: 'BTCSE',
      name: 'B.Tech CSE',
      departmentId,
      durationSemesters: 8,
      outcomeTitles: [
        { code: 'PSO1', title: 'Higher education' },
        { code: 'PO1', title: 'Engineering knowledge' },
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
      batchId: new Types.ObjectId(),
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
      // Programme outcome titles, in code order.
      expect(mail.html.indexOf('Engineering knowledge')).toBeLessThan(mail.html.indexOf('Higher education'));
      // T7b: students open their course at the workspace's address.
      expect(mail.html).toMatch(new RegExp(`http://test-[a-f\\d]{24}\\.localhost:3000/courses/${offering._id}`));
    }
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});
