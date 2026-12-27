import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { joinCourse } from '@/app/(auth)/j/[token]/actions';
import { addStudents, changeEnrollments, createCourse, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { giveTest } from '@/app/(app)/tests/actions';
import { giveSeries } from '@/app/(app)/tests/series/actions';
import { setHandLimit } from '@/app/(platform)/platform/actions';
import { assertHandRoom, handRoomFor, handStanding } from '@/lib/data/hand-limit';
import { getHandStanding } from '@/lib/data/people';
import { getWorkspace } from '@/lib/data/platform';
import { db } from '@/lib/db';
import { codeFromBytes } from '@/lib/domain/test-files';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import type { ModuleKey } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import {
  enroll,
  form,
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';

// M21 T20b (STO-19, D22; §10.14; J15; AC-M21-27): up to 100 students added by hand are free. Whoever bought here
// never counts; the list that would go past the limit is refused as a whole, before anything is written; and nobody
// already there is taken out.

const FULL = (used: number) =>
  `You have ${used} students who did not buy here. That is what is free. Students who buy here never count. Write to us to add more.`;

let stored: ModuleKey[] = [];
let slug = '';
let run = 0;
const email = (name: string) => `${name}.${++run}.${Date.now()}@example.com`;
const here = <T>(work: () => Promise<T>) => withWorkspace(TEST_WORKSPACE_ID, work);
const used = async () => (await here(handStanding))?.used ?? 0;
// What is free is set so that `room` more people fit.
const leaveRoom = async (room: number) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: (await used()) + room } });

// A sale that stands: an order by which this person learns here.
const bought = (learner: { _id: Types.ObjectId; name: string; email?: string | null }, amount = 49_900) =>
  Order.create({
    ref: codeFromBytes(randomBytes(10)),
    listingId: newId(),
    item: 'course',
    itemId: newId(),
    offeringId: newId(),
    access: { kind: 'always' },
    title: 'Physics Basics',
    buyerId: learner._id,
    learnerId: learner._id,
    buyer: { name: learner.name, email: learner.email ?? 'buyer@example.test', state: 'OD' },
    source: 'link',
    price: amount,
    discount: 0,
    amount,
    gstBps: 1_800,
    feeBps: 500,
    taxable: 0,
    gst: 0,
    fee: 0,
    share: 0,
    status: 'fulfilled',
    paidAt: new Date(),
    consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
  });

// A course made by a teacher who stays signed in, running, with a join link.
async function course() {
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
  await Offering.updateOne({ _id: offeringId }, { $set: { status: 'active' } });
  return { teacher, offeringId, offering, token: offering.joinToken };
}

beforeAll(async () => {
  await db();
  await Promise.all([Enrollment, TestGrant, Order].map((model) => model.createIndexes()));
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1, slug: 1 }).lean();
  stored = workspace?.modules ?? [];
  slug = workspace?.slug ?? '';
  await Workspace.updateOne(
    { _id: TEST_WORKSPACE_ID },
    { $set: { kind: 'individual', modules: stored.filter((key) => key !== 'structure') } },
  );
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $unset: { handLimit: '' } });
});

afterAll(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { kind: 'university', modules: stored } });
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('who counts as added by hand (§10.14)', () => {
  it('counts a student in a course or a test no sale gave them, who never bought here', async () => {
    const before = await used();
    const run1 = await makeOffering({ status: 'active' });
    const run2 = await makeOffering({ status: 'active' });
    const student = () => makeUser({ presets: ['student'] });
    // Added by e-mail to a course; joined by the join link; given a test by name: each counts.
    const [added, joined, named] = [await student(), await student(), await student()];
    await enroll(run1._id, added._id);
    await Enrollment.create({ offeringId: run1._id, studentId: joined._id, source: 'link' });
    await TestGrant.create({ assessmentId: newId(), userId: named._id, by: newId(), grantedAt: new Date() });
    // Bought one course and was added by hand to another; took a course listed as free: neither counts.
    const [buyer, free] = [await student(), await student()];
    await bought(buyer);
    await Enrollment.create({ offeringId: run1._id, studentId: buyer._id, source: 'checkout', orderId: newId() });
    await enroll(run2._id, buyer._id);
    await bought(free, 0);
    await Enrollment.create({ offeringId: run1._id, studentId: free._id, source: 'checkout', orderId: newId() });
    // Added, then taken out of their only course; has an account and no course yet: nothing runs for them.
    const [left] = [await student(), await student()];
    await enroll(run1._id, left._id, 'dropped');
    // A teacher who is also put in a course; someone a test's link let in; a student whose time here is suspended.
    const teacher = await makeUser({ presets: ['teacher'] });
    await enroll(run1._id, teacher._id);
    const candidate = await makeUser({ candidate: true });
    await TestGrant.create({ assessmentId: newId(), userId: candidate._id, linkId: newId(), grantedAt: new Date() });
    // A student of the workspace who opened a test by its link: the link gave it, nobody named them.
    const byLink = await student();
    await TestGrant.create({ assessmentId: newId(), userId: byLink._id, linkId: newId(), grantedAt: new Date() });
    const suspended = await student();
    await enroll(run1._id, suspended._id);
    await Membership.updateOne({ userId: suspended._id }, { $set: { status: 'suspended' } });
    // Refunded, then taken back by hand: no purchase stands, so they count.
    const again = await student();
    const order = await bought(again);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'refunded' } });
    await Enrollment.create({ offeringId: run1._id, studentId: again._id, source: 'single' });

    expect(await used()).toBe(before + 4);
    // 100 are free unless the superadmin has set another number.
    expect(await here(handStanding)).toEqual({ used: before + 4, limit: 100 });
    // For whoever adds people, and nobody else.
    const manager = await makeUser({ presets: ['owner'] });
    await signInAs(manager);
    expect(await here(getHandStanding)).toEqual({ used: before + 4, limit: 100 });
    await signInAs(teacher);
    await expect(here(getHandStanding)).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_/) });

    // Those who would newly count take room; those who already count, and those who bought here, take none.
    await leaveRoom(1);
    const stranger = await student();
    const ask = (...people: { _id: Types.ObjectId }[]) =>
      here(() => handRoomFor(people.map((person) => person._id))).then((answer) => answer.fits);
    expect(await ask(added, joined, buyer, free)).toBe(true);
    expect(await ask(stranger)).toBe(true);
    expect(await ask(stranger, left)).toBe(false);
    expect(await ask(stranger, buyer, added)).toBe(true);
    expect(await here(() => handRoomFor([], 2))).toMatchObject({ fits: false, room: 1 });
    await expect(here(() => assertHandRoom([stranger._id, left._id]))).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'You can add 1 more.',
    });
    // A University has no limit by hand.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { kind: 'university' }, $unset: { handLimit: '' } });
    expect(await here(handStanding)).toBeNull();
    expect(await here(() => handRoomFor([], 5_000))).toMatchObject({ fits: true });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { kind: 'individual' } });
  });
});

describe('adding people at the limit (J15)', () => {
  it('refuses a list as a whole before anything is written, and takes nobody out', async () => {
    const { offeringId } = await course();
    const add = (...people: string[]) => addStudents(form({ offeringId, people: people.join('\n') }));
    await leaveRoom(2);
    const start = await used();
    const three = [email('a'), email('b'), email('c')];
    expect(await add(...three)).toMatchObject({ code: 'CONFLICT', message: 'You can add 2 more.' });
    // Nobody was made a member, enrolled or written to.
    expect(await User.countDocuments({ email: { $in: three } })).toBe(0);
    expect(await Enrollment.countDocuments({ offeringId })).toBe(0);

    expect(await add(three[0], three[1])).toMatchObject({ ok: true });
    expect(await used()).toBe(start + 2);
    expect(await Enrollment.find({ offeringId }).distinct('source')).toEqual(['invite']);
    // The next one is refused in plain words.
    expect(await add(three[2])).toMatchObject({ code: 'CONFLICT', message: FULL(start + 2) });
    // Someone who bought here, and someone who already counts, go in: neither takes room.
    const buyer = await makeUser({ presets: ['student'] });
    await bought(buyer);
    expect(await add(buyer.email ?? '', three[0])).toMatchObject({ ok: true });
    expect(await used()).toBe(start + 2);
    expect(await Enrollment.countDocuments({ offeringId, status: 'active' })).toBe(3);

    // A smaller number takes nobody out; it only stops the next.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { handLimit: 1 } });
    expect(await Enrollment.countDocuments({ offeringId, status: 'active' })).toBe(3);
    expect(await add(three[2])).toMatchObject({
      code: 'CONFLICT',
      message: `You have ${start + 2} students who did not buy here. 1 are free. Students who buy here never count. Write to us to add more.`,
    });
  });

  it('counts a student taken back, one who joins by the link, one in a file and one given a test by name', async () => {
    const { teacher, offeringId, token } = await course();
    const out = await makeUser({ presets: ['student'] });
    const dropped = await Enrollment.create({
      offeringId,
      studentId: out._id,
      status: 'dropped',
      source: 'checkout',
      orderId: newId(),
      accessUntil: new Date(Date.now() - 86_400_000),
      accessNoticeAt: new Date(Date.now() - 8 * 86_400_000),
    });
    const back = () => setEnrollmentStatus({ offeringId, enrollmentId: String(dropped._id), status: 'active' });
    const listed = await makeUser({ presets: ['student'], rollNo: `R${randomBytes(3).toString('hex')}` });
    const file = () =>
      changeEnrollments(
        form({
          offeringId,
          file: new File([`rollno,action\n${listed.rollNo ?? ''},add\n`], 'students.csv', { type: 'text/csv' }),
        }),
      );
    const test = await makeAssessment({ offeringId: null, ownerIds: [teacher._id], createdBy: teacher._id });
    const pupil = await makeUser({ presets: ['student'] });
    const give = () => giveTest({ assessmentId: String(test._id), to: 'chosen', 'userIds[]': [String(pupil._id)] });
    const series = await TestSeries.create({ title: 'Mock series', testIds: [], createdBy: teacher._id });
    const giveAll = () => giveSeries({ seriesId: String(series._id), to: 'chosen', 'userIds[]': [String(pupil._id)] });
    const joiner = await makeUser({ presets: ['student'] });
    const join = async () => {
      await signInAtAddress(joiner, slug);
      return joinCourse(form({ token }));
    };

    // Nothing is free now: each way in is refused, the teacher in their words and the learner in a learner's.
    await leaveRoom(0);
    const start = await used();
    await signInAs(teacher);
    expect(await back()).toMatchObject({ code: 'CONFLICT', message: FULL(start) });
    expect(await file()).toMatchObject({ code: 'CONFLICT', message: FULL(start) });
    expect(await give()).toMatchObject({ code: 'CONFLICT', message: FULL(start) });
    expect(await giveAll()).toMatchObject({ code: 'CONFLICT', message: FULL(start) });
    expect(await join()).toMatchObject({
      code: 'CLOSED',
      message: 'This course cannot take more students for now. Ask your teacher.',
    });
    expect(await Enrollment.countDocuments({ offeringId, status: 'active' })).toBe(0);
    expect(await TestGrant.countDocuments({ assessmentId: test._id })).toBe(0);

    // With room, each goes in and each counts: four more.
    await leaveRoom(4);
    await signInAs(teacher);
    expect(await back()).toMatchObject({ ok: true });
    expect(await file()).toMatchObject({ ok: true });
    expect(await give()).toMatchObject({ ok: true });
    // Named once already, the same student takes no more room for a series.
    expect(await giveAll()).toMatchObject({ ok: true });
    await expect(join()).rejects.toMatchObject({ digest: expect.stringContaining(`;/courses/${offeringId};`) });
    expect(await used()).toBe(start + 4);
    // Each enrolment says how the student came in. Taken back by hand, nothing of the old purchase stays to close
    // the course on them.
    const kept = await Enrollment.find({ offeringId }).lean();
    const sourceOf = (id: Types.ObjectId) => kept.find((e) => e.studentId.equals(id))?.source;
    expect([sourceOf(out._id), sourceOf(listed._id), sourceOf(joiner._id)]).toEqual(['single', 'csv', 'link']);
    const taken = kept.find((e) => e.studentId.equals(out._id));
    expect([taken?.status, taken?.orderId, taken?.accessUntil, taken?.accessNoticeAt]).toEqual([
      'active',
      undefined,
      undefined,
      undefined,
    ]);
    // Taking someone out is never refused.
    await signInAs(teacher);
    await leaveRoom(0);
    expect(
      await setEnrollmentStatus({ offeringId, enrollmentId: String(dropped._id), status: 'dropped' }),
    ).toMatchObject({
      ok: true,
    });
  });
});

describe('the superadmin’s limit (STO-19)', () => {
  it('is set for one workspace, with no limit for an empty box, and written to its activity log', async () => {
    const superadmin = await makeUser({ presets: ['owner'] });
    await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
    const set = (limit: string) => setHandLimit(form({ workspaceId: TEST_WORKSPACE_ID, limit }));
    const kept = async () => (await Workspace.findById(TEST_WORKSPACE_ID, { handLimit: 1 }).lean())?.handLimit;
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await set('500')).toMatchObject({ ok: false });
    expect(await kept()).toBeUndefined();

    await signInAs(superadmin);
    expect(await set('-1')).toMatchObject({ code: 'VALIDATION', fieldErrors: { limit: ['Use 0 to 10,00,000.'] } });
    expect(await set('2.5')).toMatchObject({ code: 'VALIDATION', fieldErrors: { limit: ['Use a whole number.'] } });
    expect(await set('500')).toEqual({ ok: true, data: undefined });
    expect(await kept()).toBe(500);
    expect((await getWorkspace(TEST_WORKSPACE_ID))?.hand).toMatchObject({ limit: 500 });
    expect(await set('')).toEqual({ ok: true, data: undefined });
    expect(await kept()).toBeNull();
    expect((await getWorkspace(TEST_WORKSPACE_ID))?.hand).toBeNull();
    const audits = await AuditLog.find({ workspaceId: TEST_WORKSPACE_ID, action: 'workspace.hand_limit' })
      .sort({ at: 1, _id: 1 })
      .lean();
    expect(audits.map((entry) => [entry.before, entry.after])).toEqual([
      [{ limit: 100 }, { limit: 500 }],
      [{ limit: 500 }, { limit: null }],
    ]);
    expect(await setHandLimit(form({ workspaceId: String(newId()), limit: '5' }))).toMatchObject({ code: 'NOT_FOUND' });
  });
});
