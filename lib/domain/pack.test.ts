import { describe, expect, it } from 'vitest';
import { lock, sitsAtEdge, unlock } from './pack';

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
