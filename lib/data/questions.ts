import { randomBytes } from 'node:crypto';
import mongoose, { Types, type ClientSession } from 'mongoose';
import type { PaperItem } from '@/lib/data/papers';
import { rubricTotal } from '@/lib/domain/grading';
import { docOf } from '@/lib/domain/rich-text';
import { roundHalfUp } from '@/lib/domain/round';
import { inIdOrder, seededShuffle } from '@/lib/domain/shuffle';
import { AppError } from '@/lib/errors';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import type { BankItemDoc } from '@/lib/models/bank-item';
import { ASSESSMENT_LIMITS, type ItemInput, type ItemType } from '@/lib/schemas/assessment';
import type { BankCsvRow } from '@/lib/schemas/bank';
import type { RichTextDoc } from '@/lib/schemas/common';
import type { Language } from '@/lib/schemas/languages';

// M20b (TST-05): whether a test's questions, with those being added and without the one being replaced, still fit in
// one document. Sizes are what MongoDB will store (BSON).
export function fits(items: readonly unknown[], adding: readonly unknown[], replacing?: unknown): boolean {
  const size = (value: unknown) => mongoose.mongo.BSON.calculateObjectSize({ value });
  return size(items) + size(adding) - (replacing === undefined ? 0 : size(replacing)) <= ASSESSMENT_LIMITS.bytes;
}
export const TOO_LONG = 'This test has become too long to keep. Shorten a question, or split the test.';

// The ids a student's page names options, steps and sides by. MongoDB's own count up, so they would tell the order the
// teacher wrote them in, which for steps and pairs is the answer.
export const randomId = () => new Types.ObjectId(randomBytes(12));

// One question as stored, from its dialog or a CSV row: options, criteria, blanks, pairs and tests get new ids
// (A-108), the key names options by id, and marks are rounded once. Shared by an assessment's questions and the
// bank (M04b). A rubric must add up to the question's marks.
export function storedItem(input: ItemInput) {
  const maxMarks = roundHalfUp(input.maxMarks, 2);
  const rubric = input.rubric?.map((row) => ({
    _id: new Types.ObjectId(),
    ...row,
    maxMarks: roundHalfUp(row.maxMarks, 2),
  }));
  if (rubric && rubricTotal(rubric.map((row) => row.maxMarks)) !== maxMarks) {
    const sum = rubricTotal(rubric.map((row) => row.maxMarks));
    throw new AppError('VALIDATION', 'The criteria must add up to the question’s marks.', {
      'criterion[]': [`The criteria add up to ${sum}; the question has ${maxMarks} marks.`],
    });
  }
  const options = input.options?.map((text) => ({ _id: randomId(), text }));
  const pairs = input.pairs?.map((pair) => ({ _id: randomId(), rightId: randomId(), ...pair }));
  const key = input.key;
  let answer:
    | { optionId?: Types.ObjectId; optionIds?: Types.ObjectId[]; value?: number; tolerance?: number; truth?: boolean }
    | undefined;
  if (key && 'correct' in key && options) {
    answer =
      input.type === 'mcq'
        ? { optionId: options[key.correct[0]]._id }
        : { optionIds: key.correct.map((place) => options[place]._id) };
  } else if (key && 'value' in key) {
    answer = { value: key.value, tolerance: key.tolerance };
  } else if (key && 'truth' in key) {
    answer = { truth: key.truth };
  } else if (key && 'ordered' in key && options) {
    answer = { optionIds: options.map((option) => option._id) };
  }
  return {
    type: input.type,
    prompt: input.prompt,
    maxMarks,
    coIds: input.coIds.map((id) => new Types.ObjectId(id)),
    bloomLevel: input.bloomLevel,
    difficulty: input.difficulty,
    topic: input.topic,
    negativeMarks: roundHalfUp(input.negativeMarks, 2),
    partialCredit: input.partialCredit,
    explanation: input.explanation,
    options,
    answer,
    rubric,
    template: input.template ?? undefined,
    blanks: input.blanks?.map((blank) => ({ _id: new Types.ObjectId(), accepted: blank.accepted })),
    pairs,
    code: input.code
      ? { ...input.code, testCases: input.code.testCases.map((test) => ({ _id: new Types.ObjectId(), ...test })) }
      : undefined,
    // M23 (INS-07): names the question's own options and pairs, so its key is this text's too.
    second: input.second
      ? {
          ...input.second,
          options: options && input.second.options?.map((text, i) => ({ optionId: options[i]._id, text })),
          template: input.second.template ?? undefined,
          pairs: pairs && input.second.pairs?.map((pair, i) => ({ pairId: pairs[i]._id, ...pair })),
        }
      : undefined,
  };
}
export type StoredItem = ReturnType<typeof storedItem>;

// M20 (SMP-04): a workspace without outcomes does not show a question's outcomes and thinking level, so saving the
// question keeps those it has, and they are there when the module is turned on again.
export const tagsOf = (
  question: { coIds?: StoredItem['coIds']; bloomLevel?: StoredItem['bloomLevel'] } | null | undefined,
): Pick<StoredItem, 'coIds' | 'bloomLevel'> => ({
  coIds: question?.coIds ?? [],
  bloomLevel: question?.bloomLevel ?? null,
});

// The question itself, without where it is kept: for copying between a test and a bank (TP-05). Its options keep their
// ids, so its key still names them.
export function questionOf<
  T extends Pick<StoredItem, 'type' | 'prompt' | 'maxMarks' | 'coIds'> & {
    bloomLevel?: string | null;
    difficulty?: string | null;
    topic?: string | null;
    negativeMarks?: number | null;
    partialCredit?: boolean | null;
    explanation?: unknown;
    options?: unknown;
    answer?: unknown;
    rubric?: unknown;
    template?: string | null;
    blanks?: unknown;
    pairs?: unknown;
    code?: unknown;
    second?: unknown;
  },
>(doc: T) {
  return {
    type: doc.type,
    prompt: doc.prompt,
    maxMarks: doc.maxMarks,
    coIds: doc.coIds,
    bloomLevel: doc.bloomLevel,
    difficulty: doc.difficulty,
    topic: doc.topic,
    negativeMarks: doc.negativeMarks,
    partialCredit: doc.partialCredit,
    explanation: doc.explanation,
    options: doc.options,
    answer: doc.answer,
    rubric: doc.rubric,
    template: doc.template,
    blanks: doc.blanks,
    pairs: doc.pairs,
    code: doc.code,
    second: doc.second,
  };
}

export const paragraph = (text: string): RichTextDoc => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

// A bank CSV row as its dialog would have posted it; `coIds` are its CO codes already matched.
export function csvItem(row: BankCsvRow, coIds: string[]): ItemInput {
  return {
    type: row.type,
    prompt: paragraph(row.question),
    maxMarks: row.maxMarks,
    coIds,
    bloomLevel: row.bloomLevel,
    difficulty: row.difficulty,
    topic: row.topic,
    negativeMarks: row.negativeMarks,
    partialCredit: false,
    explanation: null,
    options: row.options,
    key: row.correct
      ? { correct: row.correct }
      : row.truth !== null
        ? { truth: row.truth }
        : row.value !== null
          ? { value: row.value, tolerance: row.tolerance }
          : null,
    rubric: null,
    template: null,
    blanks: null,
    pairs: null,
    code: null,
    second: null,
  };
}

// The stored total follows every change to the questions and to the sections' draws (M04b).
// The questions a correction left out (M20b, TST-04), for the pipeline below.
const LEFT_OUT = {
  $map: {
    input: {
      $filter: {
        input: { $ifNull: ['$corrections', []] },
        as: 'correction',
        cond: { $eq: ['$$correction.kind', 'leave_out'] },
      },
    },
    as: 'correction',
    in: '$$correction.itemId',
  },
};

export const recountMarks = (assessmentId: string, session?: ClientSession) =>
  Assessment.updateOne(
    { _id: assessmentId },
    [
      {
        $set: {
          maxMarks: {
            $round: [
              {
                $add: [
                  {
                    $sum: {
                      $map: {
                        input: {
                          $filter: { input: '$items', as: 'item', cond: { $not: { $in: ['$$item._id', LEFT_OUT] } } },
                        },
                        as: 'item',
                        in: '$$item.maxMarks',
                      },
                    },
                  },
                  {
                    $sum: {
                      $map: {
                        input: '$sections',
                        as: 'section',
                        in: {
                          $multiply: [
                            { $ifNull: ['$$section.draw.count', 0] },
                            { $ifNull: ['$$section.draw.marksEach', 0] },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
              2,
            ],
          },
        },
      },
    ],
    { updatePipeline: true, session },
  );

// --- What a student sees of a question ---

// An assessment's question, a paper's copy of one, or a bank's (M04b): the same fields.
export type AnyItem = (AssessmentDoc['items'][number] | PaperItem | BankItemDoc) & { _id: Types.ObjectId };

// M23 (INS-07): a question in its second language. `texts` are its options, its steps and both sides of its pairs, by the
// ids the first text's have: they are shown in the first text's order, and an answer is the same in either.
export type SecondText = {
  // The languages of the question's own text and of this one.
  first: Language;
  language: Language;
  prompt: RichTextDoc | null;
  template: string | null;
  texts: Record<string, string>;
};

export type StudentItem = {
  id: string;
  type: ItemType;
  prompt: RichTextDoc | null;
  maxMarks: number;
  // M04b: shown beside the marks ("−0.5 if wrong", "part marks").
  negativeMarks: number;
  partialCredit: boolean;
  sectionId: string | null;
  // mcq, msq, ordering (the steps in the order this attempt starts with).
  options: { id: string; text: string }[] | null;
  // fill_blank: the sentence, with ___ for each blank.
  template: string | null;
  // matching: the left sides in order and the right sides shuffled; nothing says which belong together.
  pairs: { lefts: { id: string; text: string }[]; rights: { id: string; text: string }[] } | null;
  // Shown with the marks once results are published, so the student reads how each criterion went.
  rubric: { id: string; criterion: string; maxMarks: number }[] | null;
  // TP-09: a code question's language keys (the codeRunner setting names them), a starter for each, its limits and
  // only its visible tests; how many more are hidden.
  code: {
    languages: string[];
    starter: { language: string; source: string }[];
    timeLimitSec: number;
    memoryKb: number;
    runLimit: number;
    // M20d, for SQL: whether an answer's rows must come in the expected order.
    rowOrder: boolean;
    samples: { id: string; input: string; expected: string }[];
    hidden: number;
  } | null;
  second: SecondText | null;
};

// In the order of the ids, as `inIdOrder` says: the order they are stored in is the answer to some.
function secondOf({ second, pairs }: AnyItem): SecondText | null {
  if (!second) return null;
  const texts = [
    ...(second.options ?? []).map((option): [string, string] => [String(option.optionId), option.text]),
    ...(pairs ?? []).flatMap((pair): [string, string][] => {
      const same = second.pairs?.find((p) => p.pairId.equals(pair._id));
      return same
        ? [
            [String(pair._id), same.left],
            [String(pair.rightId), same.right],
          ]
        : [];
    }),
  ];
  return {
    first: second.first,
    language: second.language,
    prompt: docOf(second.prompt),
    template: second.template ?? null,
    texts: Object.fromEntries(inIdOrder(texts, ([id]) => id)),
  };
}

// The only way a question reaches whoever takes it. No key, no accepted answers for a blank, nothing that pairs
// a matching question's sides, no hidden test of a code question, no CO tags, and no rubric until results are published.
export function toStudentItem(item: AnyItem, seed: string, resultsPublished: boolean): StudentItem {
  return {
    id: String(item._id),
    type: item.type,
    prompt: docOf(item.prompt),
    maxMarks: item.maxMarks,
    negativeMarks: item.negativeMarks,
    partialCredit: item.partialCredit,
    sectionId: 'sectionId' in item && item.sectionId ? String(item.sectionId) : null,
    options: item.options ? item.options.map((o) => ({ id: String(o._id), text: o.text })) : null,
    template: item.type === 'fill_blank' ? (item.template ?? null) : null,
    pairs: item.pairs
      ? {
          lefts: item.pairs.map((pair) => ({ id: String(pair._id), text: pair.left })),
          rights: seededShuffle(
            inIdOrder(
              item.pairs.map((pair) => ({ id: String(pair.rightId), text: pair.right })),
              (right) => right.id,
            ),
            `${seed}:${String(item._id)}:rights`,
          ),
        }
      : null,
    rubric:
      resultsPublished && item.rubric
        ? item.rubric.map((r) => ({ id: String(r._id), criterion: r.criterion, maxMarks: r.maxMarks }))
        : null,
    code: item.code
      ? {
          languages: item.code.languages,
          starter: item.code.starter.map((s) => ({ language: s.language, source: s.source })),
          timeLimitSec: item.code.timeLimitSec,
          memoryKb: item.code.memoryKb,
          runLimit: item.code.runLimit,
          rowOrder: item.code.rowOrder ?? false,
          samples: item.code.testCases
            .filter((test) => !test.hidden)
            .map((test) => ({ id: String(test._id), input: test.input, expected: test.expected })),
          hidden: item.code.testCases.filter((test) => test.hidden).length,
        }
      : null,
    second: secondOf(item),
  };
}
