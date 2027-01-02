import type { LateRule } from '@/lib/schemas/assessment';

// M27 (EXM-09): answers that came after the end of a test, counted or left out (docs/milestones/M27-exams.md §10.1).

// What a test does with late answers nobody has decided on. `answersFrom` is when anybody could first see right answers
// of this test: null for never, the opening where each sees them at their own hand-in, else when results went out. What
// came after that is always asked about: somebody else's phone could have shown it.
export const lateRule = (rule: LateRule, arrivedAt: Date, answersFrom: Date | null): LateRule =>
  rule === 'count' && (answersFrom === null || arrivedAt < answersFrom) ? 'count' : 'ask';

type Scored = { by: string };
type Kept<A, S> = { answers: Record<string, A>; scores: Record<string, S> };
// `answers` are the late ones (null: the question was emptied), each with what a person gave it while it counted.
// `before` is there while they count: what stood in their place.
type Late<A, S> = {
  answers: Record<string, { answer?: A | null; score?: S | null }>;
  before?: Record<string, { answer?: A | null; score?: S | null }> | null;
};

// The same answer, in whatever order its fields were written down.
const wordsOf = (answer: unknown) =>
  JSON.stringify(answer ?? null, (_, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
export const sameAnswer = (a: unknown, b: unknown) => wordsOf(a) === wordsOf(b);

// Takes late answers off again: every answer and mark as it stood before.
export function leaveLate<A, S extends Scored>(
  kept: Kept<A, S>,
  late: Late<A, S>,
): { kept: Kept<A, S>; late: Late<A, S> } {
  const answers = { ...kept.answers };
  const scores = { ...kept.scores };
  const lateAnswers = { ...late.answers };
  for (const [id, was] of Object.entries(late.before ?? {})) {
    const mine = lateAnswers[id];
    const score = scores[id];
    if (mine && score && score.by !== 'auto' && sameAnswer(answers[id], mine.answer)) {
      lateAnswers[id] = { ...mine, score };
    }
    if (was.answer) answers[id] = was.answer;
    else delete answers[id];
    if (was.score) scores[id] = was.score;
    else delete scores[id];
  }
  return { kept: { answers, scores }, late: { answers: lateAnswers } };
}

// Lays late answers over what stood before, always beginning from that: counted twice, or again after more came, they
// give what counting them once would have given. `mark` is the server's own mark for an answer; undefined when a person
// or the code runner gives it, and then the question waits.
export function countLate<A, S extends Scored>(
  kept: Kept<A, S>,
  late: Late<A, S>,
  mark: (id: string, answer: A | null) => S | undefined,
): { kept: Kept<A, S>; late: Late<A, S> } {
  const first = leaveLate(kept, late);
  const answers = { ...first.kept.answers };
  const scores = { ...first.kept.scores };
  const before: NonNullable<Late<A, S>['before']> = {};
  for (const [id, { answer = null, score: given }] of Object.entries(first.late.answers)) {
    before[id] = { answer: answers[id] ?? null, score: scores[id] ?? null };
    if (answer) answers[id] = answer;
    else delete answers[id];
    const score = given ?? mark(id, answer);
    if (score) scores[id] = score;
    else delete scores[id];
  }
  return { kept: { answers, scores }, late: { ...first.late, before } };
}
