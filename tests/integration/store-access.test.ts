import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { askQuestion, completeLesson } from '@/app/(app)/courses/[offeringId]/content/actions';
import { startAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { POST as beacon } from '@/app/api/beacon/route';
import { GET as download } from '@/app/api/files/[...key]/route';
import { accessEnded, assessmentAccess, offeringAccess, seriesAccess } from '@/lib/auth/access';
import { getLesson } from '@/lib/data/content';
import { getMyCourseExtras, getMyPurchase } from '@/lib/data/purchases';
import { db } from '@/lib/db';
import { codeFromBytes } from '@/lib/domain/test-files';
import { istDayKey } from '@/lib/domain/time';
import { buildKey } from '@/lib/domain/uploads';
import { formatDate } from '@/lib/format';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Listing } from '@/lib/models/listing';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { computeQueue, mailQueue, mediaQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { accessNotice, accessNoticeAll } from '@/worker/jobs/store';
import {
  enroll,
  form,
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
  viewerOf,
} from '../factories';

// M21 T20b (STO-16; §10.13; AC-M21-25): what was bought for a time closes at its last moment. Lessons, and tests not
// yet begun, are closed; what was done, the receipt and the certificate stay; an attempt that runs is finished. A
// week before, the learner is told once.

vi.mock('@/lib/integrations/storage', () => ({
  presignDownload: async (key: string) => `https://storage.test/get/${key}`,
  presignUpload: async (key: string) => `https://storage.test/put/${key}`,
  deleteObjects: async () => undefined,
}));

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const SECOND = 1_000;
const DAY = 86_400_000;
// The last moment paid for: an hour from now, so a session made now still holds on either side of it.
const END = new Date(Date.now() + 3_600_000);
const ENDED = `Your access ended on ${formatDate(END)}.`;
// The papers here stay open well past it: a paper that closes in the same second would be refused for that instead.
const closesAt = new Date(END.getTime() + 24 * 3_600_000);

// The clock at one moment, for what is asked inside.
async function at<T>(moment: number, work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ now: moment, toFake: ['Date'] });
  try {
    return await work();
  } finally {
    vi.useRealTimers();
  }
}

const mcq = () => {
  const right = newId();
  return {
    _id: newId(),
    type: 'mcq',
    prompt: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pick B.' }] }] },
    maxMarks: 2,
    coIds: [],
    options: [
      { _id: newId(), text: 'A' },
      { _id: right, text: 'B' },
    ],
    answer: { optionId: right },
  };
};

// A course that is running, its teacher, and a student whose access was bought and runs to `END`.
async function boughtCourse() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser({ presets: ['student'] });
  const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  const moduleId = newId();
  await Offering.updateOne({ _id: offering._id }, { $push: { modules: { _id: moduleId, title: 'Unit 1', order: 1 } } });
  const listing = await Listing.create({
    item: 'course',
    itemId: offering.courseId,
    courseId: offering.courseId,
    offeringId: offering._id,
    slug: `physics-${randomBytes(4).toString('hex')}`,
    title: 'Physics Basics',
    price: 49_900,
    status: 'published',
    publishedAt: new Date(),
  });
  const order = await Order.create({
    ref: codeFromBytes(randomBytes(10)),
    listingId: listing._id,
    item: 'course',
    itemId: offering.courseId,
    offeringId: offering._id,
    access: { kind: 'days', days: 365 },
    title: 'Physics Basics',
    buyerId: student._id,
    learnerId: student._id,
    buyer: { name: student.name, email: student.email, state: 'OD' },
    source: 'link',
    price: 49_900,
    discount: 0,
    amount: 49_900,
    gstBps: 1_800,
    feeBps: 500,
    taxable: 42_288,
    gst: 7_612,
    fee: 2_114,
    share: 40_174,
    status: 'fulfilled',
    paidAt: new Date(),
    gateway: { orderId: `order_Ac${randomBytes(6).toString('hex')}`, method: 'upi' },
    consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
  });
  await Enrollment.create({
    offeringId: offering._id,
    studentId: student._id,
    orderId: order._id,
    source: 'checkout',
    accessUntil: END,
  });
  const lesson = (over: Record<string, unknown> = {}) =>
    Lesson.create({
      offeringId: offering._id,
      moduleId,
      order: 1,
      kind: 'video',
      title: 'Lecture',
      fileKey: buildKey(
        TEST_WORKSPACE_ID,
        'lesson-video',
        String(offering._id),
        String(teacher._id),
        crypto.randomUUID(),
        'video/mp4',
      ),
      fileName: 'lecture.mp4',
      contentType: 'video/mp4',
      size: 1_000,
      durationSec: 100,
      published: true,
      ...over,
    });
  return { teacher, student, offering, oid: String(offering._id), sid: String(student._id), listing, order, lesson };
}

const served = async (key: string) =>
  (await download(new Request('http://localhost:3000/'), { params: Promise.resolve({ key: key.split('/') }) })).status;

beforeAll(async () => {
  await db();
  await Promise.all([Enrollment, TestGrant, Notification, Submission].map((model) => model.createIndexes()));
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close(), mediaQueue().close()]);
});

describe('a course bought for a time (§10.13)', () => {
  it('closes its lessons at the last moment paid for, a second before and after', async () => {
    const w = await boughtCourse();
    const noteKey = buildKey(
      TEST_WORKSPACE_ID,
      'lesson-doc',
      w.oid,
      String(w.teacher._id),
      crypto.randomUUID(),
      'application/pdf',
    );
    const video = await w.lesson({ attachments: [{ key: noteKey, fileName: 'notes.pdf', size: 500 }] });
    const reading = await w.lesson({
      kind: 'link',
      title: 'Reading',
      url: 'https://example.org/read',
      fileKey: undefined,
    });
    const [vid, rid] = [String(video._id), String(reading._id)];
    const watch = () =>
      beacon(
        new Request('http://localhost:3000/api/beacon', {
          method: 'POST',
          body: JSON.stringify({ kind: 'video', lessonId: vid, ranges: [[0, 30]] }),
        }),
      );
    await signInAs(w.student);

    await at(END.getTime() - SECOND, async () => {
      expect(await accessEnded(w.sid, w.oid)).toBeNull();
      expect(await getLesson(w.oid, vid)).toMatchObject({
        ended: null,
        fileKey: video.fileKey,
        fileName: 'lecture.mp4',
        notes: [{ key: noteKey, fileName: 'notes.pdf' }],
      });
      expect(await getLesson(w.oid, rid)).toMatchObject({ ended: null, url: 'https://example.org/read' });
      expect([await served(video.fileKey ?? ''), await served(noteKey)]).toEqual([302, 302]);
      expect((await watch()).status).toBe(204);
      expect(await askQuestion(form({ lessonId: rid, text: 'What is a frame of reference?' }))).toMatchObject({
        ok: true,
      });
    });
    expect((await LessonProgress.findOne({ lessonId: video._id, studentId: w.student._id }).lean())?.progressPct).toBe(
      30,
    );

    // At its moment, and a second after: the lesson is its name alone.
    for (const moment of [END.getTime(), END.getTime() + SECOND]) {
      await at(moment, async () => {
        expect(await accessEnded(w.sid, w.oid)).toEqual(END);
        const closed = await getLesson(w.oid, vid);
        expect(closed).toMatchObject({ id: vid, title: 'Lecture', kind: 'video', ended: END, progressPct: 30 });
        expect([
          closed.fileKey,
          closed.fileName,
          closed.stream,
          closed.frameKey,
          closed.description,
          closed.notes,
        ]).toEqual([null, null, null, null, null, []]);
        expect(await getLesson(w.oid, rid)).toMatchObject({ ended: END, url: null });
        expect([await served(video.fileKey ?? ''), await served(noteKey)]).toEqual([404, 404]);
        expect((await watch()).status).toBe(404);
        expect(await completeLesson(form({ offeringId: w.oid, lessonId: rid }))).toMatchObject({
          code: 'CLOSED',
          message: ENDED,
        });
        expect(await askQuestion(form({ lessonId: rid, text: 'May I still ask?' }))).toMatchObject({
          code: 'CLOSED',
          message: ENDED,
        });
      });
    }
    expect((await LessonProgress.findOne({ lessonId: video._id, studentId: w.student._id }).lean())?.progressPct).toBe(
      30,
    );
    expect(await LessonProgress.exists({ lessonId: reading._id })).toBeNull();

    // Whoever teaches sees the lesson whole, and so does a student who was added and paid for no time.
    const added = await makeUser({ presets: ['student'] });
    await enroll(w.offering._id, added._id);
    await at(END.getTime() + SECOND, async () => {
      await signInAs(w.teacher);
      expect(await getLesson(w.oid, vid)).toMatchObject({ ended: null, fileKey: video.fileKey });
      await signInAs(added);
      expect(await getLesson(w.oid, vid)).toMatchObject({ ended: null, fileKey: video.fileKey });
      expect(await served(video.fileKey ?? '')).toBe(302);
    });
  });

  it('keeps the course, what was done in it, its certificate and its receipt, and offers to buy again while on sale', async () => {
    const w = await boughtCourse();
    const finished = new Date(Date.now() - DAY);
    await Enrollment.updateOne(
      { offeringId: w.offering._id, studentId: w.student._id },
      {
        $set: {
          completedAt: finished,
          certificate: { code: codeFromBytes(randomBytes(10)), issuedAt: finished, fileKey: 'a/key/certificate.pdf' },
        },
      },
    );
    await signInAs(w.student);
    await at(END.getTime() - SECOND, async () => {
      expect(await getMyCourseExtras(w.sid, w.oid)).toMatchObject({ ended: null, again: null });
    });
    await at(END.getTime() + SECOND, async () => {
      expect(await offeringAccess(await viewerOf(w.student), w.oid)).toBe('learn');
      expect(await getMyCourseExtras(w.sid, w.oid)).toEqual({
        completedAt: finished,
        certificate: 'a/key/certificate.pdf',
        ended: END,
        again: `/c/${w.listing.slug}`,
        rating: { ref: w.order.ref, review: null },
      });
      expect(await getMyPurchase(w.sid, w.order.ref, new Date())).toMatchObject({ status: 'paid', amount: 49_900 });
      // Taken off sale, or the workspace's pages hidden: nothing to buy again.
      await Listing.updateOne({ _id: w.listing._id }, { $set: { status: 'unpublished' } });
      expect((await getMyCourseExtras(w.sid, w.oid)).again).toBeNull();
      await Listing.updateOne({ _id: w.listing._id }, { $set: { status: 'published', workspaceActive: false } });
      expect((await getMyCourseExtras(w.sid, w.oid)).again).toBeNull();
    });
  });

  it('lets an attempt that runs across the end be finished, and starts no other', async () => {
    const w = await boughtCourse();
    const quiz = (title: string) =>
      makeAssessment({
        offeringId: w.offering._id,
        title,
        items: [mcq()],
        maxMarks: 2,
        closesAt,
        createdBy: w.teacher._id,
      });
    const [begun, untouched] = [await quiz('Quiz 1'), await quiz('Quiz 2')];
    const start = (id: Types.ObjectId) => startAttempt({ assessmentId: String(id), agree: 'true' });
    await signInAs(w.student);
    await at(END.getTime() - SECOND, async () => {
      expect(await start(begun._id)).toMatchObject({ ok: true });
    });
    await at(END.getTime() + SECOND, async () => {
      // The one that runs goes on; the one not begun is closed; nothing new is written.
      expect(await start(begun._id)).toMatchObject({ ok: true, data: { next: expect.stringContaining('/attempt') } });
      expect(await start(untouched._id)).toMatchObject({ code: 'CLOSED', message: ENDED });
      expect(await assessmentAccess(await viewerOf(w.student), String(begun._id))).toMatchObject({
        access: 'take',
        given: false,
        ended: END,
      });
    });
    expect(await Submission.countDocuments({ studentId: w.student._id })).toBe(1);
  });
});

describe('a test and a series bought for a time (§10.13)', () => {
  it('are theirs until the last moment, and afterwards only what they did is', async () => {
    const owner = await makeUser({ presets: ['teacher'] });
    const test = (title: string) =>
      makeAssessment({
        offeringId: null,
        ownerIds: [owner._id],
        title,
        items: [mcq()],
        maxMarks: 2,
        closesAt,
        createdBy: owner._id,
      });
    const [taken, untaken, inSeries] = [await test('Mock 1'), await test('Mock 2'), await test('Mock 3')];
    const series = await TestSeries.create({
      title: 'Mock series',
      testIds: [inSeries._id],
      status: 'published',
      createdBy: owner._id,
    });
    const buyer = await makeUser({ presets: ['student'] });
    const grant = { userId: buyer._id, grantedAt: new Date(), orderId: newId(), accessUntil: END };
    await TestGrant.create([
      { ...grant, assessmentId: taken._id },
      { ...grant, assessmentId: untaken._id },
      { ...grant, seriesId: series._id },
    ]);
    await signInAs(buyer);
    const viewer = await viewerOf(buyer);
    const reach = (id: Types.ObjectId) => assessmentAccess(viewer, String(id));

    await at(END.getTime() - SECOND, async () => {
      for (const one of [taken, untaken, inSeries]) {
        expect(await reach(one._id)).toMatchObject({ access: 'take', given: true, ended: null });
      }
      expect(await seriesAccess(viewer, String(series._id))).toBe('take');
      expect(await startAttempt({ assessmentId: String(taken._id), agree: 'true' })).toMatchObject({ ok: true });
    });
    await at(END.getTime() + SECOND, async () => {
      // What they began is still theirs to see and to finish; nothing new is started there or anywhere.
      expect(await reach(taken._id)).toMatchObject({ access: 'take', given: false, ended: END });
      expect(await startAttempt({ assessmentId: String(taken._id), agree: 'true' })).toMatchObject({ ok: true });
      await Submission.updateOne(
        { assessmentId: taken._id },
        { $set: { status: 'submitted', submittedAt: new Date() } },
      );
      await taken.updateOne({ $set: { attemptsAllowed: 2 } });
      expect(await startAttempt({ assessmentId: String(taken._id), agree: 'true' })).toMatchObject({
        code: 'CLOSED',
        message: ENDED,
      });
      await expect(reach(untaken._id)).rejects.toMatchObject(NOT_FOUND);
      await expect(reach(inSeries._id)).rejects.toMatchObject(NOT_FOUND);
      await expect(seriesAccess(viewer, String(series._id))).rejects.toMatchObject(NOT_FOUND);
    });
    // A grant with no end, by name or bought for always, is open whatever the clock says.
    await TestGrant.updateOne({ assessmentId: untaken._id, userId: buyer._id }, { $unset: { accessUntil: '' } });
    await at(END.getTime() + SECOND, async () => {
      expect(await reach(untaken._id)).toMatchObject({ given: true, ended: null });
    });
  });
});

describe('the notice a week before (§10.13)', () => {
  it('tells each learner once the day what they bought closes, and nobody whose end is further off', async () => {
    // The tests above left access that ends within the hour: this one starts from none.
    await Promise.all([Enrollment, TestGrant, Notification].map((model) => model.collection.deleteMany({})));
    const now = new Date();
    const inDays = (days: number) => new Date(now.getTime() + days * DAY);
    const [soon, later, left, told, tester] = await Promise.all(
      Array.from({ length: 5 }, () => makeUser({ presets: ['student'] })),
    );
    const course = await makeOffering({ status: 'active', title: 'Physics Basics' });
    const paid = { offeringId: course._id, source: 'checkout' as const, orderId: newId() };
    await Enrollment.create([
      { ...paid, studentId: soon._id, accessUntil: inDays(6) },
      { ...paid, studentId: later._id, accessUntil: inDays(8) },
      { ...paid, studentId: left._id, accessUntil: inDays(6), status: 'dropped' },
      { ...paid, studentId: told._id, accessUntil: inDays(6), accessNoticeAt: inDays(-1) },
    ]);
    const owner = await makeUser({ presets: ['teacher'] });
    const mock = await makeAssessment({
      offeringId: null,
      ownerIds: [owner._id],
      title: 'Mock 1',
      createdBy: owner._id,
    });
    const series = await TestSeries.create({
      title: 'Mock series',
      testIds: [],
      status: 'published',
      createdBy: owner._id,
    });
    const grant = { userId: tester._id, grantedAt: now, orderId: newId() };
    await TestGrant.create([
      { ...grant, assessmentId: mock._id, accessUntil: inDays(2) },
      { ...grant, seriesId: series._id, accessUntil: inDays(7) },
      // One whose test is gone, and one already over: told nothing.
      { ...grant, assessmentId: newId(), accessUntil: inDays(3) },
      { ...grant, userId: later._id, assessmentId: mock._id, accessUntil: inDays(-1) },
    ]);

    await accessNoticeAll(now);
    const job = await computeQueue().getJob(`accessNotice-${TEST_WORKSPACE_ID}-${istDayKey(now)}`);
    expect(job?.name).toBe('accessNotice');
    await job?.remove();

    const notices = () => Notification.find({ kind: 'access.ending' }).sort({ title: 1 }).lean();
    const run = () => withWorkspace(TEST_WORKSPACE_ID, () => accessNotice(now));
    await run();
    expect((await notices()).map((notice) => [String(notice.userId), notice.title, notice.href])).toEqual([
      [String(tester._id), `Your access to Mock 1 ends on ${formatDate(inDays(2))}`, `/tests/${String(mock._id)}`],
      [
        String(tester._id),
        `Your access to Mock series ends on ${formatDate(inDays(7))}`,
        `/tests/series/${String(series._id)}`,
      ],
      [
        String(soon._id),
        `Your access to Physics Basics ends on ${formatDate(inDays(6))}`,
        `/courses/${String(course._id)}`,
      ],
    ]);
    expect((await Enrollment.findOne({ studentId: soon._id }).lean())?.accessNoticeAt).toEqual(now);
    expect((await Enrollment.findOne({ studentId: later._id }).lean())?.accessNoticeAt).toBeUndefined();
    // Run again, it tells nobody again; two days on, the one whose end has come within the week is told.
    await run();
    expect(await notices()).toHaveLength(3);
    await withWorkspace(TEST_WORKSPACE_ID, () => accessNotice(inDays(2)));
    const after = await notices();
    expect(after).toHaveLength(4);
    expect(after.filter((notice) => String(notice.userId) === String(later._id))).toHaveLength(1);
  });
});
