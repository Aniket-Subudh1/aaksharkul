import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { joinCourse } from '@/app/(auth)/j/[token]/actions';
import { addStudentsByEmail, createCourse, newJoinLink, setJoinLink } from '@/app/(app)/courses/actions';
import { getJoinLanding, getJoinLink } from '@/lib/data/join';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { tally } from '@/lib/rate-limit';
import type { ModuleKey } from '@/lib/schemas/modules';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { enroll, form, makeUser, newId, signInAs, signInAtAddress, TEST_WORKSPACE_ID } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const DAY = 24 * 60 * 60_000;

let stored: ModuleKey[] = [];
let slug = '';
let run = 0;

beforeAll(async () => {
  await db();
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1, slug: 1 }).lean();
  stored = workspace?.modules ?? [];
  slug = workspace?.slug ?? '';
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored, kind: 'university' } });
});

const email = (name: string) => `${name}.${++run}.${Date.now()}@example.com`;

// A course made from its title, in an Individual's workspace, by a teacher who stays signed in, with a published lesson.
async function course() {
  await Workspace.updateOne(
    { _id: TEST_WORKSPACE_ID },
    { $set: { kind: 'individual', modules: stored.filter((k) => k !== 'structure') } },
  );
  const teacher = await makeUser({ presets: ['teacher'] });
  await signInAs(teacher);
  const made = await createCourse(form({ title: 'Spoken English' }));
  if (!made.ok) throw new Error(made.message);
  const offeringId = made.data.next.split('/').at(-1) ?? '';
  const offering = await Offering.findById(offeringId).lean();
  if (!offering?.joinToken) throw new Error('no link');
  await Lesson.create({
    offeringId: offering._id,
    moduleId: offering.modules[0]._id,
    order: 0,
    kind: 'link',
    title: 'Welcome',
    url: 'https://example.com/welcome',
    published: true,
  });
  return { teacher, offeringId, offering, token: offering.joinToken };
}

const publish = (offeringId: string) => Offering.updateOne({ _id: offeringId }, { $set: { status: 'active' } });

// M20 T6 (SMP-05).
describe('addStudentsByEmail', () => {
  it('names the first line that is not an address and writes nothing', async () => {
    const { offeringId } = await course();
    const fresh = email('nobody');
    expect(await addStudentsByEmail(form({ offeringId, emails: `${fresh}\nnot an address` }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { emails: ["Line 2: 'not an address' is not an e-mail address."] },
    });
    expect(await User.exists({ email: fresh })).toBeNull();
    const lines = Array.from({ length: 51 }, (_, i) => `s${i}@example.com`).join('\n');
    expect(await addStudentsByEmail(form({ offeringId, emails: lines }))).toMatchObject({ code: 'VALIDATION' });
  });

  it('invites someone new, enrolls someone known with a notice, and takes back a dropped student', async () => {
    const { offeringId, offering } = await course();
    const known = await makeUser({ email: email('known') });
    const dropped = await makeUser({ presets: ['student'], email: email('dropped') });
    await enroll(offering._id, dropped._id, 'dropped');
    const fresh = email('fresh');
    const answer = await addStudentsByEmail(
      form({ offeringId, emails: [fresh, known.email, dropped.email].join('\n') }),
    );
    expect(answer).toEqual({ ok: true, data: { message: '3 students added.' } });
    const invited = await User.findOne({ email: fresh }, { status: 1 }).lean();
    expect(invited?.status).toBe('invited');
    expect(await Membership.exists({ userId: invited?._id })).toBeTruthy();
    const active = await Enrollment.find({ offeringId, status: 'active' }, { studentId: 1 }).lean();
    expect(active.map((e) => String(e.studentId)).sort()).toEqual(
      [invited?._id, known._id, dropped._id].map(String).sort(),
    );
    const notices = await Notification.find({ kind: 'course.enrolled' }, { userId: 1, href: 1 }).lean();
    expect(
      notices
        .filter((n) => n.href === `/courses/${offeringId}`)
        .map((n) => String(n.userId))
        .sort(),
    ).toEqual([known._id, dropped._id].map(String).sort());
    const invitations = await mailQueue().getJobs(['waiting', 'prioritized', 'delayed']);
    expect(
      invitations.some(
        (j) => j.name === 'fanout' && 'userIds' in j.data && j.data.userIds.includes(String(invited?._id)),
      ),
    ).toBe(true);
    expect(await AuditLog.findOne({ action: 'enrollment.changed', offeringId }).lean()).toMatchObject({
      after: { added: 2, again: 1, already: 0, source: 'email' },
    });
    expect(await addStudentsByEmail(form({ offeringId, emails: known.email }))).toEqual({
      ok: true,
      data: { message: '0 students added. 1 student was in this course already.' },
    });
  });

  it('stops at the cap and at the day’s invitations', async () => {
    const { offeringId, offering } = await course();
    await Enrollment.insertMany(
      Array.from({ length: MAX_ENROLLMENTS }, () => ({
        offeringId: offering._id,
        studentId: newId(),
        status: 'dropped',
      })),
    );
    expect(await addStudentsByEmail(form({ offeringId, emails: email('late') }))).toMatchObject({
      code: 'CONFLICT',
      message: 'A course holds at most 1,000 students, dropped ones included.',
    });
    await Enrollment.deleteMany({ offeringId });
    await tally('invite-ws', TEST_WORKSPACE_ID, DAY, 10_000);
    expect(await addStudentsByEmail(form({ offeringId, emails: email('busy') }))).toMatchObject({
      code: 'RATE_LIMITED',
    });
    await tally('invite-ws', TEST_WORKSPACE_ID, DAY, -10_000);
  });
});

describe('the join link', () => {
  it('is its teacher’s to turn off and to replace; a new link stops the old one', async () => {
    const { offeringId, token } = await course();
    expect(await getJoinLink(offeringId)).toEqual({
      url: expect.stringContaining(`/j/${token}`),
      open: true,
      draft: true,
    });
    expect(await setJoinLink(form({ offeringId, open: 'false' }))).toEqual({ ok: true, data: undefined });
    expect((await getJoinLink(offeringId)).open).toBe(false);
    expect(await newJoinLink(form({ offeringId }))).toEqual({ ok: true, data: undefined });
    const fresh = (await Offering.findById(offeringId, { joinToken: 1 }).lean())?.joinToken;
    expect(fresh).not.toBe(token);
    await expect(getJoinLanding(token)).rejects.toThrow(NOT_FOUND);
    expect(await AuditLog.countDocuments({ action: 'offering.join_link_changed', offeringId })).toBe(2);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getJoinLink(offeringId)).rejects.toThrow(NOT_FOUND);
    await expect(setJoinLink(form({ offeringId, open: 'true' }))).rejects.toThrow(NOT_FOUND);
  });

  it('shows the course and its steps, never its students, and says when it cannot be joined', async () => {
    const { offeringId, token, teacher } = await course();
    expect(await getJoinLanding(token)).toMatchObject({
      state: 'draft',
      enrolled: false,
      course: { title: 'Spoken English', teachers: [teacher.name], lessons: 1, quizzes: 0 },
    });
    await publish(offeringId);
    expect((await getJoinLanding(token)).state).toBe('open');
    await Offering.updateOne({ _id: offeringId }, { $set: { joinOpen: false } });
    expect((await getJoinLanding(token)).state).toBe('off');
    await expect(getJoinLanding('Zz9_-Zz9_-Zz9_-Zz9_-Zz9_')).rejects.toThrow(NOT_FOUND);
  });
});

describe('joinCourse', () => {
  it('enrolls a student at the address and opens the course; a second time changes nothing', async () => {
    const { offeringId, token } = await course();
    await publish(offeringId);
    const student = await makeUser({ presets: ['student'] });
    await signInAtAddress(student, slug);
    await expect(joinCourse(form({ token }))).rejects.toMatchObject({
      digest: expect.stringContaining(`;/courses/${offeringId};`),
    });
    await expect(joinCourse(form({ token }))).rejects.toMatchObject({
      digest: expect.stringContaining(`;/courses/${offeringId};`),
    });
    expect(await Enrollment.countDocuments({ offeringId, studentId: student._id, status: 'active' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'enrollment.changed', offeringId, actorId: student._id })).toBe(1);
  });

  it('says why a course cannot be joined, and keeps out a student their teacher took out', async () => {
    const { offeringId, offering, token } = await course();
    const student = await makeUser({ presets: ['student'] });
    await signInAtAddress(student, slug);
    expect(await joinCourse(form({ token }))).toMatchObject({
      code: 'CLOSED',
      message: 'This course is not open yet.',
    });
    await publish(offeringId);
    await Offering.updateOne({ _id: offeringId }, { $set: { joinOpen: false } });
    expect(await joinCourse(form({ token }))).toMatchObject({
      code: 'CLOSED',
      message: 'This link is turned off. Ask your teacher for a new one.',
    });
    await Offering.updateOne({ _id: offeringId }, { $set: { joinOpen: true } });
    await enroll(offering._id, student._id, 'dropped');
    expect(await joinCourse(form({ token }))).toMatchObject({
      code: 'CLOSED',
      message: 'Your teacher took you out of this course. Ask them to add you again.',
    });
    await Enrollment.deleteMany({ offeringId });
    await Enrollment.insertMany(
      Array.from({ length: MAX_ENROLLMENTS }, () => ({
        offeringId: offering._id,
        studentId: newId(),
        status: 'dropped',
      })),
    );
    expect(await joinCourse(form({ token }))).toMatchObject({ code: 'CLOSED', message: 'This course is full.' });
  });

  it('leads nowhere once the workspace has no courses', async () => {
    const { offeringId, token } = await course();
    await publish(offeringId);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    const other = await makeUser({ presets: ['student'] });
    await signInAtAddress(other, slug);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored.filter((k) => k !== 'courses') } });
    await expect(joinCourse(form({ token }))).rejects.toThrow(NOT_FOUND);
  });
});
