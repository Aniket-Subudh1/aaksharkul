import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { joinCourse } from '@/app/(auth)/j/[token]/actions';
import { addStudents, checkStudents, createCourse, newJoinLink, setJoinLink } from '@/app/(app)/courses/actions';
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
import { switchBrowser } from '../next-request';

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
describe('addStudents', () => {
  it('names the first address that is not whole, or the ID nobody has, and writes nothing', async () => {
    const { offeringId, teacher } = await course();
    const fresh = email('nobody');
    expect(await addStudents(form({ offeringId, people: `${fresh}\nriya@gmail` }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { people: ['“riya@gmail” is not a full e-mail address.'] },
    });
    expect(await addStudents(form({ offeringId, people: `${fresh}\nNOBODY-1` }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { people: ['No student here has the ID NOBODY-1.'] },
    });
    expect(await addStudents(form({ offeringId, people: `${fresh}\n${teacher.email}` }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { people: [`${teacher.email} teaches this course.`] },
    });
    expect(await User.exists({ email: fresh })).toBeNull();
    const lines = Array.from({ length: 51 }, (_, i) => `s${i}@example.com`).join('\n');
    expect(await addStudents(form({ offeringId, people: lines }))).toMatchObject({ code: 'VALIDATION' });
  });

  it('invites someone new, enrolls someone known with a notice, and takes back a dropped student', async () => {
    const { offeringId, offering } = await course();
    const known = await makeUser({ email: email('known') });
    const dropped = await makeUser({ presets: ['student'], email: email('dropped') });
    await enroll(offering._id, dropped._id, 'dropped');
    const fresh = email('fresh');
    const answer = await addStudents(form({ offeringId, people: [fresh, known.email, dropped.email].join('\n') }));
    expect(answer).toEqual({ ok: true, data: { added: 3, already: 0 } });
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
      after: { added: 2, again: 1, already: 0, source: 'list' },
    });
    expect(await addStudents(form({ offeringId, people: known.email }))).toEqual({
      ok: true,
      data: { added: 0, already: 1 },
    });
  });

  it('takes a student by the ID they were given or by roll number, once even if their e-mail is in the list too', async () => {
    const { offeringId } = await course();
    const tag = `${Date.now()}${++run}`;
    const byId = await makeUser({ presets: ['student'] });
    await Membership.updateOne({ userId: byId._id }, { $set: { loginId: `ID${tag}` } });
    const byRoll = await makeUser({ presets: ['student'], rollNo: `RN${tag}`, email: email('roll') });
    expect(await addStudents(form({ offeringId, people: `id${tag}\nrn${tag}\n${byRoll.email}` }))).toEqual({
      ok: true,
      data: { added: 2, already: 0 },
    });
    const active = async () =>
      (await Enrollment.distinct('studentId', { offeringId, status: 'active' })).map(String).sort();
    expect(await active()).toEqual([byId._id, byRoll._id].map(String).sort());
    // One student's ID is another's roll number: a list has the numbers.
    const numbered = await makeUser({ presets: ['student'], rollNo: `BOTH${tag}` });
    const other = await makeUser({ presets: ['student'] });
    await Membership.updateOne({ userId: other._id }, { $set: { loginId: `BOTH${tag}` } });
    expect(await addStudents(form({ offeringId, people: `both${tag}` }))).toMatchObject({ data: { added: 1 } });
    expect(await active()).toEqual([byId._id, byRoll._id, numbered._id].map(String).sort());
  });

  it('says beforehand who is in the course, who teaches it and which ID is nobody’s, to its teacher alone', async () => {
    const { offeringId, offering, teacher } = await course();
    const inside = await makeUser({ presets: ['student'], email: email('inside') });
    await enroll(offering._id, inside._id, 'active');
    const left = await makeUser({ presets: ['student'], email: email('left') });
    await enroll(offering._id, left._id, 'dropped');
    const people = [inside.email, left.email, teacher.email, email('stranger'), 'NOBODY-2'].join('\n');
    expect(await checkStudents(form({ offeringId, people }))).toEqual({
      ok: true,
      data: { [inside.email]: 'in', [teacher.email]: 'teaches', 'NOBODY-2': 'unknown' },
    });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(checkStudents(form({ offeringId, people }))).rejects.toThrow(NOT_FOUND);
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
    expect(await addStudents(form({ offeringId, people: email('late') }))).toMatchObject({
      code: 'CONFLICT',
      message: 'A course holds at most 1,000 students, dropped ones included.',
    });
    await Enrollment.deleteMany({ offeringId });
    await tally('invite-ws', TEST_WORKSPACE_ID, DAY, 10_000);
    expect(await addStudents(form({ offeringId, people: email('busy') }))).toMatchObject({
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
      sold: null,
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
      signedIn: true,
      // Whoever teaches it opens it: the link does not make them its student.
      enrolled: true,
      course: {
        title: 'Spoken English',
        teachers: [teacher.name],
        lessons: 1,
        quizzes: 0,
        videoSec: 0,
        first: [{ title: 'Welcome', durationSec: null, questions: null }],
      },
    });
    switchBrowser(new Map());
    expect(await getJoinLanding(token)).toMatchObject({ signedIn: false, enrolled: false });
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

  // M21: a course sold for money is joined by buying it.
  it('joins nobody for free where the course is sold for money, and leads to the page that sells it', async () => {
    const { offeringId, offering, token } = await course();
    await publish(offeringId);
    const { Listing } = await import('@/lib/models/listing');
    const listing = await Listing.create({
      item: 'course',
      itemId: offering.courseId,
      courseId: offering.courseId,
      offeringId: offering._id,
      slug: `spoken-english-${String(offering._id).slice(-5)}`,
      title: 'Spoken English',
      pricing: 'paid',
      price: 49_900,
      status: 'draft',
    });
    const student = await makeUser({ presets: ['student'] });
    await signInAtAddress(student, slug);
    // A page not yet on sale changes nothing.
    expect((await getJoinLanding(token)).sold).toBeNull();
    await Listing.updateOne({ _id: listing._id }, { $set: { status: 'published', publishedAt: new Date() } });
    expect(await getJoinLanding(token)).toMatchObject({ state: 'open', enrolled: false, sold: `/c/${listing.slug}` });
    expect(await joinCourse(form({ token }))).toMatchObject({
      code: 'CLOSED',
      message: 'This course is on sale. Buy it to join.',
    });
    expect(await Enrollment.countDocuments({ offeringId, studentId: student._id })).toBe(0);
    // Free, the link joins as before; and whoever has it already is not asked to buy.
    await Listing.updateOne({ _id: listing._id }, { $set: { pricing: 'free', price: 0 } });
    expect((await getJoinLanding(token)).sold).toBeNull();
    await expect(joinCourse(form({ token }))).rejects.toMatchObject({
      digest: expect.stringContaining(`;/courses/${offeringId};`),
    });
    await Listing.updateOne({ _id: listing._id }, { $set: { pricing: 'paid', price: 49_900 } });
    await expect(joinCourse(form({ token }))).rejects.toMatchObject({
      digest: expect.stringContaining(`;/courses/${offeringId};`),
    });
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
