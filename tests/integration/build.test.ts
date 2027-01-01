import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import mongoose, { Types } from 'mongoose';
import {
  addFromBank,
  deleteSection,
  gradeSubmission,
  publishAssessment,
  saveItem,
  saveSection,
  setExtraTime,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { copyToBank, deleteBankItem, importBankCsv, saveBankItem } from '@/app/(app)/tests/bank/actions';
import {
  enterSection,
  flagItem,
  saveAnswer,
  startAttempt,
  submitAttempt,
} from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { getAttemptForStudent, getBuilder, getSubmissionForGrading } from '@/lib/data/assessments';
import { getBank } from '@/lib/data/bank';
import { buildPaper, packContents, paperFromPack, readPapers, storeOwnPaper, withPapers } from '@/lib/data/papers';
import { fits } from '@/lib/data/questions';
import { db } from '@/lib/db';
import { seededShuffle } from '@/lib/domain/shuffle';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import { Paper } from '@/lib/models/paper';
import { Submission } from '@/lib/models/submission';
import { TestStats } from '@/lib/models/test-stats';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeIdStudent,
  makeOffering,
  makeUser,
  newId,
  openedMarks,
  signInAs,
} from '../factories';
import { startComputeWorker } from '@/worker/jobs/compute';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const MIN = 60_000;
const prompt = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, AuditLog, BankItem, Course, Enrollment, Offering, Paper, Submission, TestStats].map(async (m) => {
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

// A non-credit course (no CO needed) with CO1 and CO2, taught by `faculty`, with two students and a head of
// department; and a draft quiz in it with no questions.
async function world() {
  const co1 = newId();
  const co2 = newId();
  const course = await makeCourse({
    cos: [
      { _id: co1, code: 'CO1', statement: 'Explain.' },
      { _id: co2, code: 'CO2', statement: 'Apply.' },
    ],
  });
  const faculty = await makeUser({ presets: ['teacher'] });
  const offering = await makeOffering({ courseId: course._id, facultyIds: [faculty._id], category: 'skill' });
  const [student, second] = await Promise.all([makeUser({ rollNo: `R${newId().toHexString()}` }), makeUser()]);
  // M19: one who oversees every course reads the class without changing it (a head of department now runs theirs).
  const reader = await makeUser({ presets: ['dean'] });
  await Promise.all([enroll(offering._id, student._id), enroll(offering._id, second._id)]);
  const quiz = await makeAssessment({ offeringId: offering._id, status: 'draft', createdBy: faculty._id });
  return {
    co1,
    co2,
    course,
    faculty,
    offering,
    offeringId: String(offering._id),
    student,
    second,
    reader,
    aid: String(quiz._id),
  };
}
type World = Awaited<ReturnType<typeof world>>;

async function bankQuestion(w: World, difficulty: 'easy' | 'medium' | 'hard', topic = 'arrays') {
  const right = newId();
  return BankItem.create({
    courseId: w.course._id,
    type: 'mcq',
    prompt: doc(`A ${difficulty} question`),
    maxMarks: 1,
    coIds: [w.co1],
    difficulty,
    topic,
    options: [
      { _id: newId(), text: 'No' },
      { _id: right, text: 'Yes' },
    ],
    answer: { optionId: right },
    createdBy: w.faculty._id,
  });
}

async function started(aid: string) {
  expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({
    ok: true,
    data: { next: expect.stringContaining('/attempt') },
  });
}

describe('the M04b question types (TP-06)', () => {
  it('stores true or false, blanks, matching and ordering with their keys', async () => {
    const w = await world();
    await signInAs(w.faculty);
    const base = { assessmentId: w.aid, maxMarks: '2', 'cos[]': [] };
    for (const input of [
      { ...base, type: 'true_false', prompt: prompt('A stack is LIFO.'), truth: 'true' },
      {
        ...base,
        type: 'fill_blank',
        prompt: prompt('Fill in the blanks.'),
        template: 'A function that calls itself is ___; the case that stops it is the ___ case.',
        'accepted[]': ['recursive | Recursion', 'base'],
        partialCredit: 'true',
      },
      {
        ...base,
        type: 'matching',
        prompt: prompt('Match.'),
        'left[]': ['Stack', 'Queue', ''],
        'right[]': ['Undo', 'Printer', ''],
      },
      {
        ...base,
        type: 'ordering',
        prompt: prompt('Order the steps.'),
        'option[]': ['First', 'Second', 'Third'],
        negativeMarks: '0.5',
      },
    ] as const) {
      expect(await saveItem(input)).toEqual({ ok: true, data: undefined });
    }
    expect(
      await saveItem({
        ...base,
        type: 'fill_blank',
        prompt: prompt('x'),
        template: 'No blank here.',
        'accepted[]': [],
      }),
    ).toMatchObject({ code: 'VALIDATION', fieldErrors: { template: [expect.stringContaining('___')] } });
    const items = (await Assessment.findById(w.aid).lean())?.items ?? [];
    expect(items.map((item) => item.type)).toEqual(['true_false', 'fill_blank', 'matching', 'ordering']);
    expect(items[0].answer?.truth).toBe(true);
    expect(items[1].blanks?.map((b) => b.accepted)).toEqual([['recursive', 'Recursion'], ['base']]);
    expect(items[1].partialCredit).toBe(true);
    expect(items[2].pairs?.map((p) => [p.left, p.right])).toEqual([
      ['Stack', 'Undo'],
      ['Queue', 'Printer'],
    ]);
    expect(items[2].pairs?.every((p) => !p._id.equals(p.rightId))).toBe(true);
    expect(items[3].answer?.optionIds?.map(String)).toEqual(items[3].options?.map((o) => String(o._id)));
    expect(items[3].negativeMarks).toBe(0.5);
    expect((await Assessment.findById(w.aid).lean())?.maxMarks).toBe(8);
  });
});

describe('sections (TP-06)', () => {
  it('takes in the questions there are, counts drawn marks, and goes only when empty', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('Q'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'false',
    });
    expect(
      await saveSection({
        assessmentId: w.aid,
        'drawCos[]': [],
        title: 'Aptitude',
        locked: 'true',
        durationMin: '15',
        passage: '',
      }),
    ).toEqual({ ok: true, data: undefined });
    expect(
      await saveSection({
        assessmentId: w.aid,
        title: 'Drawn',
        drawCount: '4',
        easy: '50',
        medium: '50',
        hard: '0',
        marksEach: '2',
        negativeEach: '0.5',
        'drawCos[]': [String(w.co1)],
        drawTopics: 'Arrays, loops',
      }),
    ).toEqual({ ok: true, data: undefined });
    expect(
      await saveSection({
        assessmentId: w.aid,
        'drawCos[]': [],
        title: 'Bad mix',
        drawCount: '2',
        marksEach: '1',
        easy: '40',
      }),
    ).toMatchObject({ code: 'VALIDATION', fieldErrors: { easy: [expect.any(String)] } });
    const read = await Assessment.findById(w.aid).lean();
    const [aptitude, drawn] = read?.sections ?? [];
    expect(read?.items[0].sectionId?.equals(aptitude._id)).toBe(true);
    expect(drawn.draw).toMatchObject({
      count: 4,
      easy: 50,
      medium: 50,
      marksEach: 2,
      negativeEach: 0.5,
      topics: ['arrays', 'loops'],
    });
    expect(read?.maxMarks).toBe(9);
    expect(await deleteSection({ assessmentId: w.aid, sectionId: String(aptitude._id) })).toMatchObject({
      code: 'CONFLICT',
    });
    expect(await deleteSection({ assessmentId: w.aid, sectionId: String(drawn._id) })).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await Assessment.findById(w.aid).lean())?.maxMarks).toBe(1);
  });
});

describe('the question bank (TP-05)', () => {
  it('is the course’s for every offering, edited by its teachers and read by whoever oversees it', async () => {
    const w = await world();
    const otherOffering = await makeOffering({ courseId: w.course._id, facultyIds: [w.faculty._id] });
    const fields = {
      type: 'mcq' as const,
      prompt: prompt('Which is LIFO?'),
      maxMarks: '1',
      'option[]': ['Queue', 'Stack'],
      correct: '1',
    };
    await signInAs(w.faculty);
    expect(await saveBankItem({ ...fields, offeringId: w.offeringId, 'cos[]': [String(newId())] })).toMatchObject({
      code: 'VALIDATION',
    });
    expect(
      await saveBankItem({
        ...fields,
        offeringId: w.offeringId,
        'cos[]': [String(w.co1)],
        difficulty: 'easy',
        topic: 'Stacks',
      }),
    ).toEqual({ ok: true, data: undefined });
    const shared = await getBank(String(otherOffering._id), {}, 1);
    expect(shared).toMatchObject({
      canEdit: true,
      total: 1,
      stats: { total: 1, easy: 1 },
      rows: [{ coCodes: ['CO1'], topic: 'stacks' }],
    });
    expect(await saveBankItem({ ...fields, 'cos[]': [String(w.co1)] })).toMatchObject({ code: 'VALIDATION' });
    expect(await saveBankItem({ ...fields, 'cos[]': [] })).toEqual({ ok: true, data: undefined });
    expect((await getBank(undefined, {}, 1)).total).toBe(1);

    await signInAs(w.reader);
    expect((await getBank(w.offeringId, {}, 1)).canEdit).toBe(false);
    expect(await deleteBankItem({ offeringId: w.offeringId, bankItemId: shared.rows[0].id })).toMatchObject({
      code: 'FORBIDDEN',
    });
    await signInAs(w.student);
    await expect(getBank(w.offeringId, {}, 1)).rejects.toThrow(NOT_FOUND);
  });

  it('imports a CSV whole or not at all, matching CO codes', async () => {
    const w = await world();
    await signInAs(w.faculty);
    const header = 'type,question,options,answer,marks,difficulty,topic,cos,negative';
    const good = [
      header,
      'one answer,Which is LIFO?,Queue|Stack,2,1,easy,stacks,CO1,0.25',
      'true or false,A queue is FIFO.,,true,1,easy,queues,,',
      'number,Bytes in an int?,,4 ± 0,2,medium,types,CO2,',
      'written answer,Explain recursion.,,,5,hard,recursion,CO1|CO2,',
    ].join('\n');
    const file = (text: string) => new File([text], 'bank.csv', { type: 'text/csv' });
    const bad = [header, 'one answer,Q,A|B,3,1,,,,', 'one answer,Q2,A|B,1,1,,,CO9,'].join('\n');
    const rejected = await importBankCsv({ offeringId: w.offeringId, file: file(bad) });
    expect(rejected).toMatchObject({ code: 'VALIDATION', fieldErrors: { file: [expect.stringContaining('Row 2')] } });
    expect(await BankItem.countDocuments({ courseId: w.course._id })).toBe(0);
    expect(await importBankCsv({ offeringId: w.offeringId, file: file(good) })).toEqual({
      ok: true,
      data: { added: 4 },
    });
    const imported = await BankItem.find({ courseId: w.course._id }).sort({ _id: 1 }).lean();
    expect(imported.map((item) => item.type)).toEqual(['mcq', 'true_false', 'numeric', 'text']);
    expect(imported[0].answer?.optionId?.equals(imported[0].options?.[1]._id)).toBe(true);
    expect(imported[0].negativeMarks).toBe(0.25);
    expect(imported[2].answer).toMatchObject({ value: 4, tolerance: 0 });
    expect(imported[3].coIds.map(String)).toEqual([String(w.co1), String(w.co2)]);
  });

  it('copies questions between a test and its bank', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('Q'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
    });
    const itemId = String((await Assessment.findById(w.aid).lean())?.items[0]._id);
    expect(await copyToBank({ assessmentId: w.aid, 'itemIds[]': [itemId] })).toEqual({ ok: true, data: { added: 1 } });
    const copied = await BankItem.findOne({ courseId: w.course._id }).lean();
    expect(copied).toMatchObject({ type: 'true_false', answer: { truth: true } });
    expect(await addFromBank({ assessmentId: w.aid, 'bankItemIds[]': [String(copied?._id)] })).toEqual({
      ok: true,
      data: { added: 1 },
    });
    expect((await Assessment.findById(w.aid).lean())?.items).toHaveLength(2);
  });
});

describe('papers drawn per attempt (TP-05)', () => {
  async function drawnTest(w: World) {
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('Fixed'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
    });
    await saveSection({
      assessmentId: w.aid,
      'drawCos[]': [],
      title: 'Drawn',
      drawCount: '4',
      easy: '50',
      medium: '50',
      hard: '0',
      marksEach: '2',
      negativeEach: '0.5',
    });
  }

  it('publishes only when the bank can meet every rule', async () => {
    const w = await world();
    await drawnTest(w);
    await Promise.all([bankQuestion(w, 'easy'), bankQuestion(w, 'easy'), bankQuestion(w, 'medium')]);
    expect(await publishAssessment({ assessmentId: w.aid })).toMatchObject({
      code: 'VALIDATION',
      message: 'Drawn needs 1 more medium question in the bank.',
    });
    expect((await getBuilder(w.aid)).bank).toEqual({
      shortfalls: ['Drawn needs 1 more medium question in the bank'],
      papers: 0,
      topics: [{ topic: 'arrays', questions: 3 }],
    });
    await bankQuestion(w, 'medium', 'loops');
    // The bank's topics are suggested when a section is limited to some, the most used first.
    expect((await getBuilder(w.aid)).bank).toEqual({
      shortfalls: [],
      papers: 1,
      topics: [
        { topic: 'arrays', questions: 3 },
        { topic: 'loops', questions: 1 },
      ],
    });
    expect(await publishAssessment({ assessmentId: w.aid })).toEqual({ ok: true, data: undefined });
  });

  // M27 (§10.3).
  it('publishes no empty section and no two options that read the same, and says what else it saw', async () => {
    const w = await world();
    await signInAs(w.faculty);
    const choice = (text: string, options: string[], itemId?: string) =>
      saveItem({
        assessmentId: w.aid,
        ...(itemId && { itemId }),
        type: 'mcq',
        prompt: prompt(text),
        maxMarks: '1',
        'cos[]': [],
        'option[]': options,
        correct: '0',
      });
    expect(await choice('The pull of the Earth?', ['9.8', '98', ' 9.8 '])).toMatchObject({ ok: true });
    await saveSection({ assessmentId: w.aid, 'drawCos[]': [], title: 'Section A' });
    await saveSection({ assessmentId: w.aid, 'drawCos[]': [], title: 'Section B' });
    await Assessment.updateOne({ _id: w.aid }, { $set: { 'results.showExplanations': true } });
    const problems = async () => (await getBuilder(w.aid)).problems;
    expect(await problems()).toEqual([
      { text: 'Section B is empty', stops: true },
      { text: 'Options a and c of question 1 are the same', stops: true },
      { text: '1 question has no explanation', stops: false },
    ]);
    const publish = () => publishAssessment({ assessmentId: w.aid });
    expect(await publish()).toMatchObject({ code: 'VALIDATION', message: 'Section B is empty.' });
    const test = await Assessment.findById(w.aid).lean();
    await deleteSection({ assessmentId: w.aid, sectionId: String(test?.sections[1]._id) });
    expect(await publish()).toMatchObject({
      code: 'VALIDATION',
      message: 'Options a and c of question 1 are the same.',
    });
    await choice('The pull of the Earth?', ['9.8', '98', '0.98'], String(test?.items[0]._id));
    expect(await problems()).toEqual([{ text: '1 question has no explanation', stops: false }]);
    expect(await publish()).toEqual({ ok: true, data: undefined });
  });

  // M27 (§10.2): words alone weigh much only when there is a book of them, and none of it repeats.
  it('says how long a heavy paper takes to arrive, where phones fetch it before the start', async () => {
    const w = await world();
    await signInAs(w.faculty);
    const noise = (n: number) => randomBytes(n).toString('base64');
    const passage = (words: string) => ({ title: 'Reading', passage: JSON.parse(prompt(words)) });
    const heavy = async (words: string) => {
      await Assessment.updateOne({ _id: w.aid }, { $set: { durationMin: 30, sections: [passage(words)] } });
      return (await getBuilder(w.aid)).problems.map(({ text }) => text).filter((text) => text.includes('arrive'));
    };
    expect(await heavy(noise(150_000))).toEqual([]);
    expect(await heavy('The same again. '.repeat(40_000))).toEqual([]);
    const [said] = await heavy(noise(400_000));
    expect(said).toMatch(/^This paper is 40\d\.\d KB and takes 3 seconds to arrive on a slow phone$/);
    // Taken through our own server, it is sent question by question.
    await Assessment.updateOne({ _id: w.aid }, { $set: { durationMin: null } });
    expect((await getBuilder(w.aid)).problems.some(({ text }) => text.includes('arrive'))).toBe(false);
  });

  it('leaves “None of the above” last when it shuffles, in the same order here and from what is packed', async () => {
    const w = await world();
    const question = (texts: string[]) => {
      const options = texts.map((text) => ({ _id: newId(), text }));
      const answer = { optionId: options[0]._id };
      return { type: 'mcq' as const, prompt: doc('Which?'), maxMarks: 1, options, answer };
    };
    const METALS = ['Iron', 'Copper', 'Zinc'];
    const drawn = await BankItem.create(
      [1, 2].map(() => ({
        ...question([...METALS, 'इनमें से कोई नहीं']),
        courseId: w.course._id,
        createdBy: w.faculty._id,
      })),
    );
    const own = newId();
    const made = await makeAssessment({
      offeringId: w.offering._id,
      createdBy: w.faculty._id,
      shuffleOptions: true,
      items: [
        { _id: newId(), sectionId: own, ...question([...METALS, 'None of the above']) },
        { _id: newId(), sectionId: own, ...question([...METALS, 'Both (a) and (b)']) },
        { _id: newId(), sectionId: own, ...question([...METALS, 'Tin']) },
      ],
      sections: [
        { _id: own, title: 'Own' },
        { _id: newId(), title: 'Drawn', draw: { count: 2, marksEach: 1, negativeEach: 0 } },
      ],
    });
    const test = await Assessment.findById(made._id).lean();
    const packed = test && (await packContents(test));
    if (!test || !packed?.pool) throw new Error('This test was not packed.');
    const plan = {
      ...packed.pack,
      sections: packed.pack.sections.map((section) => section.id),
      draws: packed.pool.sections,
      paperIds: Object.fromEntries(Object.entries(packed.pool.items).map(([id, { paperId }]) => [id, paperId])),
    };
    const [stored] = await readPapers([(await storeOwnPaper(String(made._id))) ?? '']);
    // The order of each question's options, for thirty students.
    const orders = new Map<string, Set<string | undefined>>();
    for (let n = 0; n < 30; n++) {
      const here = await buildPaper(test, stored, `student-${n}`);
      const { paper } = await paperFromPack(plan, `student-${n}`, readPapers);
      expect(here).toEqual(paper);
      for (const { _id, order } of here) {
        orders.set(String(_id), (orders.get(String(_id)) ?? new Set()).add(order ?? undefined));
      }
    }
    const given = (id: unknown) => [...(orders.get(String(id)) ?? [])].map((order) => order ?? '0123');
    for (const id of [test.items[0]._id, drawn[0]._id, drawn[1]._id]) {
      expect(given(id).length).toBeGreaterThan(3);
      expect(given(id).every((order) => order.endsWith('3'))).toBe(true);
    }
    expect(given(test.items[1]._id)).toEqual(['0123']);
    expect(given(test.items[2]._id).some((order) => !order.endsWith('3'))).toBe(true);
  });

  it('keeps a test’s questions once however many start together, and again when they change (TST-05)', async () => {
    const w = await world();
    const quiz = await makeAssessment({
      offeringId: w.offering._id,
      items: [{ type: 'text', prompt: doc('Explain a pointer.'), maxMarks: 5 }],
      maxMarks: 5,
      createdBy: w.faculty._id,
    });
    const aid = String(quiz._id);
    const ids = await Promise.all(Array.from({ length: 50 }, () => storeOwnPaper(aid)));
    expect(new Set(ids).size).toBe(1);
    expect(await Paper.countDocuments({ assessmentId: quiz._id })).toBe(1);
    // Nobody has started, and the question changes: the next start gets another paper; the first is not touched.
    await Assessment.updateOne({ _id: quiz._id }, { $set: { 'items.0.maxMarks': 6 } });
    expect(await storeOwnPaper(aid)).not.toBe(ids[0]);
    expect(await Paper.countDocuments({ assessmentId: quiz._id })).toBe(2);
    expect((await readPapers([ids[0] ?? '']))[0]?.items[0]?.maxMarks).toBe(5);
    // A test with no question of its own has no paper of its own.
    const empty = await makeAssessment({ offeringId: w.offering._id, createdBy: w.faculty._id });
    expect(await storeOwnPaper(String(empty._id))).toBeNull();
  });

  it('refuses a question that would make the test too long to keep in one document (TST-05)', async () => {
    const big = { type: 'text', prompt: doc('x'.repeat(6_000_000)), maxMarks: 1 };
    expect(fits([big], [big])).toBe(false);
    expect(fits([big], [{ ...big, prompt: doc('short') }])).toBe(true);
    // Replacing a long question with a short one is always room made, never refused.
    expect(fits([big, big], [{ ...big, prompt: doc('short') }], big)).toBe(true);

    const w = await world();
    await Assessment.updateOne(
      { _id: w.aid },
      { $set: { items: [big, { ...big, prompt: doc('x'.repeat(5_990_000)) }] } },
    );
    await signInAs(w.faculty);
    const add = (text: string) =>
      saveItem({
        assessmentId: w.aid,
        type: 'true_false',
        prompt: prompt(text),
        maxMarks: '1',
        'cos[]': [],
        truth: 'true',
      });
    expect(await add('y'.repeat(20_000))).toMatchObject({
      code: 'CONFLICT',
      message: 'This test has become too long to keep. Shorten a question, or split the test.',
    });
    expect((await Assessment.findById(w.aid, { items: 1 }).lean())?.items).toHaveLength(2);
    expect(await add('A short one.')).toMatchObject({ ok: true });
  });

  it('gives an attempt its options in the order its id always gave them (TST-05)', async () => {
    const w = await world();
    const option = (text: string) => ({ _id: newId(), text });
    const items = Array.from({ length: 6 }, (_, n) => {
      const options = ['A', 'B', 'C', 'D', 'E'].map((letter) => option(`${letter}${n}`));
      return {
        _id: newId(),
        type: n === 5 ? 'ordering' : 'mcq',
        prompt: doc(`Question ${n}`),
        maxMarks: 1,
        options,
        answer: n === 5 ? { optionIds: options.map((o) => o._id) } : { optionId: options[0]._id },
      };
    });
    const quiz = await makeAssessment({
      offeringId: w.offering._id,
      items,
      maxMarks: 6,
      shuffleItems: true,
      shuffleOptions: true,
      createdBy: w.faculty._id,
    });
    await signInAs(w.student);
    await started(String(quiz._id));
    const attempt = await Submission.findOne({ assessmentId: quiz._id, studentId: w.student._id }).lean();
    if (!attempt) throw new Error('No attempt was started.');
    const [{ paper }] = await withPapers([attempt]);
    const seed = String(attempt._id);
    // The order of the questions, and of each one's options, is the one this seed gave before M20b.
    expect(paper.map((item) => String(item._id))).toEqual(
      seededShuffle(items, `${seed}:null`).map((i) => String(i._id)),
    );
    for (const item of paper) {
      const stored = items.find((i) => i._id.equals(item._id));
      const expected = seededShuffle(stored?.options ?? [], `${seed}:${String(item._id)}`).map((o) => o.text);
      const right = stored?.options.map((o) => o.text);
      const given = item.options?.map((o) => o.text);
      // An ordering question is never left in its right order.
      if (item.type === 'ordering' && expected.join() === right?.join()) expect(given).not.toEqual(right);
      else expect(given).toEqual(expected);
      expect(item.answer).toBeDefined();
    }
    // The student's page shows the same order, without a key.
    const shown = await getAttemptForStudent(String(quiz._id));
    expect(shown?.items.map((item) => item.options?.map((o) => o.text))).toEqual(
      paper.map((item) => item.options?.map((o) => o.text)),
    );
    expect(JSON.stringify(shown)).not.toContain('"answer"');
    // The attempt names its questions and holds none of their words.
    expect(mongoose.mongo.BSON.calculateObjectSize(attempt)).toBeLessThan(1_000);
  });

  it('gives each attempt its own frozen paper, graded from it, and counts the bank’s use', async () => {
    const w = await world();
    await drawnTest(w);
    const bank = await Promise.all([
      ...Array.from({ length: 6 }, () => bankQuestion(w, 'easy')),
      ...Array.from({ length: 6 }, () => bankQuestion(w, 'medium')),
    ]);
    await publishAssessment({ assessmentId: w.aid });
    await signInAs(w.student);
    await started(w.aid);
    await signInAs(w.second);
    await started(w.aid);
    const attemptOf = async (student: { _id: Types.ObjectId }) => {
      const found = await Submission.findOne({ assessmentId: w.aid, studentId: student._id }).lean();
      if (!found) throw new Error('No attempt was started.');
      return found;
    };
    const stored = await Promise.all([w.student, w.second].map(attemptOf));
    const [one, two] = await withPapers(stored);
    const drawnIds = (attempt: typeof one) =>
      attempt.paper.flatMap((item) => (item.bankItemId ? [String(item.bankItemId)] : []));
    expect(one.paper).toHaveLength(5);
    expect(drawnIds(one)).toHaveLength(4);
    expect(drawnIds(one)).not.toEqual(drawnIds(two));
    expect(
      one.paper.filter((item) => item.bankItemId).every((item) => item.maxMarks === 2 && item.negativeMarks === 0.5),
    ).toBe(true);

    // M20b (TST-05): the attempt names its questions; they are kept once. The test's own question is one paper for
    // both students, and a question both drew is one paper too.
    expect(stored[0].paper.every((ref) => !('prompt' in ref) && !('answer' in ref))).toBe(true);
    expect(String(stored[0].paperId)).toBe(String(stored[1].paperId));
    const drawnOnce = new Set([...drawnIds(one), ...drawnIds(two)]);
    expect(await Paper.countDocuments({ assessmentId: w.aid, bankItemId: null })).toBe(1);
    expect(await Paper.countDocuments({ assessmentId: w.aid, bankItemId: { $ne: null } })).toBe(drawnOnce.size);

    // The bank's "Used" count is worked out by the results job, not written at each start; a second run adds nothing.
    const usedSum = async () =>
      (await BankItem.find({ _id: { $in: bank.map((b) => b._id) } }, { usedCount: 1 }).lean()).reduce(
        (sum, b) => sum + b.usedCount,
        0,
      );
    expect(await usedSum()).toBe(0);
    for (let run = 0; run < 2; run++) {
      const job = await computeQueue().add('testStats', { assessmentId: w.aid }, { jobId: `stats-test-${newId()}` });
      await job.waitUntilFinished(queueEvents);
      expect(await usedSum()).toBe(8);
    }

    // Editing the bank after the start changes no paper.
    const first = one.paper.find((item) => item.bankItemId);
    await BankItem.updateOne({ _id: first?.bankItemId }, { $set: { maxMarks: 9, prompt: doc('Changed') } });
    const [again] = await withPapers([await attemptOf(w.student)]);
    const same = again.paper.find((item) => item._id.equals(first?._id));
    expect(same?.maxMarks).toBe(2);
    expect(same?.prompt).toEqual(first?.prompt);

    // Right on the drawn question, wrong on another drawn one (−0.5), the fixed one left: 2 − 0.5 = 1.5.
    await signInAs(w.student);
    const attempt = await getAttemptForStudent(w.aid);
    const drawn = attempt?.items.filter((item) => item.maxMarks === 2) ?? [];
    const yes = (item: (typeof drawn)[number]) => item.options?.find((o) => o.text === 'Yes')?.id ?? null;
    const no = (item: (typeof drawn)[number]) => item.options?.find((o) => o.text === 'No')?.id ?? null;
    expect(
      await saveAnswer({
        submissionId: String(one._id),
        itemId: drawn[0].id,
        answer: { type: 'mcq', optionId: yes(drawn[0]) },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await saveAnswer({
        submissionId: String(one._id),
        itemId: drawn[1].id,
        answer: { type: 'mcq', optionId: no(drawn[1]) },
      }),
    ).toMatchObject({ ok: true });
    await expect(submitAttempt({ submissionId: String(one._id) })).rejects.toMatchObject({
      digest: expect.any(String),
    });
    // Every question is marked automatically, so the attempt is graded at once: 2 − 0.5 + 0 + 0 + 0.
    const graded = await Submission.findById(one._id).lean();
    expect(graded).toMatchObject({ status: 'graded', total: 1.5 });
    expect(graded?.scores?.[drawn[0].id]?.marks).toBe(2);
    expect(graded?.scores?.[drawn[1].id]?.marks).toBe(-0.5);
    expect(graded?.scores?.[drawn[2].id]?.marks).toBe(0);
  });
});

describe('the runner rules on the server (TP-06, TP-07)', () => {
  async function sectioned(w: World) {
    await signInAs(w.faculty);
    await saveSection({ assessmentId: w.aid, 'drawCos[]': [], title: 'A', locked: 'true', durationMin: '10' });
    await saveSection({ assessmentId: w.aid, 'drawCos[]': [], title: 'B' });
    const read = await Assessment.findById(w.aid).lean();
    const [a, b] = read?.sections ?? [];
    await saveItem({
      assessmentId: w.aid,
      sectionId: String(a._id),
      type: 'true_false',
      prompt: prompt('In A'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
    });
    await saveItem({
      assessmentId: w.aid,
      sectionId: String(b._id),
      type: 'matching',
      prompt: prompt('In B'),
      maxMarks: '2',
      'cos[]': [],
      'left[]': ['Stack', 'Queue'],
      'right[]': ['Undo', 'Printer'],
    });
    await publishAssessment({ assessmentId: w.aid });
    return { a: String(a._id), b: String(b._id) };
  }

  it('opens the first section, closes a "no going back" one when left, and refuses its answers after', async () => {
    const w = await world();
    const { a, b } = await sectioned(w);
    await signInAs(w.student);
    await started(w.aid);
    const attempt = await getAttemptForStudent(w.aid);
    const submissionId = attempt?.submissionId ?? '';
    expect(attempt?.currentSectionId).toBe(a);
    expect(attempt?.sections.map((s) => s.state)).toEqual(['open', 'unvisited']);
    const inA = attempt?.items.find((item) => item.sectionId === a);
    const inB = attempt?.items.find((item) => item.sectionId === b);
    expect(
      await saveAnswer({
        submissionId,
        itemId: inA?.id ?? '',
        answer: { type: 'true_false', truth: true },
        spentSec: 12,
      }),
    ).toMatchObject({ ok: true });
    expect(await flagItem({ submissionId, itemId: inA?.id ?? '', flagged: true })).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await enterSection({ submissionId, sectionId: b })).toEqual({ ok: true, data: undefined });
    expect(
      await saveAnswer({ submissionId, itemId: inA?.id ?? '', answer: { type: 'true_false', truth: false } }),
    ).toMatchObject({ code: 'CLOSED' });
    expect(await enterSection({ submissionId, sectionId: a })).toMatchObject({ code: 'CLOSED' });
    const after = await getAttemptForStudent(w.aid);
    expect(after?.sections.map((s) => s.state)).toEqual(['closed', 'open']);
    expect(after?.flags).toEqual([inA?.id]);
    const pairs = inB?.pairs;
    const rightFor = (text: string) => pairs?.rights.find((r) => r.text === text)?.id ?? '';
    expect(
      await saveAnswer({
        submissionId,
        itemId: inB?.id ?? '',
        answer: {
          type: 'matching',
          matches: [
            { left: pairs?.lefts[0].id ?? '', right: rightFor('Undo') },
            { left: pairs?.lefts[1].id ?? '', right: rightFor('Printer') },
          ],
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await saveAnswer({
        submissionId,
        itemId: inB?.id ?? '',
        answer: { type: 'matching', matches: [{ left: rightFor('Undo'), right: rightFor('Undo') }] },
      }),
    ).toMatchObject({ code: 'VALIDATION' });
    await expect(submitAttempt({ submissionId })).rejects.toMatchObject({ digest: expect.any(String) });
    const graded = await Submission.findById(submissionId).lean();
    expect(graded).toMatchObject({ status: 'graded', total: 3, spent: { [inA?.id ?? '']: 12 } });

    await signInAs(w.faculty);
    const view = await getSubmissionForGrading(w.aid, submissionId);
    expect(view.items.map((item) => item.sectionTitle)).toEqual(['A', 'B']);
    expect(view.submission).toMatchObject({ spent: { [inA?.id ?? '']: 12 }, flags: [inA?.id] });
  });

  it('closes a timed section at its time', async () => {
    const w = await world();
    const { a } = await sectioned(w);
    await signInAs(w.student);
    await started(w.aid);
    const attempt = await Submission.findOne({ assessmentId: w.aid, studentId: w.student._id }).lean();
    await Submission.updateOne(
      { _id: attempt?._id },
      { $set: { 'visits.0.startedAt': new Date(Date.now() - 11 * MIN) } },
    );
    const view = await getAttemptForStudent(w.aid);
    expect(view?.sections[0]).toMatchObject({ id: a, state: 'closed' });
    const inA = view?.items.find((item) => item.sectionId === a);
    expect(
      await saveAnswer({
        submissionId: String(attempt?._id),
        itemId: inA?.id ?? '',
        answer: { type: 'true_false', truth: true },
      }),
    ).toMatchObject({ code: 'CLOSED' });
  });

  it('never shows a key: no accepted blanks, no pairing, steps never in the right order', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'fill_blank',
      prompt: prompt('Fill.'),
      maxMarks: '1',
      'cos[]': [],
      template: 'A ___ B',
      'accepted[]': ['secretword'],
    });
    await saveItem({
      assessmentId: w.aid,
      type: 'ordering',
      prompt: prompt('Order.'),
      maxMarks: '1',
      'cos[]': [],
      'option[]': ['one', 'two'],
    });
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('T?'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
    });
    await publishAssessment({ assessmentId: w.aid });
    await signInAs(w.student);
    await started(w.aid);
    const attempt = await getAttemptForStudent(w.aid);
    const text = JSON.stringify(attempt);
    expect(text).not.toContain('secretword');
    expect(text).not.toContain('"answer"');
    const ordering = attempt?.items.find((item) => item.type === 'ordering');
    expect(ordering?.options?.map((o) => o.text)).toEqual(['two', 'one']);
  });

  it('tells no order by its ids, nor to someone who undoes the shuffle', async () => {
    const w = await world();
    await signInAs(w.faculty);
    const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
    const base = { assessmentId: w.aid, maxMarks: '1', 'cos[]': [] };
    await saveItem({ ...base, type: 'ordering', prompt: prompt('Order.'), 'option[]': words });
    await saveItem({ ...base, type: 'matching', prompt: prompt('Match.'), 'left[]': words, 'right[]': words });
    await publishAssessment({ assessmentId: w.aid });
    await signInAs(w.student);
    await started(w.aid);
    const attempt = await getAttemptForStudent(w.aid);
    const [steps, match] = attempt?.items ?? [];
    // What the page holds: ids, words, the attempt's id, and the shuffle's own code.
    const sorted = (list: { id: string; text: string }[] = []) =>
      list.toSorted((a, b) => (a.id < b.id ? -1 : 1)).map((o) => o.text);
    const undone = (list: { text: string }[] = [], seed: string) => {
      const places = seededShuffle([...list.keys()], seed);
      return places.map((_, place) => list[places.indexOf(place)].text);
    };
    const seed = `${attempt?.submissionId}:`;
    expect(steps.options).toHaveLength(8);
    expect(sorted(steps.options ?? [])).not.toEqual(words);
    expect(undone(steps.options ?? [], `${seed}${steps.id}`)).not.toEqual(words);
    // The left sides stand as written; the right ones must not be found from them.
    expect(match.pairs?.lefts.map((l) => l.text)).toEqual(words);
    expect(sorted(match.pairs?.lefts)).not.toEqual(words);
    expect(sorted(match.pairs?.rights)).not.toEqual(words);
    expect(undone(match.pairs?.rights, `${seed}${match.id}:rights`)).not.toEqual(words);
  });

  it('gives one person extra time, at once on a running attempt, and audits it', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('T?'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
    });
    await Assessment.updateOne(
      { _id: w.aid },
      { $set: { durationMin: 30, closesAt: new Date(Date.now() + 120 * MIN) } },
    );
    await publishAssessment({ assessmentId: w.aid });
    await signInAs(w.student);
    await started(w.aid);
    const before = (await Submission.findOne({ assessmentId: w.aid, studentId: w.student._id }).lean())?.deadlineAt;
    await signInAs(w.faculty);
    expect(await setExtraTime({ assessmentId: w.aid, who: 'nobody@nowhere.test', minutes: '10' })).toMatchObject({
      code: 'VALIDATION',
    });
    expect(await setExtraTime({ assessmentId: w.aid, who: w.student.email, minutes: '15' })).toEqual({
      ok: true,
      data: undefined,
    });
    const after = (await Submission.findOne({ assessmentId: w.aid, studentId: w.student._id }).lean())?.deadlineAt;
    expect((after?.getTime() ?? 0) - (before?.getTime() ?? 0)).toBe(15 * MIN);
    expect((await getBuilder(w.aid)).extraTime).toMatchObject([
      { contact: w.student.email, who: w.student.email, minutes: 15 },
    ]);
    expect(await AuditLog.findOne({ action: 'assessment.extra_time', entityId: w.aid }).lean()).toMatchObject({
      before: { minutes: 0 },
      after: { minutes: 15 },
    });
    // T7b: a student without an e-mail is found by their ID, and shown by it.
    const { user, loginId } = await makeIdStudent('Pooja Pradhan');
    expect(await setExtraTime({ assessmentId: w.aid, who: loginId.toLowerCase(), minutes: '5' })).toMatchObject({
      ok: true,
    });
    expect((await getBuilder(w.aid)).extraTime).toContainEqual({
      userId: String(user._id),
      name: 'Pooja Pradhan',
      contact: `ID ${loginId}`,
      who: loginId,
      minutes: 5,
    });
  });

  it('keeps negative marks a grader leaves, and refuses lower ones', async () => {
    const w = await world();
    await signInAs(w.faculty);
    await saveItem({
      assessmentId: w.aid,
      type: 'true_false',
      prompt: prompt('T?'),
      maxMarks: '1',
      'cos[]': [],
      truth: 'true',
      negativeMarks: '0.25',
    });
    await publishAssessment({ assessmentId: w.aid });
    await signInAs(w.student);
    await started(w.aid);
    const attempt = await getAttemptForStudent(w.aid);
    const id = attempt?.items[0].id ?? '';
    await saveAnswer({
      submissionId: attempt?.submissionId ?? '',
      itemId: id,
      answer: { type: 'true_false', truth: false },
    });
    await expect(submitAttempt({ submissionId: attempt?.submissionId ?? '' })).rejects.toMatchObject({
      digest: expect.any(String),
    });
    expect(await Submission.findById(attempt?.submissionId).lean()).toMatchObject({
      total: 0,
      scores: { [id]: { marks: -0.25 } },
    });
    await signInAs(w.faculty);
    const grade = async (marks: string) =>
      gradeSubmission({
        submissionId: attempt?.submissionId ?? '',
        'item[]': [id],
        'was[]': await openedMarks(attempt?.submissionId ?? '', [id]),
        'marks[]': [marks],
        'comment[]': [''],
        'criterion[]': [],
        'criterionMarks[]': [],
      });
    expect(await grade('-0.25')).toEqual({ ok: true, data: undefined });
    expect(await grade('-1')).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { [`marks-${id}`]: ['Use -0.25 to 1.'] },
    });
    expect(Types.ObjectId.isValid(id)).toBe(true);
  });
});
