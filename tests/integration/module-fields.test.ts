import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createAssessment,
  publishAssessment,
  saveItem,
  saveProctoring,
  saveSection,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { createTest } from '@/app/(app)/tests/actions';
import { saveBankItem } from '@/app/(app)/tests/bank/actions';
import { getBuilder } from '@/lib/data/assessments';
import { getBank } from '@/lib/data/bank';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey } from '@/lib/schemas/modules';
import {
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

const REFUSED = 'This option is not available in this workspace.';
const refused = (field: string) => ({ code: 'VALIDATION', fieldErrors: { [field]: [REFUSED] } });
const doc = (text: string) =>
  JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

let stored: ModuleKey[] = [];

beforeAll(async () => {
  await db();
  stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
});

// A workspace as an Individual's: quizzes and tests, and none of the modules whose fields the forms leave out.
const simple = () =>
  Workspace.updateOne(
    { _id: TEST_WORKSPACE_ID },
    {
      $set: {
        modules: stored.filter((k) => !['outcomes', 'evaluation', 'lab', 'proctoring', 'ai'].includes(k)),
      },
    },
  );

// A credit course's draft quiz whose one question names an outcome and a thinking level.
async function world() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const coId = newId();
  const course = await makeCourse({
    cos: [{ _id: coId, code: 'CO1', statement: 'Explain pointers.', bloomLevel: 'understand' }],
  });
  const offering = await makeOffering({
    courseId: course._id,
    facultyIds: [teacher._id],
    status: 'active',
    category: 'ugc',
  });
  const quiz = await makeAssessment({
    offeringId: offering._id,
    mode: 'assignment',
    status: 'draft',
    createdBy: teacher._id,
    items: [
      { _id: newId(), type: 'text', prompt: JSON.parse(doc('Why?')), maxMarks: 2, coIds: [coId], bloomLevel: 'apply' },
    ],
  });
  await signInAs(teacher);
  return { teacher, offeringId: String(offering._id), courseId: offering.courseId, coId, quiz, aid: String(quiz._id) };
}

const question = (w: { aid: string }, over: Record<string, string | string[]> = {}) =>
  form({
    assessmentId: w.aid,
    type: 'text',
    prompt: doc('Explain.'),
    maxMarks: '2',
    'criterion[]': [],
    'criterionMarks[]': [],
    ...over,
  });

const window = { title: 'Week 1', opensAt: '2027-02-01T10:00', closesAt: '2027-02-08T10:00' };

// M20 T13 (SMP-04): the fields of a module that is off are in no form, and refused when they are posted all the same.
describe('the fields of a module that is off', () => {
  it('are told to the builder and the bank, which leave them out', async () => {
    const w = await world();
    expect(await getBuilder(w.aid)).toMatchObject({
      credit: true,
      parts: [{ value: 'internal', label: 'Internal assessment' }],
      has: { outcomes: true, lab: true, proctoring: true, ai: true },
      cos: [{ code: 'CO1' }],
    });
    await simple();
    const off = { outcomes: false, lab: false, ai: false };
    expect(await getBuilder(w.aid)).toMatchObject({
      credit: false,
      parts: [],
      has: { ...off, proctoring: false },
      cos: [],
      missingCos: [],
      aiReady: false,
    });
    expect(await getBank(w.offeringId, {}, 1)).toMatchObject({ has: off, cos: [], aiReady: false });
  });

  it('are refused: outcomes, levels, programs, records, a part of the marks and proctoring', async () => {
    const w = await world();
    await simple();
    expect(await saveItem(question(w, { 'cos[]': [String(w.coId)] }))).toMatchObject(refused('cos[]'));
    expect(await saveItem(question(w, { bloomLevel: 'apply' }))).toMatchObject(refused('bloomLevel'));
    expect(await createAssessment(form({ offeringId: w.offeringId, mode: 'lab_record', ...window }))).toMatchObject(
      refused('mode'),
    );
    expect(await createTest(form({ mode: 'coding_test', ...window }))).toMatchObject(refused('mode'));
    expect(
      await createAssessment(form({ offeringId: w.offeringId, mode: 'quiz', countsToward: 'assignment', ...window })),
    ).toMatchObject(refused('countsToward'));
    expect(await saveProctoring(form({ assessmentId: w.aid }))).toMatchObject({ code: 'NOT_FOUND' });
    expect(await saveBankItem(question(w, { offeringId: w.offeringId, bloomLevel: 'apply' }))).toMatchObject(
      refused('bloomLevel'),
    );
    expect(await Assessment.countDocuments({ offeringId: w.offeringId })).toBe(1);
  });

  it('keep what was stored while the question is edited, and are there when the module is back', async () => {
    const w = await world();
    const itemId = String(w.quiz.items[0]._id);
    const kept = { coIds: [w.coId], bloomLevel: 'apply' as const };
    await Assessment.updateOne(
      { _id: w.aid },
      {
        $push: {
          sections: {
            _id: newId(),
            title: 'Part A',
            draw: { count: 1, easy: 0, medium: 0, hard: 0, coIds: [w.coId], topics: [], marksEach: 1, negativeEach: 0 },
          },
        },
      },
    );
    const banked = await BankItem.create({
      courseId: w.courseId,
      type: 'text',
      prompt: {},
      maxMarks: 2,
      createdBy: newId(),
      ...kept,
    });
    await simple();
    // On a credit course without outcomes a question needs none.
    expect(await saveItem(question(w, { itemId, prompt: doc('Explain again.') }))).toMatchObject({ ok: true });
    const sectionId = (await getBuilder(w.aid)).sections[0].id;
    expect(
      await saveSection(form({ assessmentId: w.aid, sectionId, title: 'Part B', drawCount: '2', marksEach: '1' })),
    ).toMatchObject({ ok: true });
    expect(await saveBankItem(question(w, { offeringId: w.offeringId, bankItemId: String(banked._id) }))).toMatchObject(
      { ok: true },
    );
    const after = await Assessment.findById(w.aid).lean();
    expect(after?.items[0]).toMatchObject({ ...kept, prompt: JSON.parse(doc('Explain again.')) });
    expect(after?.sections[0]).toMatchObject({ title: 'Part B', draw: { count: 2, coIds: [w.coId] } });
    expect(await BankItem.findById(banked._id).lean()).toMatchObject(kept);
  });

  it('do not hold up publishing a question with no outcome', async () => {
    const w = await world();
    await Assessment.updateOne({ _id: w.aid }, { $set: { 'items.0.coIds': [] } });
    expect(await publishAssessment(form({ assessmentId: w.aid }))).toMatchObject({
      message: 'Tag question 1 with a course outcome before publishing.',
    });
    await simple();
    expect(await publishAssessment(form({ assessmentId: w.aid }))).toMatchObject({ ok: true });
  });
});
