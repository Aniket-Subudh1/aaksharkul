import { roundHalfUp } from '@/lib/domain/round';

// (M04b, TP-11): what a test's results say about each taker and each question.

// Competition ranking (equal totals share a rank; 1, 2, 2, 4), and the percentile as the share of takers below plus
// half of those level, rounded to a whole number.
export function rankAll(
  totals: readonly { id: string; total: number }[],
): Map<string, { rank: number; percentile: number }> {
  const sorted = [...totals].sort((a, b) => b.total - a.total);
  const n = sorted.length;
  const out = new Map<string, { rank: number; percentile: number }>();
  // Once down the sorted list, a run of equal totals at a time.
  for (let above = 0; above < n;) {
    const { total } = sorted[above];
    let end = above;
    while (end < n && sorted[end].total === total) end++;
    const percentile = Math.round((100 * (n - end + 0.5 * (end - above))) / n);
    for (let i = above; i < end; i++) out.set(sorted[i].id, { rank: above + 1, percentile });
    above = end;
  }
  return out;
}

// The first band (highest first) whose minimum the percentage reaches; null without bands or below them all.
export function bandOf(pct: number, bands: readonly { label: string; minPct: number }[]): string | null {
  return [...bands].sort((a, b) => b.minPct - a.minPct).find((band) => pct >= band.minPct)?.label ?? null;
}

// Ten bins of 10 percentage points; 100 % falls in the last.
export function histogram(pcts: readonly number[]): number[] {
  const bins = Array.from({ length: 10 }, () => 0);
  for (const pct of pcts) bins[Math.min(9, Math.max(0, Math.floor(pct / 10)))]++;
  return bins;
}

// Per question a taker had: the share of its marks earned (0–1) and, for a one-answer question, the option chosen.
export type ItemRow = Readonly<Record<string, { earned: number; picked: string | null }>>;

export type ItemStat = {
  n: number;
  // Takers who earned all its marks.
  correctPct: number;
  // Upper 27 % minus lower 27 % of the share correct; null with fewer than 10 takers of it.
  discrimination: number | null;
  // The wrong option picked most (its id), and by how many of the question's takers; null when none was.
  wrongPick: { optionId: string; pct: number } | null;
};

// Classical item analysis: difficulty as the share who got it right, discrimination by the 27 % upper and lower
// groups, and the most picked wrong option. `add` takes one taker after another, from the highest total to the lowest,
// so 50,000 of them are never held together: of each question it keeps who got it right, in that order, and how often
// each option was picked without earning the marks. `rightOf` names a question's right option, where it has one.
export function itemAnalysis() {
  const counts = new Map<string, { right: boolean[]; missed: Map<string, number> }>();
  return {
    add(items: ItemRow): void {
      for (const [key, { earned, picked }] of Object.entries(items)) {
        const count = counts.get(key) ?? { right: [], missed: new Map<string, number>() };
        counts.set(key, count);
        count.right.push(earned >= 1);
        if (picked && earned < 1) count.missed.set(picked, (count.missed.get(picked) ?? 0) + 1);
      }
    },
    stats(rightOf: (key: string) => string | null): Map<string, ItemStat> {
      const share = (group: readonly boolean[]) => group.filter(Boolean).length / group.length;
      return new Map(
        [...counts].map(([key, { right, missed }]) => {
          const n = right.length;
          const cut = Math.round(n * 0.27);
          const correct = rightOf(key);
          const [top] = [...missed].filter(([option]) => option !== correct).sort((a, b) => b[1] - a[1]);
          return [
            key,
            {
              n,
              correctPct: Math.round(100 * share(right)),
              discrimination:
                n >= 10 && cut > 0 ? roundHalfUp(share(right.slice(0, cut)) - share(right.slice(n - cut)), 2) : null,
              wrongPick: top ? { optionId: top[0], pct: Math.round((100 * top[1]) / n) } : null,
            },
          ];
        }),
      );
    },
  };
}

export const difficultyLabel = (correctPct: number) =>
  correctPct < 20
    ? 'very hard'
    : correctPct < 40
      ? 'hard'
      : correctPct > 90
        ? 'very easy'
        : correctPct > 80
          ? 'easy'
          : null;

export const discriminationLabel = (d: number | null) =>
  d === null ? null : d < 0.2 ? 'weak' : d >= 0.4 ? 'strong' : null;

// The marks earned and possible per group a question belongs to (a section, an outcome); a question with several
// outcomes counts towards each.
export function breakdown(
  items: readonly { groups: readonly string[]; maxMarks: number; marks: number | null }[],
): Map<string, { marks: number; maxMarks: number }> {
  const out = new Map<string, { marks: number; maxMarks: number }>();
  for (const item of items) {
    for (const group of item.groups) {
      const sum = out.get(group) ?? { marks: 0, maxMarks: 0 };
      out.set(group, {
        marks: roundHalfUp(sum.marks + Math.max(0, item.marks ?? 0), 2),
        maxMarks: roundHalfUp(sum.maxMarks + item.maxMarks, 2),
      });
    }
  }
  return out;
}
