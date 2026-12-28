import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { addFromBank, saveItem } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { copyToBank, copyToShared, saveBankItem } from '@/app/(app)/tests/bank/actions';
import {
  saveAnswer,
  startAttempt,
  submitAttempt,
} from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import {
  getAssessmentPage,
  getAttemptForStudent,
  getBuilder,
  getPreviewAttempt,
  type AttemptDTO,
} from '@/lib/data/assessments';
import { getBankItem } from '@/lib/data/bank';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Paper } from '@/lib/models/paper';
import { Submission } from '@/lib/models/submission';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import type { Answer } from '@/lib/schemas/assessment';
import { makeAssessment, makeUser, newId, signInAs } from '../factories';

// M23 T8 (INS-07): a question in two languages, from its dialog to the student, the marks and the results. The packed
// paper's part is in pack.test.ts and sittings.test.ts.
vi.mock('@/lib/integrations/storage', () => ({ deleteObjects: vi.fn() }));

beforeAll(async () => {
  await db();
  for (const model of [Assessment, AuditLog, BankItem, Paper, Submission]) await model.createCollection();
});
afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const words = (text: string) => JSON.stringify(doc(text));
const hindi = (prompt: string, explanation = '') => ({
  firstLanguage: 'en',
  secondLanguage: 'hi',
  secondPrompt: words(prompt),
  secondExplanation: explanation && words(explanation),
});
const base = { maxMarks: '2', 'cos[]': [] };
const unexplained = {
  ...base,
  ...hindi('F = ma में F क्या है?', 'न्यूटन का दूसरा नियम।'),
  type: 'mcq',
  prompt: words('What is F in F = ma?'),
  'option[]': ['Mass', 'Force'],
  'secondOption[]': ['द्रव्यमान', 'बल'],
  correct: '1',
} as const;
const force = { ...unexplained, explanation: words('Newton’s second law.') };
const steps = {
  ...base,
  ...hindi('क्रम में लगाइए।'),
  type: 'ordering',
  prompt: words('Put in order.'),
  explanation: words('Smallest first.'),
  'option[]': ['one', 'two', 'three', 'four'],
  'secondOption[]': ['एक', 'दो', 'तीन', 'चार'],
} as const;
const units = {
  ...base,
  ...hindi('मिलाइए।'),
  type: 'matching',
  prompt: words('Match.'),
  'left[]': ['Force', 'Mass'],
  'right[]': ['newton', 'kilogram'],
  'secondLeft[]': ['बल', 'द्रव्यमान'],
  'secondRight[]': ['न्यूटन', 'किलोग्राम'],
} as const;
const capital = {
  ...base,
  ...hindi('भरिए।'),
  type: 'fill_blank',
  prompt: words('Fill in.'),
  template: '___ is India’s capital.',
  secondTemplate: '___ भारत की राजधानी है।',
  'accepted[]': ['Delhi | दिल्ली'],
} as const;
const english = { ...base, type: 'true_false', prompt: words('Mass is a force.'), truth: 'false' } as const;

// A teacher's standalone test for everyone, with these questions saved as its dialog saves them.
type Question = typeof unexplained | typeof steps | typeof units | typeof capital | typeof english;
async function testWith(...questions: Question[]) {
  const teacher = await makeUser({ presets: ['teacher'] });
  const test = await makeAssessment({
    offeringId: null,
    ownerIds: [teacher._id],
    givenTo: { everyone: true },
    mode: 'written_test',
    results: { release: 'instant', showAnswers: true, showExplanations: true },
  });
  const aid = String(test._id);
  await signInAs(teacher);
  for (const question of questions) {
    expect(await saveItem({ ...question, assessmentId: aid })).toEqual({ ok: true, data: undefined });
  }
  return { teacher, aid };
}
const itemsOf = async (aid: string) => (await Assessment.findById(aid).lean())?.items ?? [];
async function take(aid: string): Promise<AttemptDTO> {
  expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({ ok: true });
  const attempt = await getAttemptForStudent(aid);
  if (!attempt) throw new Error('No attempt.');
  return attempt;
}
const handIn = (submissionId: string) =>
  expect(submitAttempt({ submissionId })).rejects.toMatchObject({ digest: expect.any(String) });
const idOf = (texts: Record<string, string>, text: string) => {
  const id = Object.keys(texts).find((key) => texts[key] === text);
  if (!id) throw new Error(`Nothing says ${text}.`);
  return id;
};

describe('a question in two languages (INS-07)', () => {
  it('reaches its student in both, with nothing that tells the answer', async () => {
    const { aid } = await testWith(force, steps, units, capital, english);
    const [mcq, ordering, matching] = await itemsOf(aid);
    await signInAs(await makeUser());
    const { items } = await take(aid);

    expect(items.map((item) => item.second && [item.second.first, item.second.language])).toEqual([
      ['en', 'hi'],
      ['en', 'hi'],
      ['en', 'hi'],
      ['en', 'hi'],
      null,
    ]);
    expect(items[0].second).toEqual({
      first: 'en',
      language: 'hi',
      prompt: doc('F = ma में F क्या है?'),
      template: null,
      texts: Object.fromEntries((mcq.options ?? []).map((o, i) => [String(o._id), ['द्रव्यमान', 'बल'][i]])),
    });
    // Each step and side by the id its first text has.
    const names = Object.fromEntries(
      (ordering.options ?? []).map((o, i) => [String(o._id), ['एक', 'दो', 'तीन', 'चार'][i]]),
    );
    expect(items[1].second?.texts).toEqual(names);
    expect(items[2].second?.texts).toEqual(
      Object.fromEntries(
        (matching.pairs ?? []).flatMap((pair, i) => [
          [String(pair._id), ['बल', 'द्रव्यमान'][i]],
          [String(pair.rightId), ['न्यूटन', 'किलोग्राम'][i]],
        ]),
      ),
    );
    expect(items[3]).toMatchObject({
      template: '___ is India’s capital.',
      second: { template: '___ भारत की राजधानी है।', texts: {} },
    });
    // The texts stand in the order of their ids: the order they were written in is the answer.
    for (const { second } of items) {
      const ids = Object.keys(second?.texts ?? {});
      expect(ids).toEqual(ids.toSorted());
    }
    const sent = JSON.stringify(items.map(({ saved, ...item }) => [saved.type, item]));
    for (const secret of [
      'न्यूटन का दूसरा नियम।',
      'second law',
      'दिल्ली',
      '"explanation"',
      '"answer"',
      'pairId',
      'optionId',
    ])
      expect(sent).not.toContain(secret);
  });

  it('is marked the same whichever was read, and its results say it in both', async () => {
    const { aid } = await testWith(force, steps, units, capital, english);
    const totals: (number | null)[] = [];
    for (const [language, city] of [
      ['en', 'Delhi'],
      ['hi', 'दिल्ली'],
    ] as const) {
      await signInAs(await makeUser());
      const { submissionId, items } = await take(aid);
      const [mcq, ordering, matching, fill, truth] = items;
      // What the student picks by its words, in the language they read.
      const pick = (item: (typeof items)[number], en: string, hi: string) => {
        if (language === 'hi') return idOf(item.second?.texts ?? {}, hi);
        const named = [...(item.options ?? []), ...(item.pairs?.lefts ?? []), ...(item.pairs?.rights ?? [])];
        return idOf(Object.fromEntries(named.map(({ id, text }) => [id, text])), en);
      };
      const order = [
        ['one', 'एक'],
        ['two', 'दो'],
        ['three', 'तीन'],
        ['four', 'चार'],
      ].map(([en, hi]) => pick(ordering, en, hi));
      const matches = [
        { left: pick(matching, 'Force', 'बल'), right: pick(matching, 'newton', 'न्यूटन') },
        { left: pick(matching, 'Mass', 'द्रव्यमान'), right: pick(matching, 'kilogram', 'किलोग्राम') },
      ];
      const answers: [AttemptDTO['items'][number], z.input<typeof Answer>][] = [
        [mcq, { type: 'mcq', optionId: pick(mcq, 'Mass', 'द्रव्यमान') }],
        [ordering, { type: 'ordering', optionIds: order }],
        [matching, { type: 'matching', matches }],
        [fill, { type: 'fill_blank', texts: [city] }],
        [truth, { type: 'true_false', truth: false }],
      ];
      for (const [item, answer] of answers) {
        expect(await saveAnswer({ submissionId, itemId: item.id, answer })).toMatchObject({ ok: true });
      }
      await handIn(submissionId);
      const page = await getAssessmentPage(aid);
      if (page.view !== 'student' || !page.result) throw new Error('No result.');
      const { total, items: said } = page.result;
      totals.push(total);

      expect(said[0]).toMatchObject({
        given: 'Mass',
        correct: 'Force',
        explanation: doc('Newton’s second law.'),
        second: { given: 'द्रव्यमान', correct: 'बल', explanation: doc('न्यूटन का दूसरा नियम।') },
      });
      expect(said[1]).toMatchObject({
        correct: 'one → two → three → four',
        second: {
          given: 'एक → दो → तीन → चार',
          correct: 'एक → दो → तीन → चार',
          // It has no explanation of its own.
          explanation: doc('Smallest first.'),
        },
      });
      expect(said[2]).toMatchObject({
        given: 'Force → newton; Mass → kilogram',
        second: { given: 'बल → न्यूटन; द्रव्यमान → किलोग्राम', correct: 'बल → न्यूटन; द्रव्यमान → किलोग्राम' },
      });
      expect(said[3]).toMatchObject({ given: city, second: { given: city } });
      expect(said[4].second).toBeNull();
    }
    expect(totals).toEqual([8, 8]);

    // The second language shows no more than the test's rules let the first.
    await Assessment.updateOne(
      { _id: aid },
      { $set: { 'results.showAnswers': false, 'results.showExplanations': false } },
    );
    const page = await getAssessmentPage(aid);
    const hidden = { correct: null, explanation: null };
    const said = page.view === 'student' ? page.result?.items : undefined;
    expect(said?.[0]).toMatchObject({ ...hidden, second: { given: 'द्रव्यमान', ...hidden } });
  });

  it('shows an explanation written in the second language alone', async () => {
    const { aid } = await testWith(unexplained);
    await signInAs(await makeUser());
    const { submissionId } = await take(aid);
    await handIn(submissionId);
    const page = await getAssessmentPage(aid);
    const said = page.view === 'student' ? page.result?.items[0] : undefined;
    expect(said).toMatchObject({ explanation: null, second: { explanation: doc('न्यूटन का दूसरा नियम।') } });
  });

  it('is what its teacher reads, tries and changes', async () => {
    const { aid } = await testWith(force);
    const [item] = await itemsOf(aid);
    const { items } = (await getBuilder(aid)).assessment;
    expect(items[0].second).toMatchObject({ language: 'hi', explanation: doc('न्यूटन का दूसरा नियम।') });
    expect((await getPreviewAttempt(aid)).items[0].second).toMatchObject({ language: 'hi' });
    // Saved without a second language, it has one language again.
    const saved = await saveItem({ ...force, secondLanguage: '', assessmentId: aid, itemId: String(item._id) });
    expect(saved).toMatchObject({ ok: true });
    expect((await itemsOf(aid))[0].second).toBeUndefined();
    expect(await saveItem({ ...force, 'secondOption[]': ['बल'], assessmentId: aid })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'secondOption[]': ['Row 2: write it in both languages.'] },
    });
  });

  it('keeps both through the bank, a copy, the shared bank and a drawn paper', async () => {
    const { teacher, aid } = await testWith(force, english);
    const [source] = await itemsOf(aid);
    expect(await copyToBank({ assessmentId: aid, 'itemIds[]': [String(source._id)] })).toMatchObject({ ok: true });
    const banked = await BankItem.findOne({ ownerId: teacher._id }).lean();
    expect(banked?.second).toEqual(source.second);
    expect((await getBankItem(undefined, String(banked?._id))).second).toMatchObject({ language: 'hi' });
    expect(await saveBankItem({ ...units, topic: 'units' })).toMatchObject({ ok: true });

    const other = await testWith();
    await Assessment.updateOne({ _id: other.aid }, { $set: { ownerIds: [teacher._id] } });
    await signInAs(teacher);
    expect(await addFromBank({ assessmentId: other.aid, 'bankItemIds[]': [String(banked?._id)] })).toMatchObject({
      ok: true,
    });
    expect((await itemsOf(other.aid))[0].second).toEqual(source.second);

    const manager = await makeUser({ presets: ['admin'] });
    const mine = await BankItem.create({ ...banked, _id: newId(), ownerId: manager._id });
    await signInAs(manager);
    expect(await copyToShared({ 'bankItemIds[]': [String(mine._id)] })).toMatchObject({ ok: true });
    expect((await BankItem.findOne({ shared: true }).lean())?.second).toEqual(source.second);

    // A question drawn for one attempt.
    await Assessment.updateOne(
      { _id: other.aid },
      {
        $set: {
          items: [],
          sections: [{ _id: newId(), title: 'Drawn', draw: { count: 1, topics: ['units'], marksEach: 2 } }],
        },
      },
    );
    await signInAs(await makeUser());
    const [drawn] = (await take(other.aid)).items;
    expect(Object.values(drawn.second?.texts ?? {}).toSorted()).toEqual(
      ['किलोग्राम', 'द्रव्यमान', 'न्यूटन', 'बल'].toSorted(),
    );
  });
});
