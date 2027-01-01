import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyKeys } from 'mongoose';
import {
  addFromBank,
  deleteItem,
  deleteSection,
  publishAssessment,
  reorderItems,
  reorderSections,
  saveItem,
  saveProctoring,
  saveSection,
  setExtraTime,
  updateAssessmentSettings,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { giveChance, takeBackChance } from '@/app/(app)/tests/[aid]/actions';
import { db } from '@/lib/db';
import { unlock } from '@/lib/domain/pack';
import { drawSections } from '@/lib/domain/papers';
import { isOurCall, packKey, paperFile } from '@/lib/domain/sitting';
import { env } from '@/lib/env';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Paper } from '@/lib/models/paper';
import { computeQueue, redis } from '@/lib/queue';
import { Pack, Pool, RoomOpening } from '@/lib/schemas/sitting';
import { packPaper } from '@/worker/jobs/pack-paper';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';

// M20c T4 (EXM-01): a paper packed for the edge. The bucket and the room are stand-ins that keep what they were given;
// the edge service reads the same files and calls in tests/edge.
const files = vi.hoisted(() => new Map<string, Uint8Array | string>());
const putObject = vi.hoisted(() => vi.fn(async (key: string, body: Uint8Array | string) => void files.set(key, body)));
vi.mock('@/lib/integrations/storage', () => ({ putObject }));

const EDGE = {
  EDGE_URL: 'https://edge.test',
  EDGE_TICKET_KEY: 'a-key-both-sides-hold-for-these-tests',
  EDGE_PAPER_KEY: 'a-key-only-our-server-holds-in-tests',
  EDGE_QUEUE_ID: 'queue-1',
  CLOUDFLARE_ACCOUNT_ID: 'account-1',
  CLOUDFLARE_API_TOKEN: 'token-1',
};
const NO_EDGE = Object.fromEntries(Object.keys(EDGE).map((name) => [name, undefined]));

const told: { path: string; opening: RoomOpening }[] = [];
const roomIs = (answer: () => Promise<Response> | Response) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const { pathname: path } = new URL(String(url));
    const [headers, body] = [new Headers(init?.headers), String(init?.body)];
    const call = { at: Number(headers.get('x-edge-at')), method: 'POST', path, body };
    expect(await isOurCall(call, headers.get('x-edge-signature') ?? '', EDGE.EDGE_TICKET_KEY, Date.now())).toBe(true);
    told.push({ path, opening: RoomOpening.parse(JSON.parse(body)) });
    return answer();
  });
const ready = () => new Response(null, { status: 204 });

beforeAll(async () => {
  await db();
  for (const model of [Assessment, AuditLog, BankItem, Paper]) {
    await model.createCollection();
    await model.createIndexes();
  }
});
beforeEach(async () => {
  Object.assign(env(), EDGE);
  vi.restoreAllMocks();
  roomIs(ready);
  putObject.mockClear();
  files.clear();
  told.length = 0;
  await computeQueue().obliterate({ force: true });
});
afterAll(async () => {
  await computeQueue().close();
  await redis().quit();
});

const MIN = 60_000;
const soon = (minutes: number) => new Date(Date.now() + minutes * MIN);
const istLocal = (minutes: number) => new Date(soon(minutes).getTime() + 330 * MIN).toISOString().slice(0, 16);
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const byId = <T extends { id: string }>(list: readonly T[]) => list.toSorted((a, b) => (a.id < b.id ? -1 : 1));

type Item = Record<string, unknown>;
function choice(text: string, over: Item = {}): Item {
  const right = newId();
  return {
    _id: newId(),
    type: 'mcq',
    prompt: doc(text),
    maxMarks: 2,
    options: [
      { _id: newId(), text: 'No' },
      { _id: right, text: 'Yes' },
    ],
    answer: { optionId: right },
    ...over,
  };
}
const test = async (items: Item[], over: AnyKeys<AssessmentDoc> = {}) =>
  String((await makeAssessment({ items, durationMin: 30, ...over }))._id);
const packOf = async (aid: string) => (await Assessment.findById(aid).lean())?.pack ?? null;
const fileOf = (aid: string, name: string, kind: Parameters<typeof paperFile>[2]) =>
  files.get(paperFile({ workspaceId: TEST_WORKSPACE_ID, assessmentId: aid }, name, kind));
const lastTold = () => {
  const last = told.at(-1);
  if (!last) throw new Error('The room was told nothing.');
  return last.opening;
};
const endedNow = () => lastTold().windows.every((window) => window.endedAt !== null);
async function opened(aid: string): Promise<{ text: string; pack: Pack }> {
  const { pack, key } = lastTold().paper;
  const file = fileOf(aid, pack, 'pack');
  if (!(file instanceof Uint8Array)) throw new Error('no pack');
  const text = await unlock(new Uint8Array(file), key);
  return { text, pack: Pack.parse(JSON.parse(text)) };
}

describe('a paper packed for the edge', () => {
  // Everything a question can hold that its student must not see, each with a word of its own to look for.
  const secrets = ['hush-why', 'hush-blank', 'hush-topic', 'hush-criterion', '271828.5'];
  const why = { explanation: doc('hush-why'), topic: 'hush-topic', bloomLevel: 'apply', difficulty: 'hard' };
  // Ids that run against the right order, so a list left as it is stored is seen.
  const backwards = () => Array.from({ length: 4 }, newId).reverse();
  const [stepIds, rightIds] = [backwards(), backwards()];
  const steps = ['first', 'second', 'third', 'fourth'].map((text, i) => ({ _id: stepIds[i], text }));
  const pairs = ['a', 'b', 'c', 'd'].map((left, i) => ({
    _id: newId(),
    left,
    rightId: rightIds[i],
    right: `${left}!`,
  }));
  const coId = newId();
  // M23 (INS-07): each in Hindi too, in the order it is stored in.
  const second = (over: Item = {}) => ({
    first: 'en',
    language: 'hi',
    prompt: doc('सवाल'),
    explanation: doc('hush-why'),
    ...over,
  });
  const hindi = (text: string) => `${text} हिंदी`;
  const everyKind = (): Item[] => [
    choice('One answer', { ...why, coIds: [coId] }),
    {
      _id: newId(),
      type: 'msq',
      prompt: doc('Several'),
      maxMarks: 2,
      options: steps,
      answer: { optionIds: [steps[0]._id] },
    },
    { _id: newId(), type: 'true_false', prompt: doc('True?'), maxMarks: 1, answer: { truth: true } },
    { _id: newId(), type: 'numeric', prompt: doc('How much?'), maxMarks: 1, answer: { value: 271828.5, tolerance: 0 } },
    {
      _id: newId(),
      type: 'fill_blank',
      prompt: doc('Fill.'),
      maxMarks: 1,
      template: 'A ___ here',
      blanks: [{ accepted: ['hush-blank'] }],
      second: second({ template: 'यहाँ ___ है' }),
    },
    {
      _id: newId(),
      type: 'matching',
      prompt: doc('Match.'),
      maxMarks: 4,
      pairs,
      second: second({ pairs: pairs.map((p) => ({ pairId: p._id, left: hindi(p.left), right: hindi(p.right) })) }),
    },
    {
      _id: newId(),
      type: 'ordering',
      prompt: doc('Order.'),
      maxMarks: 4,
      options: steps,
      answer: { optionIds: steps.map((step) => step._id) },
      second: second({ options: steps.map((step) => ({ optionId: step._id, text: hindi(step.text) })) }),
    },
    {
      _id: newId(),
      type: 'text',
      prompt: doc('Write.'),
      maxMarks: 5,
      rubric: [{ _id: newId(), criterion: 'hush-criterion', maxMarks: 5 }],
    },
  ];

  it('holds what a student sees and no word more, locked', async () => {
    const aid = await test(everyKind(), { shuffleOptions: true });
    const before = await Assessment.findById(aid).lean();
    await packPaper({ assessmentId: aid });
    const stored = await packOf(aid);
    const { text, pack } = await opened(aid);
    expect(stored).toMatchObject({ sha256: sha256(text), pool: null });
    const file = fileOf(aid, stored?.sha256 ?? '', 'pack');
    expect(file).toHaveLength(stored?.bytes ?? 0);
    expect(Buffer.from(file ?? '').toString('latin1')).not.toContain('prompt');

    expect(pack).toMatchObject({ v: 1, shuffleItems: false, shuffleOptions: true, sections: [] });
    expect(pack.items.map((item) => item.type)).toEqual(everyKind().map((item) => item.type));
    for (const secret of [...secrets, String(coId)]) expect(text).not.toContain(secret);
    const fields = 'id maxMarks negativeMarks options pairs partialCredit prompt second sectionId template type'.split(
      ' ',
    );
    for (const item of JSON.parse(text).items) expect(Object.keys(item).toSorted()).toEqual(fields);
    // Nor does a list say its answer by its order.
    const ordering = pack.items.find((item) => item.type === 'ordering');
    expect(ordering?.options).toEqual(byId(steps.map((step) => ({ id: String(step._id), text: step.text }))));
    const matching = pack.items.find((item) => item.type === 'matching');
    expect(matching?.pairs?.rights).toEqual(byId(pairs.map((p) => ({ id: String(p.rightId), text: p.right }))));
    // Its second language says the same and no more: each text by the id its first has, in the order of the ids.
    const inHindi = { first: 'en', language: 'hi', prompt: '<p>सवाल</p>' };
    expect(pack.items.find((item) => item.type === 'fill_blank')?.second).toEqual({
      ...inHindi,
      template: 'यहाँ ___ है',
      texts: {},
    });
    for (const [item, first] of [
      [ordering, steps.map((step) => [String(step._id), step.text])],
      [
        matching,
        pairs.flatMap((p) => [
          [String(p._id), p.left],
          [String(p.rightId), p.right],
        ]),
      ],
    ] as const) {
      expect(item?.second).toMatchObject({ ...inHindi, template: null });
      expect(Object.entries(item?.second?.texts ?? {})).toEqual(
        first.map(([id, text]) => [id, hindi(text)]).toSorted(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
    expect(pack.items[0].second).toBeNull();

    // The keys stay with us, under the paper the pack names; and packing is no change to the test.
    const kept = await Paper.findById(pack.paperId).lean();
    expect(kept?.items.map((item) => String(item._id))).toEqual(pack.items.map((item) => item.id));
    expect(kept?.items[3]?.answer?.value).toBe(271828.5);
    expect((await Assessment.findById(aid).lean())?.updatedAt).toEqual(before?.updatedAt);
  });

  it('tells the room the rules the test goes by, with a key only we can make', async () => {
    const [chanceId, student, sectionId] = [newId(), newId(), newId()];
    const [opensAt, closesAt, lateUntil] = [soon(-10), soon(50), soon(60)];
    const aid = await test([choice('One', { sectionId })], {
      opensAt,
      closesAt,
      lateUntil,
      sections: [{ _id: sectionId, title: 'Physics', durationMin: 20, locked: true }],
      extraTime: [{ userId: student, minutes: 15 }],
      chances: [
        {
          _id: chanceId,
          userIds: [student],
          opensAt: soon(100),
          closesAt: soon(160),
          reason: '',
          by: newId(),
          at: new Date(),
        },
      ],
    });
    await packPaper({ assessmentId: aid });
    const name = (await packOf(aid))?.sha256 ?? '';
    const [first, second] = lastTold().windows;
    expect(told).toHaveLength(1);
    expect(told[0].path).toBe(`/sit/room/${aid}`);
    expect(first).toEqual({ chanceId: null, opensAt: opensAt.getTime(), closesAt: lateUntil.getTime(), endedAt: null });
    expect(second).toMatchObject({ chanceId: String(chanceId) });
    expect(lastTold()).toMatchObject({
      paper: { pack: name, pool: null, key: await packKey(aid, name, EDGE.EDGE_PAPER_KEY) },
      durationMin: 30,
      sections: [{ id: String(sectionId), durationMin: 20, locked: true }],
      minutes: 0,
      people: [{ studentId: String(student), minutes: 15 }],
      messages: [],
    });
  });

  it('is packed again only when what it holds changed', async () => {
    const aid = await test([choice('Before')]);
    await packPaper({ assessmentId: aid });
    const first = await packOf(aid);
    await Assessment.updateOne({ _id: aid }, { $set: { title: 'Renamed', closesAt: soon(90) } });
    await packPaper({ assessmentId: aid });
    // As it is and squeezed (M27).
    expect(putObject).toHaveBeenCalledTimes(2);
    expect(await packOf(aid)).toEqual(first);
    expect(told).toHaveLength(2);
    expect(told[1].opening.windows[0].closesAt).toBeGreaterThan(told[0].opening.windows[0].closesAt);

    await Assessment.updateOne({ _id: aid }, { $set: { 'items.0.prompt': doc('After') } });
    await packPaper({ assessmentId: aid });
    expect(putObject).toHaveBeenCalledTimes(4);
    expect((await packOf(aid))?.sha256).not.toBe(first?.sha256);
    expect((await opened(aid)).text).toContain('After');
    // The first one stays: someone may hold it.
    expect(files.size).toBe(4);
  });

  it('is kept twice: squeezed, and as it is for a browser that cannot open that (M27)', async () => {
    const aid = await test(Array.from({ length: 40 }, (_, n) => choice(`Which of these is right, for number ${n}?`)));
    await packPaper({ assessmentId: aid });
    const packed = await packOf(aid);
    const { sha256 = '', bytes, small } = packed ?? {};
    const both = (['pack', 'small'] as const).map(
      (kind) => new Uint8Array(Buffer.from(fileOf(aid, sha256, kind) ?? '')),
    );
    expect(both.map((file) => file.length)).toEqual([bytes, small]);
    expect(both[1].length).toBeLessThan(both[0].length / 2);
    const { key } = lastTold().paper;
    expect(await unlock(both[1], key)).toBe(await unlock(both[0], key));

    // A test packed before M27 gets the small one the next time, and its first file stays as it was.
    await Assessment.updateOne({ _id: aid }, { $unset: { 'pack.small': 1 } });
    files.delete(paperFile({ workspaceId: TEST_WORKSPACE_ID, assessmentId: aid }, sha256, 'small'));
    putObject.mockClear();
    await packPaper({ assessmentId: aid });
    expect(putObject.mock.calls.map(([name]) => name)).toEqual([expect.stringContaining('.small')]);
    expect(await packOf(aid)).toMatchObject({ sha256, bytes, small, keyName: packed?.keyName });
  });

  // M27: the service holds the key of the tickets, and with it can open no paper.
  it('is locked with a key only our server holds, which a test keeps from its first pack on', async () => {
    const [aid, older] = [await test([choice('Before')]), await test([choice('Before')])];
    await packPaper({ assessmentId: aid });
    const name = (await packOf(aid))?.sha256 ?? '';
    const file = new Uint8Array(Buffer.from(fileOf(aid, name, 'pack') ?? ''));
    await expect(unlock(file, await packKey(aid, name, EDGE.EDGE_TICKET_KEY))).rejects.toThrow();

    // One packed before there were two keys: whoever has opened its page holds a paper and an id made with the old one.
    Object.assign(env(), { EDGE_PAPER_KEY: EDGE.EDGE_TICKET_KEY });
    await packPaper({ assessmentId: older });
    await Assessment.updateOne({ _id: older }, { $unset: { 'pack.keyName': 1 } });
    Object.assign(env(), EDGE);
    await Assessment.updateMany({ _id: { $in: [aid, older] } }, { $set: { 'items.0.prompt': doc('After') } });
    for (const [assessmentId, key] of [
      [aid, EDGE.EDGE_PAPER_KEY],
      [older, EDGE.EDGE_TICKET_KEY],
    ]) {
      await packPaper({ assessmentId });
      const { pack, key: toldKey } = lastTold().paper;
      expect(toldKey).toBe(await packKey(assessmentId, pack, key));
      expect((await opened(assessmentId)).text).toContain('After');
    }
  });

  it('is not said to be there before a student could sit it', async () => {
    const aid = await test([choice('One')]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    roomIs(() => new Response(null, { status: 500 }));
    await expect(packPaper({ assessmentId: aid })).rejects.toThrow('not answering');
    expect(await packOf(aid)).toBeNull();
  });

  it('is made again when the test changed while it was packed', async () => {
    const aid = await test([choice('Before')]);
    roomIs(async () => {
      await Assessment.updateOne({ _id: aid }, { $set: { 'items.0.prompt': doc('After') } });
      return ready();
    });
    await packPaper({ assessmentId: aid });
    expect(await packOf(aid)).toBeNull();
    expect(await computeQueue().getJob(`pack-${aid}`)).toBeDefined();
    roomIs(ready);
    await packPaper({ assessmentId: aid });
    expect((await opened(aid)).text).toContain('After');
    expect((await packOf(aid))?.sha256).toBe(lastTold().paper.pack);
  });
});

describe('a test that draws from a bank', () => {
  async function drawing(questions: number, over: AnyKeys<AssessmentDoc> = {}) {
    const ownerId = newId();
    const bank = await BankItem.create(
      Array.from({ length: questions }, (_, n) => ({
        ...choice(`Bank ${n}`, { explanation: doc('hush-why') }),
        ownerId,
        createdBy: ownerId,
      })),
    );
    const sectionId = newId();
    const draw = { count: 3, marksEach: 4, negativeEach: 1 };
    const aid = await test([], {
      offeringId: null,
      ownerIds: [ownerId],
      sections: [{ _id: sectionId, title: 'Drawn', draw }],
      ...over,
    });
    return { aid, bank, ownerId, sectionId: String(sectionId) };
  }
  const poolOf = async (aid: string) => {
    const file = fileOf(aid, (await packOf(aid))?.pool ?? '', 'pool');
    return { text: String(file), pool: Pool.parse(JSON.parse(String(file))) };
  };

  it('has its bank questions in a file of their own, each with its keys kept', async () => {
    const { aid, bank, sectionId } = await drawing(5, { opensAt: soon(60), closesAt: soon(120) });
    await packPaper({ assessmentId: aid });
    const { text, pool } = await poolOf(aid);
    const stored = await packOf(aid);
    expect(stored?.pool).toBe(sha256(text));
    expect(lastTold().paper.pool).toBe(stored?.pool);
    expect((await opened(aid)).text).not.toContain('Bank');
    expect(text).not.toContain('hush-why');
    expect(text).not.toContain('answer');
    expect(pool.sections).toMatchObject([{ id: sectionId, marksEach: 4, negativeEach: 1, rule: { count: 3 } }]);
    expect(Object.keys(pool.items).toSorted()).toEqual(bank.map((item) => String(item._id)).toSorted());
    expect(drawSections(pool.sections, 'an attempt')?.get(sectionId)).toHaveLength(3);
    for (const item of bank) {
      const kept = await Paper.findById(pool.items[String(item._id)].paperId).lean();
      expect(kept?.items).toMatchObject([{ _id: item._id, answer: { optionId: item.answer?.optionId } }]);
    }
    // Again, with nothing changed: the same files. And once more shortly before it opens.
    putObject.mockClear();
    await packPaper({ assessmentId: aid });
    expect(putObject).not.toHaveBeenCalled();
    expect(await Paper.countDocuments({ assessmentId: aid })).toBe(5);
    const opensAt = (await Assessment.findById(aid).lean())?.opensAt.getTime() ?? 0;
    const before = await computeQueue().getJob(`pack-${aid}-${opensAt}`);
    expect(before?.data).toMatchObject({ assessmentId: aid, workspaceId: TEST_WORKSPACE_ID });
    expect(Math.abs((before?.delay ?? 0) - 50 * MIN)).toBeLessThan(MIN);
  });

  it('names its bank questions in the order of their ids, however the bank keeps them', async () => {
    const { aid, ownerId, sectionId } = await drawing(0);
    const ids = Array.from({ length: 6 }, () => newId());
    for (const _id of ids.toReversed()) {
      await BankItem.create({ ...choice('Bank'), _id, ownerId, createdBy: ownerId });
    }
    await packPaper({ assessmentId: aid });
    const { pool } = await poolOf(aid);
    // What a seed draws follows this order, so our server and the edge must have the same one.
    expect(pool.sections).toMatchObject([{ id: sectionId, pool: ids.map((id) => ({ id: String(id) })) }]);
  });

  it('is withdrawn before it opens when the bank is too short, and comes back', async () => {
    const { aid, bank, ownerId } = await drawing(3, { opensAt: soon(60), closesAt: soon(120) });
    await packPaper({ assessmentId: aid });
    await BankItem.deleteOne({ _id: bank[0]._id });
    await packPaper({ assessmentId: aid });
    expect(endedNow()).toBe(true);
    expect(await packOf(aid)).toBeNull();
    await BankItem.create({ ...choice('Another'), ownerId, createdBy: ownerId });
    await packPaper({ assessmentId: aid });
    expect(endedNow()).toBe(false);
    expect((await poolOf(aid)).text).toContain('Another');
  });

  it('goes on with what was packed when the bank becomes too short after it opened', async () => {
    const { aid, bank } = await drawing(3);
    await packPaper({ assessmentId: aid });
    const packed = await packOf(aid);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await BankItem.deleteOne({ _id: bank[0]._id });
    await packPaper({ assessmentId: aid });
    expect(lastTold().paper).toMatchObject({ pack: packed?.sha256, pool: packed?.pool });
    expect(endedNow()).toBe(false);
    expect(await packOf(aid)).toEqual(packed);
  });
});

describe('a test our server keeps', () => {
  const code = { languages: ['c'], starter: [], timeLimitSec: 1, memoryKb: 65_536, runLimit: 5, testCases: [] };
  const proctoring = { fullscreen: true, camera: false, snapshotEverySec: 60, blockCopy: true, hardLimit: 3 };
  it.each<[string, Item[], AnyKeys<AssessmentDoc>]>([
    ['a draft', [choice('One')], { status: 'draft' }],
    ['a proctored test', [choice('One')], { proctoring: { ...proctoring, penaltyEach: 0 } }],
    ['a course test without a time limit', [choice('One')], { durationMin: null }],
    ['a code question', [{ _id: newId(), type: 'code', prompt: doc('Code'), maxMarks: 1, code }], {}],
    ['a file to hand in', [{ _id: newId(), type: 'file', prompt: doc('File'), maxMarks: 1 }], {}],
  ])('%s has no pack, and no room', async (_, items, over) => {
    const aid = await test(items, over);
    await packPaper({ assessmentId: aid });
    expect([files.size, told.length, await packOf(aid)]).toEqual([0, 0, null]);
  });

  it('is taken back from the edge when it becomes one', async () => {
    const aid = await test([choice('One')]);
    await packPaper({ assessmentId: aid });
    await Assessment.updateOne({ _id: aid }, { $set: { proctoring: { ...proctoring, penaltyEach: 0 } } });
    await packPaper({ assessmentId: aid });
    expect(endedNow()).toBe(true);
    expect(await packOf(aid)).toBeNull();
    await packPaper({ assessmentId: aid });
    expect(told).toHaveLength(2);
  });
});

describe('what asks for a paper to be packed', () => {
  async function world() {
    const course = await makeCourse();
    const faculty = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ courseId: course._id, facultyIds: [faculty._id], category: 'skill' });
    const student = await makeUser();
    await enroll(offering._id, student._id);
    const banked = await BankItem.create({ ...choice('Banked'), courseId: course._id, createdBy: faculty._id });
    const items = [choice('One'), choice('Two')];
    const over = { offeringId: offering._id, createdBy: faculty._id, maxMarks: 4 };
    await signInAs(faculty);
    return { student, banked, items, make: (more: AnyKeys<AssessmentDoc> = {}) => test(items, { ...over, ...more }) };
  }
  const asked = async (aid: string) => {
    const job = await computeQueue().getJob(`pack-${aid}`);
    await job?.remove();
    return job?.name === 'packPaper';
  };
  const question = {
    type: 'true_false',
    prompt: JSON.stringify(doc('T?')),
    maxMarks: '1',
    'cos[]': [],
    truth: 'true',
  } as const;

  it('publishing, and each change to a published test’s paper, times or minutes', async () => {
    const w = await world();
    const aid = await w.make({ status: 'draft' });
    const ref = { assessmentId: aid };
    const read = async () => (await Assessment.findById(aid).lean()) ?? expect.fail('no test');
    const itemIds = async () => (await read()).items.map((item) => String(item._id));
    const sectionIds = async () => (await read()).sections.map((section) => String(section._id));
    const does = async (change: Promise<{ ok: boolean }>) => {
      expect(await change).toMatchObject({ ok: true });
      expect(await asked(aid)).toBe(true);
    };
    expect(await saveItem({ ...ref, ...question })).toMatchObject({ ok: true });
    expect(await asked(aid)).toBe(false);
    await does(publishAssessment(ref));
    await does(saveItem({ ...ref, ...question }));
    await does(reorderItems({ ...ref, 'ids[]': (await itemIds()).reverse() }));
    await does(deleteItem({ ...ref, itemId: (await itemIds())[0] }));
    await does(addFromBank({ ...ref, 'bankItemIds[]': [String(w.banked._id)] }));
    await does(saveSection({ ...ref, title: 'First', 'drawCos[]': [] }));
    await does(saveSection({ ...ref, title: 'Second', 'drawCos[]': [] }));
    await does(reorderSections({ ...ref, 'ids[]': (await sectionIds()).reverse() }));
    const empty = (await read()).sections.find((section) => section.title === 'Second');
    await does(deleteSection({ ...ref, sectionId: String(empty?._id) }));
    await does(setExtraTime({ ...ref, who: w.student.email, minutes: '10' }));
    await does(saveProctoring({ ...ref, enabled: 'false' }));
    const times = { title: 'Quiz', opensAt: istLocal(-10), closesAt: istLocal(50), durationMin: '20' };
    await does(updateAssessmentSettings({ ...ref, ...times }));
    const chance = { 'groupIds[]': [], 'userIds[]': [String(w.student._id)], names: '', reason: '' };
    await does(giveChance({ ...ref, ...chance, opensAt: istLocal(100), closesAt: istLocal(160) }));
    await does(takeBackChance({ ...ref, chanceId: String((await read()).chances[0]._id) }));
  });

  it('nothing, where there is no edge service', async () => {
    Object.assign(env(), NO_EDGE);
    const w = await world();
    const aid = await w.make();
    expect(await setExtraTime({ assessmentId: aid, who: w.student.email, minutes: '10' })).toMatchObject({ ok: true });
    expect(await asked(aid)).toBe(false);
  });
});
