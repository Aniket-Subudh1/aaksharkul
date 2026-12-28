import { runPhase } from '@/lib/domain/runs';
import { istDateToDate } from '@/lib/domain/time';

// How a batch's days are said (M23 §7.1). Days are IST days, YYYY-MM-DD.

const DAY_MS = 86_400_000;
const DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
});

type Days = { startsOn: string | null; endsOn: string | null };

const between = (from: string, to: string) =>
  Math.round((istDateToDate(to).getTime() - istDateToDate(from).getTime()) / DAY_MS);
// Past two months nobody counts days.
const long = (days: number) =>
  days === 1 ? '1 day' : days < 60 ? `${days} days` : `${Math.round(days / 30.4)} months`;

export function runDates({ startsOn, endsOn }: Days): string {
  if (startsOn && endsOn) {
    return DAY.formatRange(istDateToDate(startsOn), istDateToDate(endsOn)).replace(/\s*–\s*/, ' – ');
  }
  if (startsOn) return `From ${DAY.format(istDateToDate(startsOn))}`;
  return endsOn ? `Until ${DAY.format(istDateToDate(endsOn))}` : 'No dates';
}

// Where a batch stands in its days, and how much of them has gone while it runs and has both.
export function runStands({ startsOn, endsOn }: Days, today: string): { line: string; pct: number | null } {
  const phase = runPhase(startsOn, endsOn, today);
  if (phase === 'soon' && startsOn) return { line: `Starts in ${long(between(today, startsOn))}`, pct: null };
  if (!endsOn) return { line: 'No last day', pct: null };
  if (phase === 'ended') return { line: `Ended ${long(between(endsOn, today))} ago`, pct: null };
  const left = between(today, endsOn);
  return {
    line: left === 0 ? 'Last day today' : `${long(left)} left`,
    pct: startsOn ? Math.round((100 * between(startsOn, today)) / Math.max(1, between(startsOn, endsOn))) : null,
  };
}
