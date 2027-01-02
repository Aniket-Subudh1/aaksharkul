import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { Types, type AnyKeys } from 'mongoose';
import { getSubmissionForGrading } from '@/lib/data/assessments';
import { pastFiles } from '@/lib/data/past-files';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { startComputeWorker } from '@/worker/jobs/compute';
import { makeAssessment, makeUser, newId, paperFields, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M27 (HON-06, AC-M27-08): what is past its time goes, and nothing else. The bucket here is a list of names, each with
// the day it was written.
const { bucket } = vi.hoisted(() => ({ bucket: new Map<string, Date>() }));
vi.mock('@/lib/integrations/storage', () => ({
  listObjects: vi.fn(async (prefix: string) =>
    [...bucket].filter(([key]) => key.startsWith(prefix)).map(([key, modifiedAt]) => ({ key, modifiedAt, size: 10 })),
  ),
  deleteObjects: vi.fn(async (keys: string[]) => keys.forEach((key) => bucket.delete(key))),
}));

const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, Submission].map(async (m) => {
      await m.createCollection();
      await m.createIndexes();
    }),
  );
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

beforeEach(async () => {
  bucket.clear();
  await Promise.all([Assessment.deleteMany({}), Submission.deleteMany({})]);
});

async function tonight() {
  const job = await computeQueue().add('proctorRetention', {}, { jobId: `retention-${crypto.randomUUID()}` });
  await job.waitUntilFinished(queueEvents);
}

const put = (key: string, days: number) => {
  bucket.set(`${TEST_WORKSPACE_ID}/${key}`, ago(days));
  return `${TEST_WORKSPACE_ID}/${key}`;
};
const left = () => [...bucket.keys()].toSorted();

const question = { _id: newId(), type: 'file' as const, prompt: doc('Hand in your sheet.'), maxMarks: 5 };
const makeTest = (over: AnyKeys<AssessmentDoc> = {}) =>
  makeAssessment({ mode: 'assignment', items: [question], maxMarks: 5, opensAt: ago(800), closesAt: ago(1), ...over });

// An attempt handed in so many days ago (null: still being written), with these files in its answer.
async function attempt(
  test: { _id: Types.ObjectId },
  handedIn: number | null,
  keys: string[] = [],
  over: AnyKeys<SubmissionDoc> = {},
) {
  return Submission.create({
    assessmentId: test._id,
    studentId: (await makeUser())._id,
    attemptNo: 1,
    status: handedIn === null ? 'in_progress' : 'submitted',
    startedAt: ago((handedIn ?? 0) + 1),
    deadlineAt: ago(handedIn ?? -1),
    submittedAt: handedIn === null ? null : ago(handedIn),
    ...(await paperFields(test._id, [question])),
    answers: {
      [String(question._id)]: {
        files: keys.map((key) => ({ key, fileName: 'sheet.pdf', contentType: 'application/pdf', size: 10 })),
      },
    },
    ...over,
  });
}

describe('a locked paper', () => {
  const pack = (settledAt: Date | null) => ({ sha256: 'a'.repeat(64), bytes: 1, packedAt: ago(40), settledAt });
  const files = (test: { _id: Types.ObjectId }) =>
    ['pack', 'small', 'pool'].map((kind) => put(`packs/${test._id}/${'a'.repeat(64)}.${kind}`, 40));

  it('goes 30 days after the last window of its test closed, with every file of it', async () => {
    const over = await makeTest({ closesAt: ago(31), pack: pack(ago(31)) });
    const recent = await makeTest({ closesAt: ago(29), pack: pack(ago(29)) });
    // Closed long ago, but one student's second chance only last week; and one whose sheets are not all in.
    const chance = { _id: newId(), userIds: [newId()], opensAt: ago(8), closesAt: ago(7), by: newId(), at: ago(9) };
    const again = await makeTest({ closesAt: ago(60), chances: [chance], pack: pack(ago(59)) });
    const awaited = await makeTest({ closesAt: ago(31), pack: pack(null) });
    files(over);
    const stay = [...files(recent), ...files(again), ...files(awaited)].toSorted();
    await tonight();
    expect(left()).toEqual(stay);
    expect((await Assessment.findById(over._id).lean())?.pack).toBeNull();
    for (const test of [recent, again, awaited]) {
      expect((await Assessment.findById(test._id).lean())?.pack?.sha256).toBe('a'.repeat(64));
    }
  });

  it('stays when its test was opened again since it was looked at', async () => {
    const test = await makeTest({ closesAt: ago(31), pack: pack(ago(31)) });
    const stay = files(test).toSorted();
    for await (const past of pastFiles(new Date())) {
      await Assessment.updateOne({ _id: test._id }, { $set: { 'pack.settledAt': null } });
      await past.erase();
    }
    expect(left()).toEqual(stay);
    expect((await Assessment.findById(test._id).lean())?.pack).not.toBeNull();
  });
});

describe('answer files and sealed sheets', () => {
  const answer = (test: { _id: Types.ObjectId }, name: string, days: number) =>
    put(`submission/${test._id}/${newId()}/${name}.pdf`, days);
  const sheet = (test: { _id: Types.ObjectId }, of: Types.ObjectId, days: number, hash = 'b') =>
    put(`sheets/${test._id}/${of}-${hash.repeat(64)}.json`, days);

  it('go a year after the hand-in where no results went out, and nothing an attempt within its year holds', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const test = await makeTest({ offeringId: null, ownerIds: [teacher._id], closesAt: new Date(Date.now() + DAY) });
    const old = await attempt(test, 366, [answer(test, 'old', 370)], { sheetKey: 'set below' });
    await Submission.updateOne({ _id: old._id }, { $set: { sheetKey: sheet(test, old._id, 366) } });
    // What came late for it stands in a second sheet; a file it was not handed in with was taken out of the answer.
    sheet(test, old._id, 360, 'c');
    answer(test, 'taken-out', 371);
    const [early, first] = [answer(test, 'early', 400), answer(test, 'first', 390)];
    const recent = await attempt(test, 364, [early]);
    await attempt(test, null, [first]);
    const other = await makeTest();
    const stay = [
      early,
      first,
      sheet(test, recent._id, 364),
      // A sheet that is not brought in yet, a file just uploaded, and one of a test nobody handed in.
      sheet(test, newId(), 0),
      answer(test, 'now', 0),
      answer(other, 'theirs', 500),
    ].toSorted();
    await tonight();
    expect(left()).toEqual(stay);
    const gone = await Submission.findById(old._id).lean();
    expect(gone).toMatchObject({ status: 'submitted', sheetKey: null, filesDeletedAt: expect.any(Date) });
    // What was handed in is still said, by its name.
    expect(gone?.answers?.[String(question._id)]?.files).toMatchObject([{ fileName: 'sheet.pdf' }]);
    expect((await Submission.findById(recent._id).lean())?.filesDeletedAt).toBeNull();

    await signInAs(teacher);
    expect((await getSubmissionForGrading(String(test._id), String(old._id))).submission.filesDeletedAt).toEqual(
      gone?.filesDeletedAt,
    );
  });

  it('stay while an attempt within its year has them only in an answer that came late, or in the one before it', async () => {
    const test = await makeTest();
    await attempt(test, 366);
    const [late, before] = [answer(test, 'late', 370), answer(test, 'before', 372)];
    const named = (key: string) => ({
      answer: { files: [{ key, fileName: 'sheet.pdf', contentType: 'application/pdf', size: 10 }] },
    });
    await attempt(test, 364, [], {
      lateAnswers: {
        ...{ heardAt: ago(365), arrivedAt: ago(364), newestAt: ago(364), open: false },
        answers: { [String(question._id)]: named(late) },
        before: { [String(question._id)]: named(before) },
        decision: { counted: false, at: ago(363), by: newId(), reason: 'Too late' },
      },
    });
    answer(test, 'taken-out', 371);
    await tonight();
    expect(left()).toEqual([late, before].toSorted());
  });

  it('wait for a year after the results, or after the hand-in where that came later', async () => {
    const test = await makeTest({ status: 'results_published', resultsPublishedAt: ago(364) });
    const first = await attempt(test, 500, [answer(test, 'first', 500)]);
    await tonight();
    expect(left()).toHaveLength(1);
    await Assessment.updateOne({ _id: test._id }, { $set: { resultsPublishedAt: ago(366) } });
    // A second chance after the results: its own year.
    const second = answer(test, 'second', 20);
    await attempt(test, 20, [second]);
    await tonight();
    expect(left()).toEqual([second]);
    expect((await Submission.findById(first._id).lean())?.filesDeletedAt).not.toBeNull();
  });
});

describe('camera pictures', () => {
  const camera = {
    fullscreen: false,
    camera: true,
    snapshotEverySec: 60,
    blockCopy: false,
    hardLimit: 3,
    penaltyEach: 0,
  };
  async function watched(test: { _id: Types.ObjectId }, handedIn: number) {
    const made = await attempt(test, handedIn);
    const key = put(`proctor-snapshot/${made._id}/${made.studentId}/one.jpg`, handedIn);
    // One that was sent and never noted.
    put(`proctor-snapshot/${made._id}/${made.studentId}/two.jpg`, handedIn);
    await Submission.updateOne({ _id: made._id }, { $set: { 'proctor.snapshots': [{ key, at: ago(handedIn) }] } });
    return made;
  }
  const of = (one: { _id: Types.ObjectId }) => left().filter((key) => key.includes(String(one._id)));

  it('go the chosen days after the results, or after the hand-in where that came later', async () => {
    const test = await makeTest({ proctoring: camera, status: 'results_published', resultsPublishedAt: ago(89) });
    const first = await watched(test, 100);
    const second = await watched(test, 10);
    await tonight();
    expect(left()).toHaveLength(4);
    await Assessment.updateOne({ _id: test._id }, { $set: { resultsPublishedAt: ago(91) } });
    await tonight();
    expect(of(first)).toEqual([]);
    expect(of(second)).toHaveLength(2);
    expect((await Submission.findById(first._id).lean())?.proctor).toMatchObject({
      snapshots: [],
      snapshotsDeletedAt: expect.any(Date),
    });
    // The test closed yesterday, so another attempt's pictures are still to come to their end.
    expect((await Assessment.findById(test._id).lean())?.snapshotsDeletedAt).toBeNull();
    await Assessment.updateOne({ _id: test._id }, { $set: { closesAt: ago(95) } });
    // Brought in some days after the close: its pictures' time is counted from there, and the test waits for it.
    await tonight();
    expect(of(second)).toHaveLength(2);
    expect((await Assessment.findById(test._id).lean())?.snapshotsDeletedAt).toBeNull();
    await Submission.updateOne({ _id: second._id }, { $set: { submittedAt: ago(95) } });
    await tonight();
    expect(left()).toEqual([]);
    expect((await Assessment.findById(test._id).lean())?.snapshotsDeletedAt).toBeInstanceOf(Date);
  });

  it('go a year after the hand-in where the results never went out', async () => {
    const test = await makeTest({ proctoring: camera });
    const old = await watched(test, 366);
    const recent = await watched(test, 364);
    await tonight();
    expect(of(old)).toEqual([]);
    expect(of(recent)).toHaveLength(2);
  });
});
