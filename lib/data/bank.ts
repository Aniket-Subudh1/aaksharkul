import 'server-only';
import { notFound } from 'next/navigation';
import { Types, type QueryFilter } from 'mongoose';
import { bankAccess } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { teacherItemOf, type TeacherItem } from '@/lib/data/assessments';
import { escapeRegex } from '@/lib/data/courses';
import { getSettings } from '@/lib/data/settings';
import { db } from '@/lib/db';
import { plainText } from '@/lib/domain/rich-text';
import { languageNames } from '@/lib/domain/runner';
import { aiConfigured } from '@/lib/integrations/ai';
import { BankItem, type BankItemDoc } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { ITEM_TYPES, type Difficulty, type ItemType } from '@/lib/schemas/assessment';
import { BANK_LIMITS, type BankFilter } from '@/lib/schemas/bank';
import { pageSize, RichTextDoc } from '@/lib/schemas/common';
import type { BLOOM_LEVELS } from '@/lib/schemas/structure';

export type BankRow = {
  id: string;
  type: ItemType;
  question: string;
  // What else there is to it: "4 options", "rubric 3 criteria", "2 blanks".
  detail: string | null;
  difficulty: Difficulty | null;
  topic: string | null;
  coCodes: string[];
  bloomLevel: (typeof BLOOM_LEVELS)[number] | null;
  usedCount: number;
  // TP-10: written by the AI and not reviewed yet.
  aiDraft: boolean;
};

export type BankPage = {
  canEdit: boolean;
  // M20b (TST-03, J8): without a course, whether this is the workspace's shared bank; whether the viewer may look at
  // the shared one (anyone who makes tests, and `bank.manage`) and copy their own questions into it (`bank.manage`).
  shared: boolean;
  seesShared: boolean;
  copiesToShared: boolean;
  // The course's title, or null for the viewer's own bank.
  courseTitle: string | null;
  cos: { id: string; code: string; statement: string }[];
  topics: string[];
  // Reviewed questions only; `drafts` counts the AI's waiting for review (TP-10).
  stats: { total: number; easy: number; medium: number; hard: number; untagged: number; drafts: number };
  // TP-10: whether the AI helpers are set up (its key is on the server).
  aiReady: boolean;
  // M20 (SMP-04): outcomes, thinking levels, programs and AI drafts, each only where the workspace has its module.
  has: { outcomes: boolean; lab: boolean; ai: boolean };
  rows: BankRow[];
  total: number;
  // TP-09: the languages a code question may offer.
  languages: { key: string; label: string }[];
};

const detailOf = (doc: Pick<BankItemDoc, 'type' | 'options' | 'rubric' | 'blanks' | 'pairs'>): string | null => {
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  if (doc.type === 'ordering' && doc.options) return n(doc.options.length, 'step');
  if (doc.options) return n(doc.options.length, 'option');
  if (doc.rubric && doc.rubric.length > 0) {
    return `rubric, ${doc.rubric.length} ${doc.rubric.length === 1 ? 'criterion' : 'criteria'}`;
  }
  if (doc.blanks) return n(doc.blanks.length, 'blank');
  if (doc.pairs) return n(doc.pairs.length, 'pair');
  return null;
};

type RowSource = Pick<
  BankItemDoc,
  | 'type'
  | 'prompt'
  | 'difficulty'
  | 'topic'
  | 'coIds'
  | 'bloomLevel'
  | 'usedCount'
  | 'aiDraft'
  | 'options'
  | 'rubric'
  | 'blanks'
  | 'pairs'
> & { _id: Types.ObjectId };

const rowOf = (doc: RowSource, codeOf: ReadonlyMap<string, string>): BankRow => ({
  id: String(doc._id),
  type: doc.type,
  question: plainText(RichTextDoc.safeParse(doc.prompt).data ?? null) || 'Untitled question',
  detail: detailOf(doc),
  difficulty: doc.difficulty ?? null,
  topic: doc.topic ?? null,
  coCodes: doc.coIds.flatMap((id) => codeOf.get(String(id)) ?? []),
  bloomLevel: doc.bloomLevel ?? null,
  usedCount: doc.usedCount,
  aiDraft: doc.aiDraft ?? false,
});

// TP-05: a bank's page of questions, newest first, with its counts by level and how many lack a course outcome.
export async function getBank(offeringId: string | undefined, filter: BankFilter, page: number): Promise<BankPage> {
  const viewer = await requireViewer('member');
  const bank = await bankAccess(viewer, offeringId, filter.bank === 'shared');
  await db();
  const q = filter.q?.trim();
  const type = ITEM_TYPES.find((t) => t === filter.type);
  const query: QueryFilter<BankItemDoc> = {
    ...bank.filter,
    ...(type ? { type } : {}),
    ...(filter.difficulty ? { difficulty: filter.difficulty } : {}),
    ...(filter.coId ? { coIds: new Types.ObjectId(filter.coId) } : {}),
    ...(filter.topic ? { topic: filter.topic } : {}),
    ...(q ? { 'prompt.content.content.text': { $regex: escapeRegex(q), $options: 'i' } } : {}),
  };
  const reviewed = { ...bank.filter, aiDraft: { $ne: true } };
  const [docs, total, levels, untagged, drafts, topics, course, runner] = await Promise.all([
    BankItem.find(query, {
      type: 1,
      prompt: 1,
      difficulty: 1,
      topic: 1,
      coIds: 1,
      bloomLevel: 1,
      usedCount: 1,
      aiDraft: 1,
      options: 1,
      rubric: 1,
      blanks: 1,
      pairs: 1,
    })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    BankItem.countDocuments(query),
    BankItem.aggregate<{ _id: Difficulty | null; n: number }>([
      { $match: reviewed },
      { $group: { _id: '$difficulty', n: { $sum: 1 } } },
    ]),
    bank.courseId ? BankItem.countDocuments({ ...reviewed, coIds: { $size: 0 } }) : 0,
    BankItem.countDocuments({ ...bank.filter, aiDraft: true }),
    BankItem.distinct('topic', bank.filter),
    bank.courseId
      ? Course.findById(bank.courseId, { title: 1, 'cos._id': 1, 'cos.code': 1, 'cos.statement': 1 }).lean()
      : null,
    getSettings('codeRunner'),
  ]);
  const has = {
    outcomes: viewerHas(viewer, 'outcomes'),
    lab: viewerHas(viewer, 'lab'),
    ai: viewerHas(viewer, 'ai'),
  };
  const cos = has.outcomes
    ? (course?.cos ?? []).map((co) => ({ id: String(co._id), code: co.code, statement: co.statement }))
    : [];
  const codeOf = new Map(cos.map((co) => [co.id, co.code]));
  const level = (name: Difficulty) => levels.find((l) => l._id === name)?.n ?? 0;
  const own = !offeringId;
  return {
    canEdit: bank.canEdit,
    shared: 'shared' in bank.filter,
    seesShared: own && (viewer.permissions.has('tests.create') || viewer.permissions.has('bank.manage')),
    copiesToShared: 'ownerId' in bank.filter && viewer.permissions.has('bank.manage'),
    courseTitle: course?.title ?? null,
    languages: languageNames(runner.languages),
    cos,
    topics: topics
      .filter((t): t is string => typeof t === 'string')
      .sort()
      .slice(0, 200),
    stats: {
      total: levels.reduce((sum, l) => sum + l.n, 0),
      easy: level('easy'),
      medium: level('medium'),
      hard: level('hard'),
      untagged,
      drafts,
    },
    aiReady: has.ai && aiConfigured(),
    has,
    rows: docs.map((doc) => rowOf(doc, codeOf)),
    total,
  };
}

// One bank question for its edit dialog, with its key (only whoever may read the bank gets here), and whether it is an
// AI draft waiting for review.
export async function getBankItem(
  offeringId: string | undefined,
  bankItemId: string,
  shared = false,
): Promise<TeacherItem & { aiDraft: boolean }> {
  const viewer = await requireViewer('member');
  const bank = await bankAccess(viewer, offeringId, shared);
  if (!Types.ObjectId.isValid(bankItemId)) notFound();
  await db();
  const doc = await BankItem.findOne({ _id: bankItemId, ...bank.filter }).lean();
  if (!doc) notFound();
  return { ...teacherItemOf(doc), aiDraft: doc.aiDraft ?? false };
}

// TP-05: the builder's "Add from the bank": up to BANK_LIMITS.pick of the newest questions of the types the test
// uses, found by words or topic. The bank is the test's course's, or for a standalone test the viewer's own or, with
// `shared`, the workspace's (M20b). M20b (J8): **Copy to the shared bank** reads one's own a page of `size` at a time.
export async function pickFromBank(
  offeringId: string | null,
  types: readonly ItemType[],
  filter: { q?: string; topic?: string; shared?: boolean; page?: number },
  size: number = BANK_LIMITS.pick,
): Promise<{ rows: BankRow[]; total: number }> {
  const viewer = await requireViewer('member');
  const bank = await bankAccess(viewer, offeringId ?? undefined, filter.shared);
  await db();
  const q = filter.q?.trim();
  const query: QueryFilter<BankItemDoc> = {
    ...bank.filter,
    type: { $in: types },
    aiDraft: { $ne: true },
    ...(filter.topic ? { topic: filter.topic } : {}),
    ...(q ? { 'prompt.content.content.text': { $regex: escapeRegex(q), $options: 'i' } } : {}),
  };
  const [docs, total, course] = await Promise.all([
    BankItem.find(query, {
      type: 1,
      prompt: 1,
      difficulty: 1,
      topic: 1,
      coIds: 1,
      bloomLevel: 1,
      usedCount: 1,
      aiDraft: 1,
      options: 1,
      rubric: 1,
      blanks: 1,
      pairs: 1,
    })
      .sort({ createdAt: -1, _id: -1 })
      .skip(((filter.page ?? 1) - 1) * size)
      .limit(size)
      .lean(),
    BankItem.countDocuments(query),
    bank.courseId ? Course.findById(bank.courseId, { 'cos._id': 1, 'cos.code': 1 }).lean() : null,
  ]);
  const codeOf = new Map((course?.cos ?? []).map((co) => [String(co._id), co.code]));
  return { rows: docs.map((doc) => rowOf(doc, codeOf)), total };
}
