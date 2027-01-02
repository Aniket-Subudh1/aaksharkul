import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { Types } from 'mongoose';
import {
  gradeSubmission,
  publishResults,
  requestTestFile,
  saveResultRules,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import {
  saveAnswer,
  startAttempt,
  submitAttempt,
} from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { getAssessmentPage, getTestResults } from '@/lib/data/assessments';
import { workspaceUrl } from '@/lib/auth/address';
import { getCertificate } from '@/lib/data/results';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestFile } from '@/lib/models/test-file';
import { TestStats } from '@/lib/models/test-stats';
import { Workspace } from '@/lib/models/workspace';
import type { TestFileKind } from '@/lib/schemas/assessment';
import { BRAND } from '@/lib/schemas/common';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  enroll,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  openedMarks,
  paperFields,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';
import { pdfText } from '../pdf-text';

// TP-12: the worker's files land here instead of storage. M25: a workspace's logo is read from it, a small JPEG here.
const { objects, deleted, logo } = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  deleted: [] as string[],
  logo: Buffer.from(
    '/9j/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAgT/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCIACR//9k=',
    'base64',
  ),
}));
vi.mock('@/lib/integrations/storage', () => ({
  uploadFromFile: async (key: string, path: string) => {
    const { readFile } = await import('node:fs/promises');
    objects.set(key, await readFile(path));
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
  },
  presignDownload: async (key: string) => `https://storage.test/get/${key}`,
  readObject: async () => logo,
}));

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const MIN = 60_000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const ESSAY =
  'A binary search tree keeps every key in the left subtree smaller than the node and every key in the right subtree larger, so an inorder walk visits the keys in ascending order and a search halves the work at each step.';

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, AuditLog, Course, Enrollment, Notification, Offering, Submission, TestStats, TestFile].map(
      async (m) => {
        await m.createCollection();
        await m.createIndexes();
      },
    ),
  );
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

// A course with CO1 and CO2, taught by `faculty`, with four students and a head of department; a published quiz with
// two one-answer questions (2 marks each, CO1 and CO2, with explanations) and a written one (2 marks, CO2).
async function world(over: Partial<AssessmentDoc> = {}) {
  const [co1, co2] = [newId(), newId()];
  const course = await makeCourse({
    cos: [
      { _id: co1, code: 'CO1', statement: 'Explain.' },
      { _id: co2, code: 'CO2', statement: 'Apply.' },
    ],
  });
  const faculty = await makeUser({ presets: ['teacher'] });
  const offering = await makeOffering({ courseId: course._id, facultyIds: [faculty._id], category: 'skill' });
  const students = await Promise.all(Array.from({ length: 4 }, () => makeUser()));
  // M19: one who oversees every course reads the class without changing it (a head of department now runs theirs).
  const reader = await makeUser({ presets: ['dean'] });
  await Promise.all(students.map((s) => enroll(offering._id, s._id)));
  const [q1, q2, q3, right1, wrong1, right2, wrong2] = Array.from({ length: 7 }, newId);
  const quiz = await makeAssessment({
    offeringId: offering._id,
    createdBy: faculty._id,
    maxMarks: 6,
    items: [
      {
        _id: q1,
        type: 'mcq',
        prompt: doc('Which traversal sorts a BST?'),
        maxMarks: 2,
        coIds: [co1],
        explanation: doc('Inorder visits left, root, right.'),
        options: [
          { _id: right1, text: 'Inorder' },
          { _id: wrong1, text: 'Preorder' },
        ],
        answer: { optionId: right1 },
      },
      {
        _id: q2,
        type: 'mcq',
        prompt: doc('What is 7 / 2 in C?'),
        maxMarks: 2,
        coIds: [co2],
        options: [
          { _id: right2, text: '3' },
          { _id: wrong2, text: '3.5' },
        ],
        answer: { optionId: right2 },
      },
      { _id: q3, type: 'text', prompt: doc('Explain a BST.'), maxMarks: 2, coIds: [co2] },
    ],
    ...over,
  });
  return {
    faculty,
    reader,
    students,
    offering,
    aid: String(quiz._id),
    q: { q1: String(q1), q2: String(q2), q3: String(q3) },
    o: { right1: String(right1), wrong1: String(wrong1), right2: String(right2), wrong2: String(wrong2) },
  };
}
type World = Awaited<ReturnType<typeof world>>;

// `who` takes the quiz with these answers and hands in; the written answer is then marked `written` by faculty.
async function take(
  w: World,
  who: { _id: Types.ObjectId; sessionVersion: number },
  answers: { q1: string; q2: string; text: string },
  written: number,
) {
  await signInAs(who);
  expect(await startAttempt({ assessmentId: w.aid, agree: 'true' })).toMatchObject({
    ok: true,
    data: { next: expect.stringContaining('/attempt') },
  });
  const sid = String((await Submission.findOne({ assessmentId: w.aid, studentId: who._id }).lean())?._id);
  await saveAnswer({ submissionId: sid, itemId: w.q.q1, answer: { type: 'mcq', optionId: answers.q1 } });
  await saveAnswer({ submissionId: sid, itemId: w.q.q2, answer: { type: 'mcq', optionId: answers.q2 } });
  await saveAnswer({
    submissionId: sid,
    itemId: w.q.q3,
    answer: { type: 'text', text: JSON.stringify(doc(answers.text)) },
  });
  await expect(submitAttempt({ submissionId: sid })).rejects.toMatchObject({ digest: expect.any(String) });
  await signInAs(w.faculty);
  const scores = (await Submission.findById(sid).lean())?.scores ?? {};
  await gradeSubmission({
    submissionId: sid,
    'item[]': [w.q.q1, w.q.q2, w.q.q3],
    'was[]': await openedMarks(sid, [w.q.q1, w.q.q2, w.q.q3]),
    'marks[]': [String(scores[w.q.q1]?.marks ?? 0), String(scores[w.q.q2]?.marks ?? 0), String(written)],
    'comment[]': ['', '', ''],
    'criterion[]': [],
    'criterionMarks[]': [],
  });
  return sid;
}

async function statsFor(aid: string, after = new Date(0)) {
  await expect
    .poll(async () => (await TestStats.findById(aid).lean())?.computedAt?.getTime() ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(after.getTime());
  return TestStats.findById(aid).lean();
}

const rules = (w: World, over: Record<string, string | string[]> = {}) =>
  form({
    assessmentId: w.aid,
    release: 'manual',
    'bandLabel[]': ['Recommended', 'Waitlist'],
    'bandMin[]': ['75', '50'],
    ...over,
  });

describe('result rules (TP-11)', () => {
  it('are saved by whoever manages the test, with bands highest first', async () => {
    const w = await world();
    await signInAs(w.reader);
    await expect(saveResultRules(rules(w))).rejects.toMatchObject({ digest: NOT_FOUND });
    await signInAs(w.faculty);
    expect(await saveResultRules(rules(w, { 'bandMin[]': ['75', ''] }))).toMatchObject({ code: 'VALIDATION' });
    expect(await saveResultRules(rules(w, { 'bandMin[]': ['60', '60'] }))).toMatchObject({ code: 'VALIDATION' });
    expect(
      await saveResultRules(
        rules(w, { leaderboard: 'true', 'bandLabel[]': ['Waitlist', 'Recommended'], 'bandMin[]': ['50', '75'] }),
      ),
    ).toMatchObject({ ok: true });
    expect((await Assessment.findById(w.aid).lean())?.results).toMatchObject({
      release: 'manual',
      leaderboard: true,
      showAnswers: false,
      bands: [
        { label: 'Recommended', minPct: 75 },
        { label: 'Waitlist', minPct: 50 },
      ],
      setBy: w.faculty._id,
    });
  });

  it('show a person their marks at once only with the "at once" rule, and the key only when allowed', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveResultRules(rules(w, { release: 'instant' }));
    await take(w, w.students[0], { q1: w.o.wrong1, q2: w.o.right2, text: 'A tree.' }, 1);
    await signInAs(w.students[0]);
    const page = await getAssessmentPage(w.aid);
    const result = page.view === 'student' ? page.result : null;
    expect(result).toMatchObject({ total: 3, pct: 50, band: 'Waitlist', standing: null, leaderboard: null });
    expect(result?.items[0]).toMatchObject({ given: 'Preorder', correct: null, explanation: null });

    await signInAs(w.faculty);
    await saveResultRules(rules(w, { release: 'instant', showAnswers: 'true', showExplanations: 'true' }));
    await signInAs(w.students[0]);
    const shown = await getAssessmentPage(w.aid);
    expect(shown.view === 'student' && shown.result?.items[0]).toMatchObject({
      given: 'Preorder',
      correct: 'Inorder',
      explanation: doc('Inorder visits left, root, right.'),
    });
    expect(shown.view === 'student' && shown.result?.outcomes).toEqual([
      { code: 'CO1', statement: 'Explain.', marks: 0, maxMarks: 2 },
      { code: 'CO2', statement: 'Apply.', marks: 3, maxMarks: 4 },
    ]);

    const manual = await world();
    await take(manual, manual.students[0], { q1: manual.o.right1, q2: manual.o.right2, text: 'A tree.' }, 2);
    await signInAs(manual.students[0]);
    const hidden = await getAssessmentPage(manual.aid);
    expect(hidden.view === 'student' && hidden.result).toBeNull();
  });
});

describe('published results (TP-11)', () => {
  it('rank everyone, analyse each question, flag alike answers and show the leaderboard', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveResultRules(rules(w, { leaderboard: 'true' }));
    const [a, b, c, d] = w.students;
    await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: ESSAY }, 2);
    await take(w, b, { q1: w.o.right1, q2: w.o.wrong2, text: ESSAY.toUpperCase() }, 2);
    await take(w, c, { q1: w.o.wrong1, q2: w.o.right2, text: 'It is a tree.' }, 1);
    await take(w, d, { q1: w.o.wrong1, q2: w.o.wrong2, text: 'I do not know.' }, 0);
    await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
    await signInAs(w.faculty);
    expect(await publishResults({ assessmentId: w.aid })).toMatchObject({ ok: true });
    const stats = await statsFor(w.aid);
    expect(stats).toMatchObject({ takers: 4, highestPct: 100, flagged: 2, histogram: [1, 0, 0, 0, 0, 1, 1, 0, 0, 1] });
    expect(stats?.items.find((item) => String(item.key) === w.q.q1)).toMatchObject({
      correctPct: 50,
      wrongPick: { text: 'Preorder', pct: 50 },
    });
    expect(stats?.leaderboard.map((row) => [row.rank, row.total])).toEqual([
      [1, 6],
      [2, 4],
      [3, 3],
      [4, 0],
    ]);

    await signInAs(c);
    const page = await getAssessmentPage(w.aid);
    expect(page.view === 'student' && page.result).toMatchObject({
      standing: { rank: 3, of: 4, percentile: 38 },
      band: 'Waitlist',
    });
    expect(page.view === 'student' && page.result?.leaderboard?.find((row) => row.you)).toMatchObject({ rank: 3 });

    // The analysis is the staff's; whoever oversees the class reads it, a student does not.
    await signInAs(w.reader);
    expect((await getTestResults(w.aid)).stats?.takers).toBe(4);
    await signInAs(a);
    await expect(getTestResults(w.aid)).rejects.toMatchObject({ digest: NOT_FOUND });
    expect((await Submission.findOne({ assessmentId: w.aid, studentId: a._id }).lean())?.similar).toMatchObject([
      { score: 1 },
    ]);
  }, 60_000);

  // M23 (INS-05): the sheets are read a page at a time, from the highest total down, however they lie in the database.
  it('tell a question the best got right from one the weakest did, whatever order they handed in', async () => {
    const [q1, q2] = [newId(), newId()];
    const items = [q1, q2].map((_id) => ({ _id, type: 'mcq', prompt: doc('Pick one.'), maxMarks: 10 }));
    const test = await makeAssessment({ offeringId: null, mode: 'written_test', maxMarks: 100, items });
    const sheet = await paperFields(test._id, items);
    // Ten takers with 5, 15 … 95 marks, the weakest first: the best three have q1 right, the weakest three q2.
    await Submission.create(
      Array.from({ length: 10 }, (_, i) => ({
        assessmentId: test._id,
        offeringId: null,
        studentId: newId(),
        attemptNo: 1,
        status: 'graded' as const,
        total: 5 + 10 * i,
        scores: {
          [String(q1)]: { marks: i >= 7 ? 10 : 0, by: 'auto' },
          [String(q2)]: { marks: i < 3 ? 10 : 0, by: 'auto' },
        },
        ...sheet,
        startedAt: new Date(),
        submittedAt: new Date(),
        deadlineAt: new Date(),
      })),
    );
    await computeQueue().add('testStats', { assessmentId: String(test._id) });
    const stats = await statsFor(String(test._id));
    expect(stats).toMatchObject({ takers: 10, averagePct: 50, highestPct: 95 });
    expect(new Map(stats?.items.map((item) => [String(item.key), [item.correctPct, item.discrimination]]))).toEqual(
      new Map([
        [String(q1), [30, 1]],
        [String(q2), [30, -1]],
      ]),
    );
  }, 60_000);

  it('follow a regrade after they are out', async () => {
    const w = await world();
    const [a, b] = w.students;
    await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: 'x' }, 2);
    const sid = await take(w, b, { q1: w.o.wrong1, q2: w.o.right2, text: 'y' }, 0);
    await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
    await signInAs(w.faculty);
    await publishResults({ assessmentId: w.aid });
    const first = await statsFor(w.aid);
    expect((await Submission.findById(sid).lean())?.rank).toBe(2);
    // Two marks more, given at once, put b level with a.
    await gradeSubmission({
      submissionId: sid,
      'item[]': [w.q.q1, w.q.q2, w.q.q3],
      'was[]': await openedMarks(sid, [w.q.q1, w.q.q2, w.q.q3]),
      'marks[]': ['2', '2', '2'],
      'comment[]': ['', '', ''],
      'criterion[]': [],
      'criterionMarks[]': [],
    });
    await statsFor(w.aid, first?.computedAt);
    expect((await Submission.findById(sid).lean())?.rank).toBe(1);
  }, 60_000);

  it('go out by themselves once closed and fully marked, in the name of whoever chose that', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveResultRules(rules(w, { release: 'on_close' }));
    const sid = await take(w, w.students[0], { q1: w.o.right1, q2: w.o.right2, text: 'x' }, 2);
    await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
    // A hand-in still waiting for marks holds them back.
    await Submission.updateOne({ _id: sid }, { $set: { status: 'submitted' } });
    const sweep = async () => {
      const job = await computeQueue().add('assessmentSweep', {}, { jobId: `test-sweep-${crypto.randomUUID()}` });
      await job.waitUntilFinished(queueEvents);
    };
    await sweep();
    expect((await Assessment.findById(w.aid).lean())?.status).toBe('published');
    await Submission.updateOne({ _id: sid }, { $set: { status: 'graded' } });
    await sweep();
    expect((await Assessment.findById(w.aid).lean())?.status).toBe('results_published');
    expect(await AuditLog.findOne({ entityId: w.aid, action: 'assessment.results_published' }).lean()).toMatchObject({
      actorId: w.faculty._id,
      reason: 'Published by its release rule',
    });
    expect(await mailQueue().getJob(`resultsPublished-${w.aid}`)).toBeDefined();
  });
});

// Every file in an .xlsx (a zip), read through its central directory.
function unzip(zip: Buffer): string {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const texts: string[] = [];
  for (let at = zip.readUInt32LE(end + 16), n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    texts.push((method === 8 ? inflateRawSync(data) : data).toString('utf8'));
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return texts.join('\n');
}

// The rows of an .xlsx file's first sheet, each cell by the heading of its column.
function sheetRows(zip: Buffer): Record<string, string>[] {
  const files = unzip(zip);
  const shared = [...(files.match(/<sst[^]*?<\/sst>/)?.[0] ?? '').matchAll(/<si>([^]*?)<\/si>/g)].map(([, si]) =>
    [...si.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, text]) => text).join(''),
  );
  const rows = [...(files.match(/<sheetData>[^]*?<\/sheetData>/)?.[0] ?? '').matchAll(/<row [^]*?<\/row>/g)].map(
    ([row]) =>
      new Map(
        [...row.matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(?:<f>[^<]*<\/f>)?(?:<v>([^<]*)<\/v>)?/g)].map(
          ([, column, kind, value = '']) => [column, kind.includes('t="s"') ? shared[Number(value)] : value] as const,
        ),
      ),
  );
  const [header, ...rest] = rows;
  return rest.map((row) =>
    Object.fromEntries([...(header ?? [])].map(([column, heading]) => [heading, row.get(column) ?? ''])),
  );
}

const get = (key: string) =>
  download(new Request(`http://localhost:3000/api/files/${key}`), { params: Promise.resolve({ key: key.split('/') }) });

async function madeFile(
  filter: { assessmentId: string; kind: TestFileKind; submissionId: string | null },
  after?: Date,
) {
  await expect
    .poll(
      async () => {
        const file = await TestFile.findOne(filter).lean();
        return file?.status === 'ready' && (!after || (file.madeAt?.getTime() ?? 0) > after.getTime());
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const file = await TestFile.findOne(filter).lean();
  const bytes = objects.get(file?.key ?? '');
  if (!file?.key || !bytes) throw new Error('The file was not stored.');
  return { file, key: file.key, bytes };
}

describe('files made from the results (TP-12)', () => {
  it('give a taker a scorecard and, above the threshold, a certificate anyone can check', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveResultRules(rules(w, { certificateFrom: '75' }));
    const [a, b] = w.students;
    const sid = await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: ESSAY }, 2);
    await take(w, b, { q1: w.o.wrong1, q2: w.o.right2, text: 'A tree.' }, 1);
    await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
    await signInAs(w.faculty);
    await publishResults({ assessmentId: w.aid });
    await statsFor(w.aid);
    const certificate = { assessmentId: w.aid, kind: 'certificate' } as const;
    const scorecard = { assessmentId: w.aid, kind: 'scorecard' } as const;

    // Staff export, but scorecards and certificates are for the people who took it; 50 % earns none.
    expect(await requestTestFile(form(certificate))).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(b);
    const low = await getAssessmentPage(w.aid);
    expect(low.view === 'student' && low.result?.files).toEqual({
      scorecard: { state: 'ask', failed: false },
      certificate: null,
    });
    expect(await requestTestFile(form(certificate))).toMatchObject({ code: 'FORBIDDEN' });
    expect(await requestTestFile(form({ assessmentId: w.aid, kind: 'results_xlsx' }))).toMatchObject({
      code: 'FORBIDDEN',
    });

    await signInAs(a);
    expect(await requestTestFile(form(certificate))).toMatchObject({ ok: true });
    expect(await requestTestFile(form(scorecard))).toMatchObject({ ok: true });
    const cert = await madeFile({ ...certificate, submissionId: sid });
    const card = await madeFile({ ...scorecard, submissionId: sid });
    expect(cert.key).toMatch(new RegExp(`^${TEST_WORKSPACE_ID}/test-file/${w.aid}/${a._id}/[\\w-]+\\.pdf$`));
    const code = (await Submission.findById(sid).lean())?.certificateCode ?? '';
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(cert.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    const printed = pdfText(cert.bytes);
    expect(printed).toContain('CERTIFICATE OF ACHIEVEMENT');
    expect(printed).toContain(a.name);
    expect(printed).toContain('and scored 100%, ranking 1st of 2 students, with the rating');
    expect(printed).toContain('Recommended.');
    expect(printed).toContain(`/v/${code}`);
    // Ours, as every workspace's files are without the own-domain add-on.
    expect(printed).toContain(`Verify: ${new URL(env().APP_URL).host}/v/${code}`);
    expect(printed).toContain(`${BRAND.product}Issuing platform`);
    const scored = pdfText(card.bytes);
    expect(scored).toContain(`${BRAND.product.toUpperCase()}Scorecard`);
    expect(scored).toContain(`Made by ${BRAND.product} on `);
    expect(scored).toContain('6 / 6');
    expect(scored).toContain('Which traversal sorts a BST?');
    // The rules hide the right answers, so the scorecard does too.
    expect(scored).not.toContain('Right answer');

    const page = await getAssessmentPage(w.aid);
    expect(page.view === 'student' && page.result?.files).toEqual({
      scorecard: { state: 'ready', href: `/api/files/${card.key}`, madeAt: card.file.madeAt },
      certificate: { state: 'ready', href: `/api/files/${cert.key}`, madeAt: cert.file.madeAt },
    });
    expect(await getCertificate(code)).toMatchObject({
      name: a.name,
      pct: 100,
      band: 'Recommended',
      standing: { rank: 1, of: 2 },
      valid: true,
      issuedBy: null,
    });

    // The person and the test's staff download it; another taker does not.
    expect((await get(cert.key)).headers.get('location')).toBe(`https://storage.test/get/${cert.key}`);
    await signInAs(w.faculty);
    expect((await get(cert.key)).status).toBe(302);
    await signInAs(b);
    expect((await get(cert.key)).status).toBe(404);

    // A regrade to 4 / 6 (67 %) leaves the scorecard out of date and the certificate no longer earned.
    await signInAs(w.faculty);
    await gradeSubmission({
      submissionId: sid,
      'item[]': [w.q.q1, w.q.q2, w.q.q3],
      'was[]': await openedMarks(sid, [w.q.q1, w.q.q2, w.q.q3]),
      'marks[]': ['2', '2', '0'],
      'comment[]': ['', '', ''],
      'criterion[]': [],
      'criterionMarks[]': [],
    });
    await signInAs(a);
    const after = await getAssessmentPage(w.aid);
    expect(after.view === 'student' && after.result?.files).toEqual({
      scorecard: { state: 'ask', failed: false },
      certificate: null,
    });
    expect(await requestTestFile(form(certificate))).toMatchObject({ code: 'FORBIDDEN' });
    expect(await getCertificate(code)).toMatchObject({ pct: 66.67, valid: false });
    expect(await getCertificate('AAAAA-AAAAA')).toBeNull();
  }, 60_000);

  it('print names, titles, questions and ratings in the Indian script they were written in (RES-05)', async () => {
    const title = 'इकाई परीक्षा 1 · ଓଡ଼ିଆ';
    const question = 'वृक्ष को தமிழ் में क्या कहते हैं? ₹5';
    const school = 'सरस्वती विद्या मंदिर';
    const w = await world({ title });
    const before = await Workspace.findById(TEST_WORKSPACE_ID, { name: 1, modules: 1 }).lean();
    try {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $addToSet: { modules: 'site' }, $set: { name: school } });
      await Assessment.updateOne(
        { _id: w.aid, 'items._id': w.q.q1 },
        { $set: { 'items.$.prompt': doc(question), 'items.$.options.0.text': 'மரம்' } },
      );
      const [a, b] = w.students;
      await Membership.updateOne({ userId: a._id }, { $set: { name: 'ପ୍ରିୟା ଦାସ' } });
      await Membership.updateOne({ userId: b._id }, { $set: { name: 'தமிழ்ச்செல்வி' } });
      await signInAs(w.faculty);
      await saveResultRules(
        rules(w, { certificateFrom: '30', 'bandLabel[]': ['बहुत अच्छा'], 'bandMin[]': ['30'], showAnswers: 'true' }),
      );
      const first = await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: ESSAY }, 2);
      const second = await take(w, b, { q1: w.o.wrong1, q2: w.o.right2, text: 'A tree.' }, 1);
      await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
      await signInAs(w.faculty);
      await publishResults({ assessmentId: w.aid });
      await statsFor(w.aid);
      for (const [who, submissionId, name] of [
        [a, first, 'ପ୍ରିୟା ଦାସ'],
        [b, second, 'தமிழ்ச்செல்வி'],
      ] as const) {
        await signInAs(who);
        for (const [kind, more] of [
          ['certificate', []],
          ['scorecard', [question, 'மரம்']],
        ] as const) {
          expect(await requestTestFile(form({ assessmentId: w.aid, kind }))).toMatchObject({ ok: true });
          const { bytes } = await madeFile({ assessmentId: w.aid, kind, submissionId });
          const printed = pdfText(bytes);
          for (const text of [school, name, title, 'बहुत अच्छा', ...more]) expect(printed, kind).toContain(text);
        }
      }
    } finally {
      await Workspace.updateOne(
        { _id: TEST_WORKSPACE_ID },
        { $set: { name: before?.name, modules: before?.modules ?? [] } },
      );
    }
  }, 60_000);

  it('are the workspace’s own with the own-domain add-on: its name, logo and link, and no word of us (SIT-06)', async () => {
    const w = await world();
    const school = await Workspace.findById(TEST_WORKSPACE_ID, { name: 1, slug: 1, modules: 1, brand: 1 }).lean();
    if (!school) throw new Error('The test workspace is missing.');
    const ours = new RegExp(BRAND.product, 'i');
    try {
      await Workspace.updateOne(
        { _id: TEST_WORKSPACE_ID },
        {
          $addToSet: { modules: 'site' },
          $set: { 'brand.logoKey': `${TEST_WORKSPACE_ID}/workspace-logo/a/b/logo.jpg` },
        },
      );
      await signInAs(w.faculty);
      await saveResultRules(rules(w, { certificateFrom: '75' }));
      const [a, b] = w.students;
      const sid = await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: ESSAY }, 2);
      await take(w, b, { q1: w.o.wrong1, q2: w.o.right2, text: 'A tree.' }, 1);
      await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: new Date(Date.now() - MIN) } });
      await signInAs(w.faculty);
      await publishResults({ assessmentId: w.aid });
      await statsFor(w.aid);
      await signInAs(a);
      expect(await requestTestFile(form({ assessmentId: w.aid, kind: 'certificate' }))).toMatchObject({ ok: true });
      expect(await requestTestFile(form({ assessmentId: w.aid, kind: 'scorecard' }))).toMatchObject({ ok: true });
      const cert = await madeFile({ assessmentId: w.aid, kind: 'certificate', submissionId: sid });
      const card = await madeFile({ assessmentId: w.aid, kind: 'scorecard', submissionId: sid });
      const code = (await Submission.findById(sid).lean())?.certificateCode ?? '';

      // The certificate: the workspace's name under its logo, one signature, and the check at its own address.
      const printed = pdfText(cert.bytes);
      expect(printed).toContain(`${school.name.toUpperCase()}CERTIFICATE OF ACHIEVEMENT`);
      expect(printed).toContain(`Verify: ${new URL(workspaceUrl(school, '')).host}/v/${code}`);
      expect(printed).not.toContain('Issuing platform');
      expect(printed).not.toMatch(ours);
      expect(cert.bytes.includes('/DCTDecode')).toBe(true);
      // The scorecard: the same two at its top, and a foot that names nobody.
      const scored = pdfText(card.bytes);
      expect(scored).toContain(`${school.name.toUpperCase()}Scorecard`);
      expect(scored).toContain('Made on ');
      expect(scored).not.toMatch(ours);
      expect(card.bytes.includes('/DCTDecode')).toBe(true);
      // Nor does either name us where a reader does not look: its author, the link behind the code.
      for (const file of [cert, card]) {
        expect(file.bytes.toString('latin1')).not.toMatch(ours);
        // pdfkit keeps the author as an object of its own: the name between brackets.
        expect(file.bytes.toString('latin1')).toContain(`\n(${school.name})\nendobj`);
      }

      // The check of the code says who issued it, and on the workspace's own pages finds no other workspace's.
      expect(await getCertificate(code)).toMatchObject({ name: a.name, valid: true, issuedBy: school.name });
      expect(await getCertificate(code, school.slug)).toMatchObject({ issuedBy: school.name });
      expect(await getCertificate(code, 'another-workspace')).toBeNull();

      // A logo that a PDF cannot hold gives the name alone.
      await Workspace.updateOne(
        { _id: TEST_WORKSPACE_ID },
        { $set: { 'brand.logoKey': `${TEST_WORKSPACE_ID}/workspace-logo/a/b/logo.webp` } },
      );
      const before = new Date();
      expect(await requestTestFile(form({ assessmentId: w.aid, kind: 'scorecard' }))).toMatchObject({ ok: true });
      const plain = await madeFile({ assessmentId: w.aid, kind: 'scorecard', submissionId: sid }, before);
      expect(pdfText(plain.bytes)).toContain(`${school.name.toUpperCase()}Scorecard`);
      expect(plain.bytes.includes('/DCTDecode')).toBe(false);
    } finally {
      await Workspace.updateOne(
        { _id: TEST_WORKSPACE_ID },
        { $set: { modules: school.modules, brand: school.brand ?? {} } },
      );
    }
  }, 60_000);

  it('hold in Excel the questions each person was given when the test draws from a bank (RES-06)', async () => {
    const w = await world({ maxMarks: 10 });
    const draw = { count: 2, marksEach: 2, negativeEach: 0.5 };
    await Assessment.updateOne({ _id: w.aid }, { $set: { sections: [{ _id: newId(), title: 'Aptitude', draw }] } });
    const course = await Offering.findById(w.offering._id, { courseId: 1 }).lean();
    const bank = Array.from({ length: 8 }, (_, n) => ({
      id: newId(),
      yes: newId(),
      no: newId(),
      text: `प्रश्न ${n + 1}`,
    }));
    for (const { id, yes, no, text } of bank) {
      await BankItem.create({
        _id: id,
        courseId: course?.courseId,
        type: 'mcq',
        prompt: doc(text),
        maxMarks: 1,
        options: [
          { _id: yes, text: 'Yes' },
          { _id: no, text: 'No' },
        ],
        answer: { optionId: yes },
        createdBy: w.faculty._id,
      });
    }
    const given = new Map<string, string[]>();
    for (const who of w.students.slice(0, 2)) {
      await signInAs(who);
      expect(await startAttempt({ assessmentId: w.aid, agree: 'true' })).toMatchObject({ ok: true });
      const attempt = await Submission.findOne({ assessmentId: w.aid, studentId: who._id }).lean();
      const sid = String(attempt?._id);
      const mine = (attempt?.paper ?? []).flatMap((ref) => bank.find((item) => item.id.equals(ref._id)) ?? []);
      expect(mine).toHaveLength(2);
      given.set(
        who.name,
        mine.map((item) => item.text),
      );
      // The first right, the second wrong.
      for (const [item, optionId] of [
        [mine[0], mine[0].yes],
        [mine[1], mine[1].no],
      ] as const) {
        const answer = { type: 'mcq' as const, optionId: String(optionId) };
        expect(await saveAnswer({ submissionId: sid, itemId: String(item.id), answer })).toMatchObject({ ok: true });
      }
      await expect(submitAttempt({ submissionId: sid })).rejects.toMatchObject({ digest: expect.any(String) });
    }
    await signInAs(w.faculty);
    const xlsx = { assessmentId: w.aid, kind: 'results_xlsx' } as const;
    expect(await requestTestFile(form(xlsx))).toMatchObject({ ok: true });
    const rows = sheetRows((await madeFile({ ...xlsx, submissionId: null })).bytes);
    expect(rows).toHaveLength(2);
    for (const [name, [one, two]] of given) {
      expect(rows.find((row) => row.Name === name)).toMatchObject({
        'Q1 (2)': '0',
        'Aptitude 1: question': one,
        'Aptitude 1 (2)': '2',
        'Aptitude 2: question': two,
        'Aptitude 2 (2)': '-0.5',
      });
    }
  }, 60_000);

  it('give the staff every result in Excel and every hand-in in one PDF, made anew on request', async () => {
    const w = await world();
    const [a, b] = w.students;
    await take(w, a, { q1: w.o.right1, q2: w.o.right2, text: ESSAY }, 2);
    await take(w, b, { q1: w.o.wrong1, q2: w.o.right2, text: 'A tree.' }, 1);
    const xlsx = { assessmentId: w.aid, kind: 'results_xlsx' } as const;
    const reports = { assessmentId: w.aid, kind: 'reports_pdf' } as const;

    await signInAs(w.reader);
    expect(await requestTestFile(form(reports))).toMatchObject({ ok: true });
    await signInAs(w.faculty);
    expect(await requestTestFile(form(xlsx))).toMatchObject({ ok: true });
    const sheet = await madeFile({ ...xlsx, submissionId: null });
    const pdf = await madeFile({ ...reports, submissionId: null });

    expect(sheet.bytes.subarray(0, 2).toString()).toBe('PK');
    const cells = unzip(sheet.bytes);
    for (const text of ['Rank', 'Percentage', a.name, b.name, a.email, 'Marked']) expect(cells).toContain(text);
    // The questions sheet waits for the analysis, which has not run.
    expect(cells).not.toContain('name="Questions"');
    const printed = pdfText(pdf.bytes);
    for (const text of ['Attempt reports', a.name, b.name, 'Which traversal sorts a BST?']) {
      expect(printed).toContain(text);
    }
    expect(pdf.bytes.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(3);

    const view = await getTestResults(w.aid);
    expect(view.files?.results_xlsx).toEqual({
      state: 'ready',
      href: `/api/files/${sheet.key}`,
      madeAt: sheet.file.madeAt,
    });
    await signInAs(a);
    expect((await get(sheet.key)).status).toBe(404);

    // Made again, the new file replaces the old one, which is deleted.
    await signInAs(w.faculty);
    await requestTestFile(form(xlsx));
    const again = await madeFile({ ...xlsx, submissionId: null }, sheet.file.madeAt ?? undefined);
    expect(again.key).not.toBe(sheet.key);
    await expect.poll(() => deleted).toContain(sheet.key);
    expect((await get(sheet.key)).status).toBe(404);
  }, 60_000);
});
