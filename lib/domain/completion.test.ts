import { describe, expect, it } from 'vitest';
import { completionDate, courseProgress, videoDone } from './completion';

const P = (done: boolean) => ({ published: true, done });
const U = (done: boolean) => ({ published: false, done });

// M20 §10.4, worked by hand.
describe('videoDone', () => {
  it.each([
    [89.99, 90, false],
    [90, 90, true],
    [0, 1, false],
  ])('%s %% watched of %s %% needed: %s', (progress, needed, done) => {
    expect(videoDone(progress, needed)).toBe(done);
  });
});

describe('courseProgress', () => {
  it('is nothing of nothing for a course with no published step', () => {
    expect(courseProgress([])).toEqual({ done: 0, total: 0, complete: false, pct: 0 });
  });

  it('rounds 200 ÷ 3 to 66.67', () => {
    expect(courseProgress([P(true), P(true), P(false)])).toEqual({ done: 2, total: 3, complete: false, pct: 66.67 });
  });

  it('leaves out an unpublished step, done or not', () => {
    expect(courseProgress([P(true), P(true), P(true), U(false)])).toEqual({
      done: 3,
      total: 3,
      complete: true,
      pct: 100,
    });
    expect(courseProgress([P(true), U(true), P(false)])).toEqual({ done: 1, total: 2, complete: false, pct: 50 });
  });
});

describe('completionDate', () => {
  const t0 = new Date('2027-02-03T05:00:00Z');
  const t = new Date('2027-03-01T05:00:00Z');
  it('is set the first time the course is complete, and kept after', () => {
    expect(completionDate(null, { complete: true }, t)).toEqual(t);
    expect(completionDate(t0, { complete: false }, t)).toEqual(t0);
    expect(completionDate(t0, { complete: true }, t)).toEqual(t0);
    expect(completionDate(null, { complete: false }, t)).toBeNull();
  });
});
