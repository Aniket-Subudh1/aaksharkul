import type { ItemType } from '@/lib/schemas/assessment';
import { LANGUAGES, type Language } from '@/lib/schemas/languages';

// --- Options that speak of the others (M27 §10.3) ---

// What an option is called by the others: our letters, and those a Hindi paper uses for them.
const LETTERS = new Map(
  ['aअकए', 'bबख', 'cसग', 'dदघ', 'e', 'f', 'g', 'h'].flatMap((names, place) => [...names].map((name) => [name, place])),
);
['बी', 'सी', 'डी'].forEach((name, i) => LETTERS.set(name, i + 1));

const LETTER = `(?:${[...LETTERS.keys()].sort((a, b) => b.length - a.length).join('|')})`;
const MAYBE_BRACKETED = `[([]?${LETTER}[)\\]]?`;
const JOINED = ',?(?:\\s+|(?<=[)\\]]))(?:and|or|nor|और|एवं|तथा|या|अथवा|व)(?:\\s+|(?=[([]))|\\s*[,&]\\s*';
// "(a)", "A and B", "a, b और c", "only B", "केवल A सही है", "A only": a letter that names an option or a statement. A
// letter alone is a word or a thing ("a few", "Vitamin A").
const NAMING = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}])(?:[([]${LETTER}[)\\]]|${MAYBE_BRACKETED}(?:(?:${JOINED})${MAYBE_BRACKETED})+|` +
    `(?:only|केवल|सिर्फ)\\s+${LETTER}(?=\\s+(?:is|सही|सत्य)|[.।\\s]*$)|${LETTER}\\s+(?:only|alone)|(?<=both )${LETTER}{2})` +
    `(?![\\p{L}\\p{M}\\p{N}])`,
  'giu',
);
const ONE_LETTER = new RegExp(`(?<![\\p{L}\\p{M}])${LETTER}(?![\\p{L}\\p{M}])`, 'giu');
const LABEL = new RegExp(`^[([]?(${LETTER})[)\\].]\\s*`, 'iu');

const RIGHT = '(?: (?:is|are) (?:correct|true|right|wrong|false|incorrect)| (?:सही|सत्य|गलत|असत्य) (?:है|हैं))?';
const ABOVE_HI = '(?:उपरोक्त|उपर्युक्त|उपयुक्त|उपर|ऊपर के)';
// About all the others: "All of the above", "None of these", "इनमें से कोई नहीं".
const OF_ALL = new RegExp(
  `(?:^|\\s)(?:all|any|none|some|one|neither|either) (?:of )?(?:the )?above(?:\\s|$)|^${ABOVE_HI} (?:सभी|में से)(?:\\s|$)|` +
    `^(?:all|any|none|some|neither|either)(?: of (?:these|those|them))?${RIGHT}$|` +
    `^(?:(?:ये|इनमें से) )?(?:सभी|कोई (?:भी )?नहीं?|कोई एक)${RIGHT}$`,
  'iu',
);
// About two of them: "Both", "Both of the above", "उपरोक्त दोनों".
const OF_BOTH = new RegExp(
  `^both(?: of)?(?: (?:the )?(?:above|these|them))?${RIGHT}$|^(?:(?:${ABOVE_HI}|ये|इनमें से) )?दोनों${RIGHT}$`,
  'iu',
);

const plain = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
const placeOf = (letter: string) => LETTERS.get(letter.toLowerCase()) ?? -1;

// Without the letter some papers write into the option itself: "(d) None of the above" as the fourth.
const unlabelled = (text: string, place: number) =>
  plain(text).replace(LABEL, (label, letter: string) => (placeOf(letter) === place ? '' : label));

// Said in either language of a text in two: "None of these / इनमें से कोई नहीं", "कोई नहीं (None)".
const says = (words: RegExp, text: string) =>
  text.split(/\/| \(|\)$/).some((part) => words.test(part.trim().replace(/[.।\s]+$/, '')));

// The places of the letters a text names.
const named = (text: string) =>
  [...text.matchAll(NAMING)]
    .flatMap(([words]) => [...words.matchAll(words.length === 2 ? /./gu : ONE_LETTER)])
    .map(([letter]) => placeOf(letter));

// Which options keep their places when the others are shuffled: those at the end that speak of all the others, and every
// one where a shuffle would change what an option says. Where each option a letter could mean names letters itself, the
// letters are of statements in the question.
export function staying(options: readonly string[]): boolean[] {
  const texts = options.map(unlabelled);
  const names = texts.map(named);
  const last = texts.map((text) => says(OF_ALL, text));
  const moves =
    names.every((places, own) => places.every((place) => place === own || names[place]?.length !== 0)) &&
    !texts.some((text) => says(OF_BOTH, text)) &&
    last.every((stays, place) => !stays || last.slice(place).every(Boolean));
  return moves ? last : options.map(() => true);
}

// --- What a test still needs (M27 §10.3) ---

// `stops`: the test cannot be published while it stands.
export type Problem = { text: string; stops: boolean };

type Texts = readonly { text: string }[] | null | undefined;
type Asked = {
  type: ItemType;
  options?: readonly { _id: unknown; text: string }[] | null;
  answer?: { optionId?: unknown } | null;
  explanation?: unknown;
  second?: { language: Language; options?: Texts } | null;
};

const letterOf = (place: number) => String.fromCharCode(97 + place);

// The first two that read the same. Capitals count: Co is not CO.
function samePair(options: Texts): [number, number] | null {
  const seen = new Map<string, number>();
  for (const [place, { text }] of (options ?? []).entries()) {
    const before = seen.get(plain(text));
    if (before !== undefined) return [before, place];
    seen.set(plain(text), place);
  }
  return null;
}

// What one question still needs; `place` is its number in the test.
export function itemProblems(item: Asked, place: number): Problem[] {
  const same = (options: Texts, language = '') => {
    const pair = samePair(options);
    if (!pair) return [];
    const which =
      item.type === 'ordering'
        ? `Steps ${pair[0] + 1} and ${pair[1] + 1}`
        : `Options ${letterOf(pair[0])} and ${letterOf(pair[1])}`;
    return [{ text: `${which} of question ${place} are the same${language}`, stops: true }];
  };
  return [
    ...same(item.options),
    ...(item.second ? same(item.second.options, ` in ${LANGUAGES[item.second.language]}`) : []),
  ];
}

// The chance that at least `k` of these happen, each with its own chance.
function atLeast(k: number, chances: readonly number[]): number {
  let spread = [1];
  for (const chance of chances) {
    spread = Array.from(
      { length: spread.length + 1 },
      (_, n) => (spread[n] ?? 0) * (1 - chance) + (spread[n - 1] ?? 0) * chance,
    );
  }
  return spread.slice(k).reduce((sum, p) => sum + p, 0);
}

const FEWEST = 20;
const RARE = 0.01;

// The letter that is right more often than chance would give any letter in one paper of a hundred.
function oneLetterTooOften(items: readonly Asked[]): Problem[] {
  const keys = items.flatMap(({ type, options, answer }) => {
    const right =
      type === 'mcq' ? (options ?? []).findIndex(({ _id }) => String(_id) === String(answer?.optionId)) : -1;
    return options && right >= 0 ? [{ right, of: options.length }] : [];
  });
  if (keys.length < FEWEST) return [];
  const letters = Array.from({ length: Math.max(...keys.map((key) => key.of)) }, (_, place) => place);
  return letters.flatMap((place) => {
    const times = keys.filter((key) => key.right === place).length;
    const chance = atLeast(
      times,
      keys.map((key) => (place < key.of ? 1 / key.of : 0)),
    );
    return chance * letters.length < RARE
      ? [{ text: `${times} of ${keys.length} right answers are (${letterOf(place)})`, stops: false }]
      : [];
  });
}

// What publishing a test says of its questions, what stops it first.
export function testProblems(test: {
  sections: readonly { _id: unknown; title: string; draw?: unknown }[];
  items: readonly (Asked & { sectionId?: unknown })[];
  shuffleOptions: boolean;
  showExplanations: boolean;
}): Problem[] {
  const filled = new Set(test.items.map((item) => String(item.sectionId)));
  const faulty = test.items.flatMap((item, i) => {
    const problems = itemProblems(item, i + 1);
    return problems.length > 0 ? [{ place: i + 1, problems }] : [];
  });
  const unexplained = test.showExplanations ? test.items.filter((item) => !item.explanation).length : 0;
  return [
    ...test.sections
      .filter((section) => !section.draw && !filled.has(String(section._id)))
      .map(({ title }) => ({ text: `${title} is empty`, stops: true })),
    ...(faulty.length > 1
      ? [
          {
            text: `Questions ${faulty.map(({ place }) => place).join(', ')} have options that are the same`,
            stops: true,
          },
        ]
      : faulty.flatMap(({ problems }) => problems)),
    // Shuffled, no student sees the letter.
    ...(test.shuffleOptions ? [] : oneLetterTooOften(test.items)),
    ...(unexplained > 0
      ? [
          {
            text: `${unexplained} question${unexplained === 1 ? ' has' : 's have'} no explanation`,
            stops: false,
          },
        ]
      : []),
  ];
}
