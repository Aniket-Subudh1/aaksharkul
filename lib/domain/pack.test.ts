import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PackedItem } from '@/lib/schemas/sitting';
import { itemsOf, lock, paperWeight, sitsAtEdge, unlock } from './pack';
import { seededShuffle } from './shuffle';

describe('which tests are taken at the edge', () => {
  const quiz = { offeringId: 'a-course', durationMin: 30, proctoring: null, items: [{ type: 'mcq' }] };
  it.each([
    ['a course quiz with a time limit', {}, true],
    ['a course quiz without one', { durationMin: null }, false],
    ['a test of its own without one', { offeringId: null, durationMin: null }, true],
    ['a proctored test', { proctoring: { camera: true } }, false],
    ['written answers beside objective ones', { items: [{ type: 'matching' }, { type: 'text' }] }, true],
    ['one code question among others', { items: [{ type: 'mcq' }, { type: 'code' }] }, false],
    ['a file to hand in', { items: [{ type: 'file' }] }, false],
    ['a test that only draws from a bank', { items: [] }, true],
  ])('%s: %o', (_, change, expected) => {
    expect(sitsAtEdge({ ...quiz, ...change })).toBe(expected);
  });
});

describe('the lock on a paper', () => {
  const key = '0123456789abcdef'.repeat(4);
  const iv = () => crypto.getRandomValues(new Uint8Array(12));
  const text = JSON.stringify({ prompt: 'Which is right? सही उत्तर' });

  it('opens with its key', async () => {
    const file = await lock(text, key, iv());
    expect(new TextDecoder().decode(file)).not.toContain('Which');
    expect(await unlock(file, key)).toBe(text);
  });
  // M27 (EXM-10): a hundred questions with formulas, as ready HTML names every stroke of them.
  it('holds a squeezed paper, a tenth of the size and the same words', async () => {
    const formula = (n: number) =>
      `<span class="katex"><math><mfrac><mi>x</mi><mn>${n}</mn></mfrac></math><span class="katex-html" aria-hidden="true">${`<span class="vlist-r"><span class="vlist" style="height:${n / 7}em;"><span style="top:-${n / 9}em;"></span></span></span>`.repeat(12)}</span></span>`;
    const maths = JSON.stringify(
      Array.from({ length: 600 }, (_, n) => ({ id: n.toString(16).padStart(24, '0'), text: `<p>${formula(n)}</p>` })),
    );
    const [plain, small] = [await lock(maths, key, iv()), await lock(gzipSync(maths), key, iv())];
    expect(plain.length).toBeGreaterThan(800_000);
    expect(small.length).toBeLessThan(plain.length / 10);
    expect(await unlock(small, key)).toBe(maths);
    expect(await unlock(plain, key)).toBe(maths);
    expect(await unlock(await lock(gzipSync(text), key, iv()), key)).toBe(text);
  });
  it('opens with no other, and not once the file was changed', async () => {
    const file = await lock(text, key, iv());
    await expect(unlock(file, `1${key.slice(1)}`)).rejects.toThrow();
    for (const at of [0, 20, file.length - 1]) {
      const changed = file.slice();
      changed[at] ^= 1;
      await expect(unlock(changed, key)).rejects.toThrow();
    }
  });
});

// M27 §10.2.
describe('a paper’s weight', () => {
  it.each([
    [104_000, 0, 1, false],
    [300_000, 0, 2, false],
    [300_001, 0, 2, true],
    [1_854_000, 0, 10, true],
    [104_000, 1_000_000, 6, false],
    [104_000, 1_000_001, 6, true],
    [400_000, 2_000_000, 12, true],
  ])('%i bytes of words and %i of pictures arrive in %i s', (words, pictures, seconds, heavy) => {
    expect(paperWeight(words, pictures)).toEqual({ bytes: words + pictures, seconds, heavy });
  });
});

describe('an attempt’s questions on the device', () => {
  const [A, B, C] = ['a', 'b', 'c'].map((letter) => letter.repeat(24));
  const named = (...texts: string[]) => texts.map((text, i) => ({ id: String(i).repeat(24), text }));
  const item = (id: string, over: Partial<PackedItem> = {}): PackedItem => ({
    id,
    type: 'mcq',
    prompt: `<p>${id[0]}</p>`,
    maxMarks: 1,
    negativeMarks: 0,
    partialCredit: false,
    sectionId: null,
    options: named('one', 'two', 'three'),
    template: null,
    pairs: null,
    second: null,
    ...over,
  });

  it('stand in the order our server gave, the drawn ones among them, each with its options in order', () => {
    const order = [
      { id: C, order: '201' },
      { id: A, order: null },
    ];
    const items = itemsOf({ items: [item(A), item(B)] }, [item(C)], order, 'x');
    expect(items.map((i) => [i.id, i.options?.map((o) => o.text)])).toEqual([
      [C, ['three', 'one', 'two']],
      [A, ['one', 'two', 'three']],
    ]);
  });
  it('a matching question’s right sides are shuffled by the attempt', () => {
    const pairs = { lefts: named('l1', 'l2', 'l3', 'l4'), rights: named('r1', 'r2', 'r3', 'r4') };
    const matching = item(A, { type: 'matching', options: null, pairs });
    const [shown] = itemsOf({ items: [matching] }, [], [{ id: A, order: null }], 'attempt-7');
    expect(shown.pairs).toEqual({ lefts: pairs.lefts, rights: seededShuffle(pairs.rights, `attempt-7:${A}:rights`) });
  });
  it('a paper packed before a question could have a second language is still read', () => {
    const { second, ...before } = item(A);
    expect(PackedItem.parse(before)).toEqual({ ...before, second });
  });
  it('a question that was not sent is a fault, never left out', () => {
    expect(() => itemsOf({ items: [] }, [], [{ id: A, order: null }], 'x')).toThrow('not in the paper');
  });
});
