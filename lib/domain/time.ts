const IST_OFFSET_MS = 330 * 60_000;

// `<input type="datetime-local">` carries no zone; the server reads it as IST.
export function parseIstLocal(local: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!match) throw new RangeError(`Not an IST date-time: ${local}`);
  const [y, mo, d, h, mi] = match.slice(1).map(Number);
  const wall = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (wall.getUTCMonth() !== mo - 1 || wall.getUTCDate() !== d || h > 23 || mi > 59) {
    throw new RangeError(`Not a real IST date-time: ${local}`);
  }
  return new Date(wall.getTime() - IST_OFFSET_MS);
}

export function istDateToDate(day: string): Date {
  return parseIstLocal(`${day}T00:00`);
}

export function istDayKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// The IST wall-clock time (`HH:mm`) of `date`, for an <input type="time"> (M03).
export function istTimeOfDay(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

// What a `datetime-local` box shows for a time: its IST wall clock.
export const istLocal = (date: Date) => `${istDayKey(date)}T${istTimeOfDay(date)}`;

const DAY_MS = 86_400_000;

// M20b (TST-08): from six in the evening, India's time, the day that follows there, from its midnight to the next:
// the tests that open in it are told of today. Before six, nothing yet.
export function tomorrowFromEvening(now: Date): { from: Date; to: Date } | null {
  if (new Date(now.getTime() + IST_OFFSET_MS).getUTCHours() < 18) return null;
  const from = new Date(istDateToDate(istDayKey(now)).getTime() + DAY_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

// The dates of `count` classes from `startDay` (YYYY-MM-DD, IST) on the given weekdays (0 = Sunday … 6 =
// Saturday): "start from the course's session plan" on the Course plan page. A start on a non-class day moves to
// the next class day.
export function classDates(startDay: string, weekdays: readonly number[], count: number): string[] {
  const days = new Set(weekdays);
  if (days.size === 0 || [...days].some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new RangeError('Pick at least one weekday.');
  }
  const start = istDateToDate(startDay);
  const out: string[] = [];
  for (let t = start.getTime() + 330 * 60_000; out.length < count; t += DAY_MS) {
    const day = new Date(t);
    if (days.has(day.getUTCDay())) out.push(day.toISOString().slice(0, 10));
  }
  return out;
}

// The Monday (YYYY-MM-DD) of the IST week holding `day`: the course plan groups its sessions by week (M03b).
export function istWeekStart(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const back = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - back * DAY_MS).toISOString().slice(0, 10);
}

// M20b (J7): the month that holds an Indian day (YYYY-MM-DD): its first day, the first of the next, how many days it
// has, and how many places its first day stands after a Monday (0 for a Monday, 6 for a Sunday), for a calendar.
export function istMonth(day: string): { first: string; next: string; days: number; offset: number } {
  const [y, m] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const next = new Date(Date.UTC(y, m, 1));
  return {
    first: first.toISOString().slice(0, 10),
    next: next.toISOString().slice(0, 10),
    days: Math.round((next.getTime() - first.getTime()) / DAY_MS),
    offset: (first.getUTCDay() + 6) % 7,
  };
}
