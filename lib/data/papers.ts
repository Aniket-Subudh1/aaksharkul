import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { questionOf, toStudentItem, type AnyItem } from '@/lib/data/questions';
import { isDuplicateKey } from '@/lib/db';
import { drawSections, inOrder, orderOf, shortfall, type Candidate, type DrawRule } from '@/lib/domain/papers';
import { staying } from '@/lib/domain/questions';
import { inIdOrder, seededShuffle } from '@/lib/domain/shuffle';
import { docOf, renderRichText } from '@/lib/domain/rich-text';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Offering } from '@/lib/models/offering';
import { Paper } from '@/lib/models/paper';
import { MODE_ITEM_TYPES, OBJECTIVE_TYPES, type AssessmentMode, type ItemType } from '@/lib/schemas/assessment';
import { BANK_LIMITS } from '@/lib/schemas/bank';
import { PackedItem, SITTING_LIMITS, type Pack, type Pool } from '@/lib/schemas/sitting';

// M04b (TP-05). Worker-safe like attempts.ts: nothing from next/* or the session.

type Option = { _id: Types.ObjectId; text: string; pin?: boolean | null };
type SourceItem = {
  _id: Types.ObjectId;
  type: ItemType;
  sectionId?: Types.ObjectId | null;
  options?: Option[] | null;
  answer?: { optionIds?: Types.ObjectId[] | null } | null;
};
type DrawSpec = {
  // M20b (TST-03): the workspace's shared bank in place of the test's own.
  from?: 'own' | 'shared' | null;
  count: number;
  easy: number;
  medium: number;
  hard: number;
  coIds: Types.ObjectId[];
  topics: string[];
  marksEach: number;
  negativeEach: number;
};
export type PaperSource = {
  _id: Types.ObjectId;
  offeringId?: Types.ObjectId | null;
  ownerIds: Types.ObjectId[];
  mode: AssessmentMode;
  sections: { _id: Types.ObjectId; draw?: DrawSpec | null }[];
  shuffleItems: boolean;
  shuffleOptions: boolean;
};

const ruleOf = (draw: DrawSpec): DrawRule => ({
  count: draw.count,
  mix: { easy: draw.easy, medium: draw.medium, hard: draw.hard },
});

// Which bank a test draws from: its course's (shared by every offering of the course), or its owners' for a
// standalone test, which may draw from the workspace's shared bank instead (M20b).
async function bankScope(source: { offeringId?: Types.ObjectId | null; ownerIds: Types.ObjectId[] }, shared = false) {
  if (!source.offeringId && shared) return { shared: true };
  if (!source.offeringId) return { ownerId: { $in: source.ownerIds } };
  const offering = await Offering.findById(source.offeringId, { courseId: 1 }).lean();
  return { courseId: offering?.courseId ?? new Types.ObjectId() };
}

// The topics a drawing section can be limited to: those of the bank's reviewed questions, the most used first, with
// how many questions have each (the builder's suggestions). A bank holds at most BANK_LIMITS.perBank questions.
export async function bankTopics(source: { offeringId?: Types.ObjectId | null; ownerIds: Types.ObjectId[] }) {
  const counts = await BankItem.aggregate<{ _id: string; n: number }>([
    { $match: { ...(await bankScope(source)), topic: { $type: 'string' }, aiDraft: { $ne: true } } },
    { $group: { _id: '$topic', n: { $sum: 1 } } },
    { $sort: { n: -1, _id: 1 } },
    { $limit: 100 },
  ]);
  return counts.map((c) => ({ topic: c._id, questions: c.n }));
}

// The bank questions each drawing section can choose from: objective questions of a type the test's mode allows
// (a drawn question is worth the section's marks, which a rubric could not follow, A-118), matching its
// outcomes and topics. Bounded by BANK_LIMITS.perBank. In the order of their ids: what a seed draws depends on it, here
// and at the edge.
export async function sectionPools(
  source: Pick<PaperSource, 'offeringId' | 'ownerIds' | 'mode' | 'sections'>,
): Promise<Map<string, Candidate[]>> {
  const types = MODE_ITEM_TYPES[source.mode].filter((type) => OBJECTIVE_TYPES.some((t) => t === type));
  const pools = new Map<string, Candidate[]>();
  for (const section of source.sections) {
    const draw = section.draw;
    if (!draw) continue;
    const found = await BankItem.find(
      {
        ...(await bankScope(source, draw.from === 'shared')),
        type: { $in: types },
        ...(draw.coIds.length > 0 ? { coIds: { $in: draw.coIds } } : {}),
        ...(draw.topics.length > 0 ? { topic: { $in: draw.topics } } : {}),
        // TP-10: an AI draft is drawn only once a teacher has reviewed it.
        aiDraft: { $ne: true },
      },
      { difficulty: 1 },
    )
      .sort({ _id: 1 })
      .limit(BANK_LIMITS.perBank)
      .lean();
    pools.set(
      String(section._id),
      found.map((doc) => ({ id: String(doc._id), difficulty: doc.difficulty ?? null })),
    );
  }
  return pools;
}

// What each drawing section is short of, in words for the builder and for publishing ("Aptitude needs 2 more medium
// questions in the bank"); empty when every rule can be met.
export function shortfallMessages(
  sections: readonly { _id: Types.ObjectId; title: string; draw?: DrawSpec | null }[],
  pools: ReadonlyMap<string, Candidate[]>,
): string[] {
  return sections.flatMap((section) => {
    if (!section.draw) return [];
    return shortfall(pools.get(String(section._id)) ?? [], ruleOf(section.draw)).map(
      ({ level, missing }) =>
        `${section.title} needs ${missing} more${level === 'any' ? '' : ` ${level}`} question${missing === 1 ? '' : 's'} in the bank`,
    );
  });
}

// The sections that draw, each with its rule and what it can choose from.
const drawingSections = (source: Pick<PaperSource, 'sections'>, pools: ReadonlyMap<string, Candidate[]>) =>
  source.sections.flatMap(({ _id, draw }) =>
    draw ? [{ id: String(_id), rule: ruleOf(draw), draw, pool: pools.get(String(_id)) ?? [] }] : [],
  );

// Options in this attempt's order: shuffled when the test says so, before those its paper keeps at the end; an ordering
// question's steps always, and never left in the right order.
function arrange<I extends SourceItem>(item: I, shuffleOptions: boolean, seed: string): I {
  if (!item.options) return item;
  if (item.type === 'ordering') {
    let steps = seededShuffle(
      inIdOrder(item.options, (step) => step._id),
      `${seed}:${item._id}`,
    );
    const right = (item.answer?.optionIds ?? []).map(String);
    if (steps.every((step, i) => String(step._id) === right[i])) steps = [...steps.slice(1), steps[0]];
    return { ...item, options: steps };
  }
  if (shuffleOptions && (item.type === 'mcq' || item.type === 'msq')) {
    const moving = item.options.filter((option) => !option.pin);
    const last = item.options.filter((option) => option.pin);
    return { ...item, options: [...seededShuffle(moving, `${seed}:${item._id}`), ...last] };
  }
  return item;
}

const readBankItems = (ids: string[]) => BankItem.find({ _id: { $in: ids } }).lean();

// --- A paper stored once (M20b, TST-05) ---

// What marking, checking a saved answer and adding up outcomes read of a question: no words, no explanation, no tests
// of a code question.
const LIGHT = [
  'items._id',
  'items.type',
  'items.sectionId',
  'items.coIds',
  'items.maxMarks',
  'items.negativeMarks',
  'items.partialCredit',
  'items.options._id',
  'items.options.pin',
  'items.answer',
  'items.blanks',
  'items.pairs._id',
  'items.pairs.rightId',
  'items.code.languages',
];

// Papers by id, with their questions. `light` leaves out everything but what LIGHT names: the caller must read no
// other field of a question. They hold answer keys: for the server only, never for a page (03 §5.9).
export const readPapers = (ids: readonly string[], light = false) =>
  Paper.find({ _id: { $in: ids } })
    .select(light ? LIGHT : ['items'])
    .lean();
export type StoredPaper = Awaited<ReturnType<typeof readPapers>>[number];
export type PaperReader = (ids: string[]) => Promise<StoredPaper[]>;

// A reader for one job that goes through attempts in batches: each paper is read from the database once.
export function readOnce(light = false): PaperReader {
  const held = new Map<string, StoredPaper>();
  return async (ids) => {
    const missing = ids.filter((id) => !held.has(id));
    for (const paper of missing.length > 0 ? await readPapers(missing, light) : []) held.set(String(paper._id), paper);
    return ids.flatMap((id) => held.get(id) ?? []);
  };
}

// What an attempt keeps of a question it was given (lib/models/submission.ts), and the part of an attempt that names
// its papers.
type PaperRef = {
  _id: Types.ObjectId;
  paperId?: Types.ObjectId | null;
  sectionId?: Types.ObjectId | null;
  maxMarks?: number | null;
  negativeMarks?: number | null;
  order?: string | null;
};
type NamesPapers = { paperId?: Types.ObjectId | null; paper: readonly PaperRef[] };

type Question = Pick<SourceItem, '_id' | 'options'> & Parameters<typeof questionOf>[0];

// M27 (§10.3): the options of a choice that keep their places. Said on the paper, so an attempt's order is the same
// wherever it is worked out, and a paper kept before says nothing and keeps its own.
function withPins({ type, options }: Question) {
  if (!options || (type !== 'mcq' && type !== 'msq')) return options;
  const stays = staying(options.map((option) => option.text));
  return stays.includes(true) ? options.map((option, i) => (stays[i] ? { ...option, pin: true } : option)) : options;
}
const stored = (doc: Question, sectionId: Types.ObjectId | null) => ({
  _id: doc._id,
  ...questionOf(doc),
  options: withPins(doc),
  sectionId,
});
// A bank question as a paper of its own.
const asPaper = (doc: Question) => ({ bankItemId: doc._id, items: [stored(doc, null)] });

// Keeps each of these once for the test and answers their papers' ids, in the same order. The same questions have the
// same hash, so students starting together make one document, and a test changed before anyone starts gets another.
async function keep(
  assessmentId: Types.ObjectId,
  papers: { bankItemId: Types.ObjectId | null; items: ReturnType<typeof stored>[] }[],
): Promise<Types.ObjectId[]> {
  const named = papers.map((paper) => ({
    ...paper,
    hash: createHash('sha256').update(JSON.stringify(paper.items)).digest('hex'),
  }));
  const nameOf = (paper: { bankItemId?: Types.ObjectId | null; hash: string }) =>
    `${String(paper.bankItemId ?? null)}:${paper.hash}`;
  const filter = {
    assessmentId,
    bankItemId: { $in: named.map((paper) => paper.bankItemId) },
    hash: { $in: named.map((paper) => paper.hash) },
  };
  const find = async () =>
    new Map((await Paper.find(filter, { bankItemId: 1, hash: 1 }).lean()).map((doc) => [nameOf(doc), doc._id]));
  let known = await find();
  const missing = named.filter((paper) => !known.has(nameOf(paper)));
  if (missing.length > 0) {
    try {
      await Paper.insertMany(
        missing.map((paper) => ({ assessmentId, ...paper })),
        { ordered: false },
      );
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    known = await find();
  }
  return named.map((paper) => {
    const id = known.get(nameOf(paper));
    if (!id) throw new Error(`A paper of test ${String(assessmentId)} was not kept.`);
    return id;
  });
}

// The paper of a test's own questions as they are now; null for a test that only draws from a bank.
export async function storeOwnPaper(assessmentId: string): Promise<string | null> {
  const test = await Assessment.findById(assessmentId, { items: 1 }).lean();
  return test ? keepOwn(test) : null;
}
async function keepOwn(test: {
  _id: Types.ObjectId;
  items: (Question & { sectionId?: Types.ObjectId | null })[];
}): Promise<string | null> {
  if (test.items.length === 0) return null;
  const items = test.items.map((item) => stored(item, item.sectionId ?? null));
  return String((await keep(test._id, [{ bankItemId: null, items }]))[0]);
}

// The questions each attempt was given, in full and in its order, as `attempt.paper` held them before M20b. One read
// for all the papers they name. A question a paper does not hold is a fault: nothing is left out silently.
export async function paperOf(attempts: readonly NamesPapers[], read: PaperReader = readPapers) {
  const ids = new Set<string>();
  for (const attempt of attempts) {
    if (attempt.paperId) ids.add(String(attempt.paperId));
    for (const ref of attempt.paper) if (ref.paperId) ids.add(String(ref.paperId));
  }
  const papers = ids.size > 0 ? await read([...ids]) : [];
  const itemsOf = new Map(
    papers.map((paper) => [String(paper._id), new Map(paper.items.map((item) => [String(item._id), item]))]),
  );
  return attempts.map((attempt) =>
    attempt.paper.map((ref) => {
      const item = itemsOf.get(String(ref.paperId ?? attempt.paperId))?.get(String(ref._id));
      if (!item) throw new Error(`No paper holds question ${String(ref._id)}.`);
      const options = item.options ? inOrder(item.options, ref.order) : item.options;
      return {
        ...item,
        options,
        sectionId: (ref.paperId ? ref.sectionId : item.sectionId) ?? null,
        bankItemId: ref.paperId ? ref._id : null,
        maxMarks: ref.maxMarks ?? item.maxMarks,
        negativeMarks: ref.negativeMarks ?? item.negativeMarks,
      };
    }),
  );
}

// A question as an attempt was given it: the stored question with its options in the attempt's order and, for a drawn
// one, its section and what it is worth there.
export type PaperItem = Awaited<ReturnType<typeof paperOf>>[number][number];

// The attempts with `paper` as their questions in full: what a reader of an attempt held before M20b.
export async function withPapers<A extends NamesPapers>(
  attempts: readonly A[],
  read?: PaperReader,
): Promise<(Omit<A, 'paper'> & { paper: PaperItem[] })[]> {
  const papers = await paperOf(attempts, read);
  return attempts.map((attempt, n) => ({ ...attempt, paper: papers[n] }));
}

// The order an attempt is given a question's options in, as it keeps it.
function orderIn(item: SourceItem, shuffleOptions: boolean, seed: string): { order?: string } {
  const given = arrange(item, shuffleOptions, seed).options;
  if (!item.options || !given) return {};
  const order = orderOf(
    item.options.map((o) => String(o._id)),
    given.map((o) => String(o._id)),
  );
  return order ? { order } : {};
}

// A question drawn for one attempt, and the paper that keeps it.
type Drawn = { item: SourceItem; paperId: Types.ObjectId };

// M04b (TP-05): what one attempt is given, in order: each section's own questions (shuffled when the test says so),
// then those it draws, each worth the section's marks. Questions without a section come first (a test without
// sections). The same seed gives the same order.
function lineUp(
  test: {
    shuffleItems: boolean;
    shuffleOptions: boolean;
    sections: readonly { id: string; draw: Pick<DrawSpec, 'marksEach' | 'negativeEach'> | null }[];
  },
  own: readonly SourceItem[],
  drawnIn: (sectionId: string) => readonly Drawn[],
  seed: string,
): PaperRef[] {
  const paper: PaperRef[] = [];
  for (const { id, draw } of [{ id: null, draw: null }, ...test.sections]) {
    const mine = own.filter((item) => String(item.sectionId ?? null) === String(id));
    const ordered = test.shuffleItems ? seededShuffle(mine, `${seed}:${String(id)}`) : mine;
    paper.push(...ordered.map((item) => ({ _id: item._id, ...orderIn(item, test.shuffleOptions, seed) })));
    if (!id || !draw) continue;
    for (const { item, paperId } of drawnIn(id)) {
      paper.push({
        _id: item._id,
        paperId,
        sectionId: new Types.ObjectId(id),
        maxMarks: draw.marksEach,
        negativeMarks: draw.negativeEach,
        ...orderIn(item, test.shuffleOptions, seed),
      });
    }
  }
  return paper;
}

// M20b (TST-05): the paper of one attempt at our server. `own` is the paper of the test's own questions
// (`storeOwnPaper`). A drawn question is kept once for the test, as it is now. CONFLICT when the bank cannot meet a rule
// any more (a question was deleted after publishing).
export async function buildPaper(
  source: PaperSource,
  own: Pick<StoredPaper, 'items'> | null,
  seed: string,
): Promise<PaperRef[]> {
  const picks = drawSections(drawingSections(source, await sectionPools(source)), seed);
  if (!picks) {
    throw new AppError(
      'CONFLICT',
      'This test cannot start: its question bank has too few questions now. Tell whoever set it.',
    );
  }
  const drawn = [...picks.values()].flat();
  const docs = drawn.length > 0 ? await readBankItems(drawn) : [];
  const paperIds = drawn.length > 0 ? await keep(source._id, docs.map(asPaper)) : [];
  const drawnOf = new Map(
    docs.map((doc, i) => [String(doc._id), { item: { ...doc, options: withPins(doc) }, paperId: paperIds[i] }]),
  );
  const sections = source.sections.map((section) => ({ id: String(section._id), draw: section.draw ?? null }));
  const drawnIn = (sectionId: string) =>
    (picks.get(sectionId) ?? []).map((id) => {
      const found = drawnOf.get(id);
      if (!found) throw new AppError('CONFLICT', 'A question changed while your paper was drawn. Try again.');
      return found;
    });
  return lineUp({ ...source, sections }, own?.items ?? [], drawnIn, seed);
}

// --- A paper packed for the edge (M20c, EXM-01) ---

// A question as a device holds it: what a student sees, before any attempt's own order. Lists whose stored order is
// the answer stand in the order of their ids.
function packed(item: AnyItem): PackedItem {
  const shown = toStudentItem(item, '', false);
  const { prompt, options, pairs, second } = shown;
  return PackedItem.parse({
    ...shown,
    prompt: prompt && renderRichText(prompt),
    options: options && item.type === 'ordering' ? inIdOrder(options, (step) => step.id) : options,
    pairs: pairs && { lefts: pairs.lefts, rights: inIdOrder(pairs.rights, (right) => right.id) },
    second: second && { ...second, prompt: second.prompt && renderRichText(second.prompt) },
  });
}

const POOL_PAGE = 100;

// What a test's pack holds, and its pool when sections draw from a bank (`Pack`, `Pool`), from the test and the bank
// as they are now. The questions are kept as papers first, keys and all, so that a sheet is marked against what its
// student was given, whatever the bank says by then. Null when the bank cannot meet a rule, or holds more than a sitting
// can read.
export async function packContents(
  test: Omit<PaperSource, 'sections'> & {
    items: AnyItem[];
    sections: (PaperSource['sections'][number] & {
      title: string;
      durationMin?: number | null;
      locked: boolean;
      passage?: unknown;
    })[];
  },
): Promise<{ pack: Pack; pool: Pool | null } | null> {
  const pack: Pack = {
    v: 1,
    paperId: await keepOwn(test),
    shuffleItems: test.shuffleItems,
    shuffleOptions: test.shuffleOptions,
    sections: test.sections.map((section) => {
      const passage = docOf(section.passage);
      return {
        id: String(section._id),
        title: section.title,
        durationMin: section.durationMin ?? null,
        locked: section.locked,
        passage: passage && renderRichText(passage),
      };
    }),
    items: test.items.map(packed),
  };
  const drawing = drawingSections(test, await sectionPools(test));
  if (drawing.length === 0) return { pack, pool: null };
  if (!drawSections(drawing, '')) return null;
  const items: Pool['items'] = {};
  const ids = [...new Set(drawing.flatMap((section) => section.pool.map((candidate) => candidate.id)))].sort();
  let size = 0;
  for (let at = 0; at < ids.length; at += POOL_PAGE) {
    const docs = inIdOrder(await readBankItems(ids.slice(at, at + POOL_PAGE)), (doc) => doc._id);
    const paperIds = await keep(test._id, docs.map(asPaper));
    docs.forEach((doc, i) => {
      const item = packed(doc);
      size += JSON.stringify(item).length;
      items[String(doc._id)] = { paperId: String(paperIds[i]), item };
    });
    if (size > SITTING_LIMITS.pool) return null;
  }
  // A question deleted since the pools were read is drawn by nobody.
  const sections = drawing.map(({ id, rule, draw, pool }) => ({
    id,
    rule,
    marksEach: draw.marksEach,
    negativeEach: draw.negativeEach,
    pool: pool.filter((candidate) => candidate.id in items),
  }));
  return { pack, pool: { v: 1, sections, items } };
}

// What a pack and its pool say of an attempt's paper, without the words of its questions (`readPack`): the paper that
// keeps the test's own, and the draw with the paper of each question it may give.
export type PaperPlan = Pick<Pack, 'paperId' | 'shuffleItems' | 'shuffleOptions'> & {
  sections: string[];
  draws: Pool['sections'];
  paperIds: Record<string, string>;
};

// The paper of one attempt at the edge, as `buildPaper` gives it for the same questions: from what was packed, never
// from the bank or the test as they are by now.
export async function paperFromPack(
  plan: PaperPlan,
  seed: string,
  read: PaperReader,
): Promise<{ paperId: Types.ObjectId | null; paper: PaperRef[] }> {
  const picks = drawSections(plan.draws, seed);
  if (!picks) throw new Error('A packed pool cannot meet its own rules.');
  const drawn = [...picks.values()].flat().map((id) => plan.paperIds[id]);
  const papers = await read([...(plan.paperId ? [plan.paperId] : []), ...drawn]);
  const paperOfId = new Map(papers.map((paper) => [String(paper._id), paper]));
  const kept = (id: string) => {
    const paper = paperOfId.get(id);
    if (!paper) throw new Error(`Paper ${id} of a pack is not kept.`);
    return paper;
  };
  const drawOf = new Map(plan.draws.map((draw) => [draw.id, draw]));
  const own = plan.paperId ? kept(plan.paperId) : null;
  const paper = lineUp(
    { ...plan, sections: plan.sections.map((id) => ({ id, draw: drawOf.get(id) ?? null })) },
    own?.items ?? [],
    (sectionId) =>
      (picks.get(sectionId) ?? []).map((id) => {
        const { _id, items } = kept(plan.paperIds[id]);
        return { item: items[0], paperId: _id };
      }),
    seed,
  );
  return { paperId: own?._id ?? null, paper };
}
