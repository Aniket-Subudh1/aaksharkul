import { rankAll } from '@/lib/domain/results';
import { roundHalfUp } from '@/lib/domain/round';
import { SERIES_LIMITS } from '@/lib/schemas/series';

// M20b (TST-07): a student's standing in a test series, over the tests whose results are out.

export type SeriesStanding = {
  released: number;
  taken: number;
  scored: number;
  maxMarks: number;
  overallPct: number;
  averagePct: number | null;
  bestPct: number | null;
  averagePercentile: number | null;
  recent: number[];
  rank: number | null;
  of: number;
};

// Marks as a percentage of the maximum, to two places; a test of no marks gives 0.
export const pctOf = (scored: number, maxMarks: number) =>
  maxMarks > 0 ? roundHalfUp((100 * scored) / maxMarks, 2) : 0;
const mean = (values: readonly number[]) =>
  values.length === 0 ? null : roundHalfUp(values.reduce((sum, value) => sum + value, 0) / values.length, 2);

// `tests`: those released, in the order of their dates. `students`: everyone the series is given to, each with the
// counted total and percentile of the tests they took. A test not taken counts 0 in `scored`, because everyone is
// measured over the same tests: leaving out a hard one must not raise a place. The average and the best are over the
// tests taken. Places are among those who took at least one; equal ones share a place and the next is skipped.
// Nothing released gives no rows.
export function seriesStandings(
  tests: readonly { id: string; maxMarks: number }[],
  students: readonly { id: string; taken: readonly { testId: string; total: number; percentile: number | null }[] }[],
): Map<string, SeriesStanding> {
  const out = new Map<string, SeriesStanding>();
  if (tests.length === 0) return out;
  const maxMarks = tests.reduce((sum, test) => sum + test.maxMarks, 0);
  for (const student of students) {
    const byTest = new Map(student.taken.map((t) => [t.testId, t]));
    const sat = tests.flatMap((test) => {
      const taken = byTest.get(test.id);
      return taken ? [{ ...taken, pct: pctOf(taken.total, test.maxMarks) }] : [];
    });
    const scored = roundHalfUp(
      sat.reduce((sum, t) => sum + t.total, 0),
      2,
    );
    const pcts = sat.map((t) => t.pct);
    out.set(student.id, {
      released: tests.length,
      taken: sat.length,
      scored,
      maxMarks,
      overallPct: pctOf(scored, maxMarks),
      averagePct: mean(pcts),
      bestPct: pcts.length === 0 ? null : Math.max(...pcts),
      averagePercentile: mean(sat.flatMap((t) => (t.percentile === null ? [] : [t.percentile]))),
      recent: pcts.slice(-SERIES_LIMITS.recent),
      rank: null,
      of: 0,
    });
  }
  const placed = [...out].filter(([, row]) => row.taken > 0);
  const ranks = rankAll(placed.map(([id, row]) => ({ id, total: row.overallPct })));
  for (const [id, row] of out) {
    row.rank = ranks.get(id)?.rank ?? null;
    row.of = placed.length;
  }
  return out;
}

export type SeriesFigures = { took: number; none: number; averagePct: number | null; bestPct: number | null };

// The whole series as whoever runs it sees it: how many took at least one released test and how many none, and the
// average and the best overall percentage of those who took one.
export function seriesFigures(rows: Iterable<Pick<SeriesStanding, 'taken' | 'overallPct'>>): SeriesFigures {
  const all = [...rows];
  const pcts = all.filter((row) => row.taken > 0).map((row) => row.overallPct);
  return {
    took: pcts.length,
    none: all.length - pcts.length,
    averagePct: mean(pcts),
    bestPct: pcts.length === 0 ? null : pcts.reduce((best, pct) => Math.max(best, pct)),
  };
}
