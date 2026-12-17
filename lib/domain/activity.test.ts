import { describe, expect, it } from 'vitest';
import {
  calendarGrid,
  dayPoints,
  heatOf,
  heatScaled,
  niceTicks,
  streakOfDays,
  streakOfWeeks,
  weekDots,
} from './activity';

const set = (...days: string[]) => new Set(days);

describe('a day’s work', () => {
  it('counts five minutes of video or class, and each lesson, quiz and hand-in, as a point', () => {
    expect(dayPoints({ videoSec: 899, liveSec: 3600, lessonsCompleted: 1, quizAttempts: 2, submissions: 1 })).toBe(
      Math.floor(4499 / 300) + 4,
    );
  });

  it.each([
    [0, 0],
    [1, 1],
    [2, 1],
    [3, 2],
    [5, 2],
    [6, 3],
    [10, 3],
    [11, 4],
  ])('%i points are shade %i', (points, heat) => {
    expect(heatOf(points)).toBe(heat);
  });

  it('shades a day with activity but no whole point lightly, and counts of people against the busiest day', () => {
    expect(heatOf(0, true)).toBe(1);
    expect([0, 10, 26, 51, 76, 100].map((n) => heatScaled(n, 100))).toEqual([0, 1, 2, 3, 4, 4]);
    expect(heatScaled(5, 0)).toBe(0);
  });
});

describe('streaks', () => {
  it('runs to today, or to yesterday while today has nothing yet, and keeps the best', () => {
    const days = set('2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-10', '2026-12-15', '2026-12-16');
    expect(streakOfDays(days, '2026-12-16')).toEqual({ current: 2, best: 4 });
    expect(streakOfDays(days, '2026-12-17')).toEqual({ current: 2, best: 4 });
    expect(streakOfDays(days, '2026-12-18')).toEqual({ current: 0, best: 4 });
    expect(streakOfDays(set(), '2026-12-18')).toEqual({ current: 0, best: 0 });
  });

  it('crosses months and years', () => {
    expect(streakOfDays(set('2026-12-30', '2026-12-31', '2027-01-01'), '2027-01-01')).toEqual({ current: 3, best: 3 });
  });

  it('counts weeks by their Mondays', () => {
    const weeks = set('2026-11-23', '2026-11-30', '2026-12-07');
    expect(streakOfWeeks(weeks, '2026-12-17')).toEqual({ current: 3, best: 3 });
    expect(streakOfWeeks(new Set([...weeks, '2026-12-14']), '2026-12-17')).toEqual({ current: 4, best: 4 });
    expect(streakOfWeeks(weeks, '2026-12-24')).toEqual({ current: 0, best: 3 });
  });
});

describe('the calendar', () => {
  it('shows this week Monday first, with today marked', () => {
    const dots = weekDots(set('2026-12-14', '2026-12-16'), '2026-12-17');
    expect(dots.map((d) => d.day)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
    expect(dots.map((d) => d.done)).toEqual([true, false, true, false, false, false, false]);
    expect(dots.findIndex((d) => d.today)).toBe(3);
  });

  // A month is labelled over the first week that starts in it; the first column only when it starts in the month's first
  // week, so no label sits over days of the month before.
  it('ends with this week, leaves the days to come empty, and labels each month once', () => {
    const { columns, months } = calendarGrid('2026-12-17', 6);
    expect(columns).toHaveLength(6);
    expect(columns[0]?.[0]).toBe('2026-11-09');
    expect(columns[5]).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', null, null, null]);
    expect(months).toEqual([{ column: 4, month: '2026-12' }]);
    expect(calendarGrid('2026-12-17', 8).months).toEqual([
      { column: 1, month: '2026-11' },
      { column: 6, month: '2026-12' },
    ]);
  });
});

describe('an axis', () => {
  it.each([
    [6868, [0, 2000, 4000, 6000, 8000]],
    [50, [0, 20, 40, 60]],
    [7, [0, 2, 4, 6, 8]],
    [1, [0, 0.5, 1]],
    [0, [0, 1]],
  ])('runs from 0 past %i in round steps', (max, ticks) => {
    expect(niceTicks(max)).toEqual(ticks);
  });
});
