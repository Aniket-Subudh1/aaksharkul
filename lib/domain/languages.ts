import type { Language } from '@/lib/schemas/languages';

// M23 (INS-07): reading a question in one of its two languages. Only its words change: an answer names options by their
// ids, so it stays as it is when the language does.

type Pair = { first: Language; language: Language };
type Words = { id: string; text: string };
type Question = {
  template: string | null;
  options: Words[] | null;
  pairs: { lefts: Words[]; rights: Words[] } | null;
  second: (Pair & { template: string | null; texts: Record<string, string> }) | null;
};

// The languages some questions can be read in, those of their own texts first; none where each has one text alone.
export const languagesOf = (questions: readonly { second: Pair | null }[]): Language[] => {
  const pairs = questions.flatMap(({ second }) => second ?? []);
  return [...new Set([...pairs.map((pair) => pair.first), ...pairs.map((pair) => pair.language)])];
};

// The question as someone who reads in `language` finds it: one with no text in it keeps its own.
export function wordsIn<Q extends Question>(question: Q, language: Language | null): Q {
  const { second, options, pairs } = question;
  if (!second || second.language !== language) return question;
  const say = ({ id, text }: Words) => ({ id, text: second.texts[id] ?? text });
  return {
    ...question,
    template: second.template ?? question.template,
    options: options && options.map(say),
    pairs: pairs && { lefts: pairs.lefts.map(say), rights: pairs.rights.map(say) },
  };
}
