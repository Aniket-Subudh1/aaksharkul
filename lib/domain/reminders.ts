import { istDateToDate, istDayKey } from '@/lib/domain/time';

// M23 (INS-06): what a run's students are reminded of, and when.

const MINUTE_MS = 60_000;

// A check at `now` announces the classes that start after it and within 15 minutes, and the tests that opened in the
// hour up to it: a worker that stood still catches up on those, and says nothing of older ones.
export const reminderWindows = (now: Date) => ({
  classes: { after: now, upTo: new Date(now.getTime() + 15 * MINUTE_MS) },
  tests: { after: new Date(now.getTime() - 60 * MINUTE_MS), upTo: now },
});

export type DayClass = { id: string; title: string; startsAt: Date };
// `announced`: its opening was told the evening before (M20b, TST-08).
export type DayTest = { id: string; title: string; opensAt: Date; closesAt: Date; announced: boolean };

// `from` and `to` are the times that fall on the day: a class has its start, a test its opening, its closing or both.
export type DayItem = { kind: 'class' | 'test'; id: string; title: string; from: Date | null; to: Date | null };

// The morning e-mail of one IST day (YYYY-MM-DD), by the first time of each.
export function dayItems(day: string, classes: readonly DayClass[], tests: readonly DayTest[]): DayItem[] {
  const on = (date: Date) => istDayKey(date) === day;
  const items: DayItem[] = [
    ...classes
      .filter((one) => on(one.startsAt))
      .map((one) => ({ kind: 'class' as const, id: one.id, title: one.title, from: one.startsAt, to: null })),
    ...tests.flatMap((test): DayItem[] => {
      const from = on(test.opensAt) ? test.opensAt : null;
      const to = on(test.closesAt) ? test.closesAt : null;
      if ((!from && !to) || (from && test.announced)) return [];
      return [{ kind: 'test', id: test.id, title: test.title, from, to }];
    }),
  ];
  const first = (item: DayItem) => (item.from ?? item.to ?? istDateToDate(day)).getTime();
  return items.sort((a, b) => first(a) - first(b));
}
