import { describe, expect, it } from 'vitest';
import { languagesOf, wordsIn } from '@/lib/domain/languages';
import { LANGUAGE_CODES, LANGUAGES, OWN_NAMES } from '@/lib/schemas/languages';

const force = {
  id: 'q1',
  template: 'A book is pushed ___.',
  options: [
    { id: 'a', text: 'Up' },
    { id: 'b', text: 'Down' },
  ],
  pairs: { lefts: [{ id: 'l', text: 'Force' }], rights: [{ id: 'r', text: 'Newton' }] },
  second: {
    first: 'en' as const,
    language: 'hi' as const,
    template: 'किताब को ___ धकेला जाता है।',
    texts: { a: 'ऊपर', b: 'नीचे', l: 'बल', r: 'न्यूटन' },
  },
};

describe('a question read in a language', () => {
  it('has the words of its second text there, by the same ids in the same order', () => {
    expect(wordsIn(force, 'hi')).toEqual({
      ...force,
      template: 'किताब को ___ धकेला जाता है।',
      options: [
        { id: 'a', text: 'ऊपर' },
        { id: 'b', text: 'नीचे' },
      ],
      pairs: { lefts: [{ id: 'l', text: 'बल' }], rights: [{ id: 'r', text: 'न्यूटन' }] },
    });
  });

  it('keeps its own words in any other language, and where a word has no second', () => {
    expect(wordsIn(force, 'en')).toBe(force);
    expect(wordsIn(force, 'ta')).toBe(force);
    expect(wordsIn(force, null)).toBe(force);
    const plain = { ...force, second: null };
    expect(wordsIn(plain, 'hi')).toBe(plain);
    const half = { ...force, second: { ...force.second, template: null, texts: { a: 'ऊपर' } } };
    expect(wordsIn(half, 'hi').options?.map((option) => option.text)).toEqual(['ऊपर', 'Down']);
    expect(wordsIn(half, 'hi').template).toBe('A book is pushed ___.');
    expect(wordsIn({ ...force, options: null, pairs: null }, 'hi')).toMatchObject({ options: null, pairs: null });
  });
});

describe('the languages of a test', () => {
  it('are those of its questions, the first texts’ before the others, each once', () => {
    const of = (...pairs: ([typeof force.second.first | 'hi' | 'or', 'hi' | 'en' | 'or'] | null)[]) =>
      languagesOf(pairs.map((pair) => ({ second: pair && { first: pair[0], language: pair[1] } })));
    expect(of(null, ['en', 'hi'], null, ['en', 'hi'])).toEqual(['en', 'hi']);
    expect(of(['en', 'hi'], ['en', 'or'])).toEqual(['en', 'hi', 'or']);
    expect(of(['en', 'hi'], ['hi', 'en'])).toEqual(['en', 'hi']);
    expect(of(null, null)).toEqual([]);
  });

  it('each have a name of their own, no two the same', () => {
    expect(new Set(LANGUAGE_CODES.map((code) => OWN_NAMES[code])).size).toBe(LANGUAGE_CODES.length);
    expect(Object.keys(OWN_NAMES)).toEqual(Object.keys(LANGUAGES));
  });
});
