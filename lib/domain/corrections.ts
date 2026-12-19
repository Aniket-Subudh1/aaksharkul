import { autoGrade, type AnswerKey, type GivenAnswer, type GradableItem } from '@/lib/domain/grading';
import type { CorrectionKind, ItemType } from '@/lib/schemas/assessment';

// M20b (TST-04): a question's marking put right after a test was taken. The question a student was shown never
// changes; these rules say what its answer is worth with the correction beside it.

// `answer` carries the new key in the fields a question keeps one in; `accept` is, for a single choice, the options
// that are right besides `answer.optionId`.
export type Correction = {
  kind: CorrectionKind;
  answer?: AnswerKey | null;
  blanks?: readonly { accepted: readonly string[] }[] | null;
  pairs?: readonly { id: string; rightId: string }[] | null;
  accept?: readonly string[] | null;
};

// What may be done to a question. Another answer needs a key, so not for a question a person or the code runner
// marks. Leaving out is not for a question drawn from a bank: only some students had it, and their maximum would
// differ from the others'.
export function correctionKinds(type: ItemType, drawn: boolean): CorrectionKind[] {
  const keyed = type !== 'text' && type !== 'file' && type !== 'code';
  return [...(keyed ? (['answer'] as const) : []), 'full', ...(drawn ? [] : (['leave_out'] as const))];
}

// The question to mark by: with another answer, the same question under the new key.
export function withCorrection(item: GradableItem, correction: Correction | null): GradableItem {
  if (correction?.kind !== 'answer') return item;
  return {
    ...item,
    answer: correction.answer ?? item.answer,
    blanks: correction.blanks ?? item.blanks,
    pairs: correction.pairs ?? item.pairs,
    accept: correction.accept ?? null,
  };
}

// A question's marks with its correction. Full marks go to everyone, whatever was given, also nothing, also for a
// question a person marks. A question left out scores 0 and leaves the maximum (`maxWithout`). Otherwise the answer is
// marked against the key that now holds; `before` is what the question had without a correction, and stands for a
// question a person or the code runner marks.
export function markWith(
  item: GradableItem,
  correction: Correction | null,
  given: GivenAnswer | null,
  before: number | null,
): number | null {
  if (correction?.kind === 'full') return item.maxMarks;
  if (correction?.kind === 'leave_out') return 0;
  return autoGrade(withCorrection(item, correction), given) ?? before;
}

// The maximum of a set of questions once those left out are gone: 180 becomes "out of 176".
export function maxWithout(items: readonly { id: string; maxMarks: number }[], leftOut: ReadonlySet<string>): number {
  return items.reduce((sum, item) => (leftOut.has(item.id) ? sum : sum + item.maxMarks), 0);
}
