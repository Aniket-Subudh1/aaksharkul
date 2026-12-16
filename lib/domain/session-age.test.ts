import { describe, expect, it } from 'vitest';
import { sessionAge } from './session-age';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// M19 §10.5.
describe('sessionAge', () => {
  it.each([
    [false, 23 * HOUR + 59 * MINUTE, 'fresh'],
    [false, DAY, 'renew'],
    [false, 29 * DAY, 'renew'],
    [false, 30 * DAY, 'over'],
    [true, 10 * MINUTE - 1000, 'fresh'],
    [true, 10 * MINUTE, 'renew'],
    [true, 2 * HOUR + 59 * MINUTE, 'renew'],
    [true, 3 * HOUR, 'over'],
  ] as const)('shared %s, %i ms since it was renewed → %s', (shared, age, answer) => {
    const at = Date.UTC(2026, 11, 17, 4, 30);
    expect(sessionAge(at, at + age, shared)).toBe(answer);
  });
});
