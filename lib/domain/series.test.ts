import { describe, expect, it } from 'vitest';
import { pctOf, seriesStandings } from './series';

// M20b §10.4, worked by hand. Released: T1 (100 marks), T2 (50), T3 (50); 200 together.
const tests = [
  { id: 't1', maxMarks: 100 },
  { id: 't2', maxMarks: 50 },
  { id: 't3', maxMarks: 50 },
];
const took = (totals: (number | null)[]) =>
  totals.flatMap((total, i) => (total === null ? [] : [{ testId: tests[i].id, total, percentile: null }]));
const students = [
  { id: 'A', taken: took([80, 40, 25]) },
  { id: 'B', taken: took([90, null, 45]) },
  { id: 'C', taken: took([null, null, null]) },
  { id: 'D', taken: took([70, 45, 30]) },
  { id: 'E', taken: took([0, null, null]) },
];

describe('seriesStandings', () => {
  const rows = seriesStandings(tests, students);
  it.each([
    ['A', 145, 72.5, 3, 70, 80, 1],
    ['D', 145, 72.5, 3, 73.33, 90, 1],
    ['B', 135, 67.5, 2, 90, 90, 3],
    ['E', 0, 0, 1, 0, 0, 4],
  ])(
    '%s: scored %d, %d %%, took %d, average %d, best %d, place %d of 4',
    (id, scored, overall, taken, avg, best, rank) => {
      expect(rows.get(id)).toMatchObject({
        released: 3,
        maxMarks: 200,
        scored,
        overallPct: overall,
        taken,
        averagePct: avg,
        bestPct: best,
        rank,
        of: 4,
      });
    },
  );

  it('gives someone who took none a row without a place', () => {
    expect(rows.get('C')).toMatchObject({ scored: 0, overallPct: 0, taken: 0, averagePct: null, bestPct: null });
    expect(rows.get('C')?.rank).toBeNull();
    expect(rows.get('C')?.of).toBe(4);
  });

  it('keeps the percentages of the last five tests taken, oldest first', () => {
    expect(rows.get('A')?.recent).toEqual([80, 80, 50]);
    const seven = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, maxMarks: 10 }));
    const all = seven.map((test, i) => ({ testId: test.id, total: i, percentile: 10 * i }));
    const row = seriesStandings(seven, [{ id: 'X', taken: all }]).get('X');
    expect(row?.recent).toEqual([20, 30, 40, 50, 60]);
    expect(row?.averagePercentile).toBe(30);
  });

  it('rounds a percentage to two places: 1 of 3 is 33.33', () => {
    const row = seriesStandings(
      [{ id: 't', maxMarks: 3 }],
      [{ id: 'A', taken: [{ testId: 't', total: 1, percentile: 50 }] }],
    );
    expect(row.get('A')).toMatchObject({ overallPct: 33.33, averagePct: 33.33, bestPct: 33.33, rank: 1, of: 1 });
  });

  it('has no rows while nothing is released', () => {
    expect(seriesStandings([], students).size).toBe(0);
  });

  it('does not count a test that is not in the series', () => {
    const row = seriesStandings(tests, [{ id: 'A', taken: [{ testId: 'other', total: 9, percentile: 90 }] }]).get('A');
    expect(row).toMatchObject({ scored: 0, taken: 0, rank: null, of: 0 });
  });
});

describe('pctOf', () => {
  it.each([
    [1, 3, 33.33],
    [2, 3, 66.67],
    [145, 200, 72.5],
    [0, 50, 0],
    [5, 0, 0],
  ])('%d of %d → %d', (scored, maxMarks, pct) => {
    expect(pctOf(scored, maxMarks)).toBe(pct);
  });
});
