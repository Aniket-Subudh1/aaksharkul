import { istWeekStart } from '@/lib/domain/time';

// M19 T9 and the new look (17 Dec 2026): how much someone learned on a day, streaks of days and of weeks, and the grid of
// the day-by-day calendar. Days are IST calendar days, `YYYY-MM-DD`.

const DAY_MS = 86_400_000;
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

// A day's work as one number: a point for every five minutes of video or live class, and for each lesson finished,
// quiz tried and assignment handed in.
export type DayWork = {
  videoSec: number;
  liveSec: number;
  lessonsCompleted: number;
  quizAttempts: number;
  submissions: number;
};
export const dayPoints = (w: DayWork) =>
  Math.floor((w.videoSec + w.liveSec) / 300) + w.lessonsCompleted + w.quizAttempts + w.submissions;

// The calendar's five shades: none, then up to 2, 5, 10 and more of `points`. A day with any activity at all is at
// least the first.
export type Heat = 0 | 1 | 2 | 3 | 4;
export function heatOf(points: number, active = points > 0): Heat {
  if (!active) return 0;
  return points <= 2 ? 1 : points <= 5 ? 2 : points <= 10 ? 3 : 4;
}

// Shades scaled to a whole workspace's or the platform's busiest day, for counts of people.
export function heatScaled(n: number, busiest: number): Heat {
  if (n <= 0 || busiest <= 0) return 0;
  const share = n / busiest;
  return share <= 0.25 ? 1 : share <= 0.5 ? 2 : share <= 0.75 ? 3 : 4;
}

// Days in a row up to today. A streak that reached yesterday is still alive until today is over.
export function streakOfDays(days: ReadonlySet<string>, today: string): { current: number; best: number } {
  let current = 0;
  for (let day = days.has(today) ? today : shift(today, -1); days.has(day); day = shift(day, -1)) current += 1;
  let best = 0;
  let run = 0;
  let last: string | null = null;
  for (const day of [...days].sort()) {
    run = last !== null && shift(last, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    last = day;
  }
  return { current, best: Math.max(best, current) };
}

// The Monday of a day's week.
export const weekOf = istWeekStart;

// Weeks in a row, by their Mondays, up to this one; this week counts once it has something.
export function streakOfWeeks(weeks: ReadonlySet<string>, today: string): { current: number; best: number } {
  const days = weeks;
  const thisWeek = weekOf(today);
  let current = 0;
  for (let week = days.has(thisWeek) ? thisWeek : shift(thisWeek, -7); days.has(week); week = shift(week, -7)) {
    current += 1;
  }
  let best = 0;
  let run = 0;
  let last: string | null = null;
  for (const week of [...days].sort()) {
    run = last !== null && shift(last, 7) === week ? run + 1 : 1;
    best = Math.max(best, run);
    last = week;
  }
  return { current, best: Math.max(best, current) };
}

// This week, Monday first: which days have something, and which is today.
export function weekDots(days: ReadonlySet<string>, today: string): { day: string; done: boolean; today: boolean }[] {
  const monday = weekOf(today);
  return Array.from({ length: 7 }, (_, i) => {
    const day = shift(monday, i);
    return { day, done: days.has(day), today: day === today };
  });
}

// The calendar: `weeks` columns ending with this week, each Monday to Sunday; days after today are null. A month is
// labelled over the first week that starts in it, the first column only if it starts in its month's first week.
export function calendarGrid(
  today: string,
  weeks: number,
): { columns: (string | null)[][]; months: { column: number; month: string }[] } {
  const first = shift(weekOf(today), -7 * (weeks - 1));
  const columns = Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = shift(first, w * 7 + d);
      return day > today ? null : day;
    }),
  );
  const months: { column: number; month: string }[] = [];
  let seen = '';
  columns.forEach((column, i) => {
    const month = (column.find((d) => d !== null) ?? '').slice(0, 7);
    if (month && month !== seen && (i > 0 || (column[0] ?? '').slice(8) <= '07')) months.push({ column: i, month });
    seen = month || seen;
  });
  return { columns, months };
}

// Days from `from` to `to`, both included.
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let day = from; day <= to; day = shift(day, 1)) out.push(day);
  return out;
}

export const daysAgo = (today: string, n: number) => shift(today, -n);

// Round ticks for a chart's axis from 0 past `max`: four steps of 1, 2 or 5 times a power of ten.
export function niceTicks(max: number, steps = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
