import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { Types } from 'mongoose';
import { beforeAll, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Submission } from '@/lib/models/submission';
import { Workspace } from '@/lib/models/workspace';
import { makeAssessment, newId } from '../factories';

// M27 (M20c Q9): `scripts/new-question-ids.ts` as it is run on a server.

const run = promisify(execFile);
const script = async (...args: string[]) =>
  (
    await run('node_modules/.bin/tsx', ['--conditions=react-server', 'scripts/new-question-ids.ts', ...args], {
      env: { ...process.env, LOG_LEVEL: 'error' },
    })
  ).stdout;

const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Which?' }] }] };
const STEPS = ['Boil', 'Cool', 'Filter', 'Weigh'];
type Id = () => Types.ObjectId;
// Ids that count up in the order they were written, as all did before 24 December 2026, and ids that say nothing.
const counted: Id = () => new Types.ObjectId();
const random: Id = () => new Types.ObjectId(randomBytes(12));

const ordering = (id: Id) => {
  const options = STEPS.map((text) => ({ _id: id(), text }));
  return {
    ...{ _id: newId(), type: 'ordering' as const, prompt: doc, maxMarks: 4, options },
    answer: { optionIds: options.map((option) => option._id) },
    second: {
      ...{ first: 'en' as const, language: 'hi' as const, prompt: doc },
      options: options.map((option) => ({ optionId: option._id, text: `${option.text} हिंदी` })),
    },
  };
};
const matching = (id: Id) => {
  const pairs = STEPS.map((left) => ({ _id: id(), rightId: id(), left, right: `${left}!` }));
  return {
    ...{ _id: newId(), type: 'matching' as const, prompt: doc, maxMarks: 4, pairs },
    second: {
      ...{ first: 'en' as const, language: 'hi' as const, prompt: doc },
      pairs: pairs.map((pair) => ({ pairId: pair._id, left: `${pair.left} हिंदी`, right: `${pair.right} हिंदी` })),
    },
  };
};
const mcq = () => {
  const options = STEPS.map((text) => ({ _id: counted(), text }));
  return {
    _id: newId(),
    type: 'mcq' as const,
    prompt: doc,
    maxMarks: 1,
    options,
    answer: { optionId: options[0]._id },
  };
};

beforeAll(async () => {
  await db();
  for (const model of [Assessment, BankItem, Submission]) await model.createCollection();
});

const itemsOf = async (_id: unknown) => (await Assessment.findById(_id).lean())?.items ?? [];
const text = (value: unknown) => JSON.stringify(value);

it('gives old ordering and matching questions new ids, where nobody has answered them, and everything that names one follows', async () => {
  const test = await makeAssessment({
    title: 'Chemistry 1',
    status: 'draft',
    items: [mcq(), ordering(counted), matching(counted), ordering(random)],
  });
  const taken = await makeAssessment({ title: 'Chemistry 2', items: [ordering(counted)] });
  await Submission.collection.insertOne({
    ...{ workspaceId: taken.workspaceId, assessmentId: taken._id, studentId: newId(), attemptNo: 1 },
    ...{ status: 'in_progress', startedAt: new Date() },
  });
  const owner = newId();
  const [unused, used] = await BankItem.create([
    { ...matching(counted), ownerId: owner, createdBy: owner },
    { ...matching(counted), ownerId: owner, createdBy: owner, usedCount: 3 },
  ]);
  const workspace = (await Workspace.findById(test.workspaceId).lean())?.name;
  const before = { test: await itemsOf(test._id), taken: await itemsOf(taken._id) };
  const bankBefore = await Promise.all([unused, used].map(({ _id }) => BankItem.findById(_id).lean()));

  // What it would do, and nothing else.
  const said = await script();
  expect(said).toContain(`${workspace} · Chemistry 1: questions 2 and 3 get new ids`);
  expect(said).toContain(`${workspace} · Chemistry 2: question 1 stays, as somebody has taken the test`);
  expect(said).toContain(`${workspace} · question banks: 1 to get new ids, 1 to stay, as tests have used them`);
  expect(said).toContain('Nothing was changed.');
  expect(await itemsOf(test._id)).toEqual(before.test);

  await script('--write');
  const [choice, steps, pairs, ready] = await itemsOf(test._id);
  expect([choice, ready]).toEqual([before.test[0], before.test[3]]);
  // The words stay, in their order; the key and the second language name the new ids.
  expect(steps.options?.map((option) => option.text)).toEqual(STEPS);
  const ids = steps.options?.map((option) => option._id) ?? [];
  expect(new Set(ids.map((id) => String(id).slice(8, 18))).size).toBe(4);
  expect(text(steps.answer?.optionIds)).toBe(text(ids));
  expect(text(steps.second?.options?.map((option) => option.optionId))).toBe(text(ids));
  expect(pairs.pairs?.map(({ left, right }) => [left, right])).toEqual(STEPS.map((step) => [step, `${step}!`]));
  expect(text(pairs.second?.pairs?.map((pair) => pair.pairId))).toBe(text(pairs.pairs?.map((pair) => pair._id)));
  for (const old of before.test[2].pairs ?? []) {
    expect(text(pairs)).not.toContain(String(old._id));
    expect(text(pairs)).not.toContain(String(old.rightId));
  }
  expect(await itemsOf(taken._id)).toEqual(before.taken);
  const [fresh, kept] = await Promise.all([unused, used].map(({ _id }) => BankItem.findById(_id).lean()));
  const [freshBefore, keptBefore] = bankBefore;
  expect(kept).toEqual(keptBefore);
  expect(Object.keys(fresh ?? {})).toEqual(Object.keys(freshBefore ?? {}));
  expect(text(fresh?.pairs)).not.toBe(text(freshBefore?.pairs));
  expect(text(fresh?.second?.pairs?.map((pair) => pair.pairId))).toBe(text(fresh?.pairs?.map((pair) => pair._id)));

  // Once done, there is nothing left but what stays.
  const again = await script();
  expect(again).not.toContain('Chemistry 1');
  expect(again).toContain('Chemistry 2');
});
