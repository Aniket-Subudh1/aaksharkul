import { describe, expect, it } from 'vitest';
import { staying, testProblems } from './questions';

// Which options stay, by their places.
const stay = (...options: string[]) => staying(options).flatMap((stays, place) => (stays ? [place] : []));

describe('staying', () => {
  it('keeps an option about all the others last', () => {
    for (const words of [
      'All of the above',
      'all the above.',
      'None of the above',
      'Any of the above',
      'Some of the above',
      'None of these',
      'None',
      'All of these are correct',
      'उपरोक्त सभी',
      'उपर्युक्त सभी।',
      'उपरोक्त में से कोई नहीं',
      'इनमें से कोई नहीं',
      'इनमें से कोई भी नहीं',
      'ये सभी',
      'कोई नही',
      'इनमें से कोई नहीं (None of these)',
      'None of these / इनमें से कोई नहीं',
      '(d) None of the above',
    ]) {
      expect(stay('Iron', 'Copper', 'Zinc', words), words).toEqual([3]);
    }
    expect(stay('Iron', 'Copper', 'All of the above', 'None of the above')).toEqual([2, 3]);
  });

  it('keeps every option where the one about the others is not the last', () => {
    // "Above" would come to mean Zinc too.
    expect(stay('Iron', 'Copper', 'All of the above', 'Zinc')).toEqual([0, 1, 2, 3]);
    expect(stay('None', 'One', 'Two', 'Three')).toEqual([0, 1, 2, 3]);
  });

  it('keeps every option where one names others, by letter or as both', () => {
    for (const words of [
      'Both (a) and (b)',
      'Both A and B',
      'A and C only',
      '(a)and(b)',
      'A, B, and C',
      'a, b and c',
      'Only (b)',
      'Neither (a) nor (b)',
      '(A) और (B) दोनों सही हैं',
      'केवल A सही है।',
      '(अ) और (ब) दोनों',
      'ए और बी दोनों',
      'Both',
      'Both of the above',
      'Both AB',
      'उपरोक्त दोनों',
      'दोनों',
    ]) {
      expect(stay('Iron', 'Copper', 'Zinc', words), words).toEqual([0, 1, 2, 3]);
    }
  });

  it('shuffles options that only look like it', () => {
    expect(stay('Iron', 'Copper', 'Zinc', 'Tin')).toEqual([]);
    expect(stay('1 cm above the nail', 'All primary teeth', 'Both mother and baby are safe', 'A few minutes')).toEqual(
      [],
    );
    expect(stay('Kept for a day', 'Warmed', 'Boiled', 'Cooled')).toEqual([]);
    expect(stay('सभी विद्यार्थी', 'सिंचाई के लिए उपयुक्त भूमि', 'बिंदु', 'रेखा')).toEqual([]);
    // Letters of statements in the question: every option names them, so none of them is an option.
    expect(stay('केवल A', 'केवल B', 'A और B दोनों', 'A और B में से कोई नहीं')).toEqual([]);
    expect(
      stay('(A) सही है, (B) गलत है', '(A) गलत है, (B) सही है', '(A) और (B) दोनों सही हैं', '(A) और (B) दोनों गलत हैं'),
    ).toEqual([]);
    expect(stay('a-i, b-ii, c-iii', 'a-ii, b-i, c-iii', 'a-iii, b-ii, c-i')).toEqual([]);
    // A letter no option has.
    expect(stay('Hepatitis', 'Both E and F', 'Mumps')).toEqual([]);
  });
});

type Item = Parameters<typeof testProblems>[0]['items'][number];
const mcq = (texts: string[], right = 0, over: Partial<Item> = {}): Item => ({
  type: 'mcq',
  options: texts.map((text, i) => ({ _id: `o${i}`, text })),
  answer: { optionId: `o${right}` },
  explanation: { type: 'doc' },
  ...over,
});
const FOUR = ['Iron', 'Copper', 'Zinc', 'Tin'];
const said = (over: Partial<Parameters<typeof testProblems>[0]>) =>
  testProblems({ sections: [], items: [], shuffleOptions: false, showExplanations: false, ...over });

describe('testProblems', () => {
  it('names a section without questions, and stops', () => {
    const sections = [
      { _id: 'a', title: 'Section A' },
      { _id: 'b', title: 'Section B' },
      { _id: 'c', title: 'Section C', draw: { count: 5 } },
    ];
    expect(said({ sections, items: [mcq(FOUR, 0, { sectionId: 'a' })] })).toEqual([
      { text: 'Section B is empty', stops: true },
    ]);
  });

  it('names two options that read the same, and stops', () => {
    const same = ['9.8 m/s²', '98 m/s²', '0.98 m/s²', ' 9.8  m/s² '];
    expect(said({ items: [mcq(FOUR), mcq(same)] })).toEqual([
      { text: 'Options a and d of question 2 are the same', stops: true },
    ]);
    // A capital can be the whole difference: cobalt and carbon monoxide.
    expect(said({ items: [mcq(['Co', 'CO', 'C', 'O'])] })).toEqual([]);
    // One letter written in two ways (e with its accent) reads the same.
    expect(said({ items: [mcq(['caf\u00e9', 'tea', 'cafe\u0301'])] })).toEqual([
      { text: 'Options a and c of question 1 are the same', stops: true },
    ]);
    expect(said({ items: [mcq(['Boil', 'Cool', 'Boil'], 0, { type: 'ordering', answer: null })] })).toEqual([
      { text: 'Steps 1 and 3 of question 1 are the same', stops: true },
    ]);
  });

  it('says it once for several questions', () => {
    const same = ['Iron', 'Tin', 'Iron'];
    expect(said({ items: [mcq(same), mcq(FOUR), mcq(same), mcq(same)] })).toEqual([
      { text: 'Questions 1, 3, 4 have options that are the same', stops: true },
    ]);
  });

  it('reads the options of the second language too', () => {
    const second = { language: 'hi' as const, options: [{ text: 'लोहा' }, { text: 'ताँबा' }, { text: 'लोहा' }] };
    expect(said({ items: [mcq(['Iron', 'Copper', 'Steel'], 0, { second })] })).toEqual([
      { text: 'Options a and c of question 1 are the same in Hindi', stops: true },
    ]);
  });

  it('counts the questions without an explanation, only where the test shows them', () => {
    const items = [mcq(FOUR), mcq(FOUR, 1, { explanation: null }), mcq(FOUR, 2, { explanation: null })];
    expect(said({ items })).toEqual([]);
    expect(said({ items, showExplanations: true })).toEqual([
      { text: '2 questions have no explanation', stops: false },
    ]);
    expect(said({ items: items.slice(0, 2), showExplanations: true })).toEqual([
      { text: '1 question has no explanation', stops: false },
    ]);
  });

  // `right` of `of` questions have (b); the others take turns between a, c and d.
  const letters = (right: number, of: number, texts = FOUR) =>
    Array.from({ length: of }, (_, i) => mcq(texts, i < right ? 1 : [0, 2, 3][i % 3]));

  it('asks when one letter is right more often than chance gives in a hundred papers', () => {
    for (const [right, of] of [
      [11, 20],
      [22, 50],
      [38, 100],
      // Fewer than twenty say nothing.
      [19, 19],
    ]) {
      expect(said({ items: letters(right, of) }), `${right} of ${of}`).toEqual([]);
    }
    for (const [right, of] of [
      [12, 20],
      [23, 50],
      [39, 100],
    ]) {
      expect(said({ items: letters(right, of) })).toEqual([
        { text: `${right} of ${of} right answers are (b)`, stops: false },
      ]);
    }
  });

  it('asks nothing of letters that are shuffled for each student', () => {
    expect(said({ items: letters(50, 50), shuffleOptions: true })).toEqual([]);
  });
});
