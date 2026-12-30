import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDollars,
  formatDate,
  formatDateTime,
  formatDay,
  formatDayAgo,
  formatDuration,
  formatLongDate,
  formatPct,
  formatRating,
  formatRupees,
  formatShortDate,
  formatTime,
  formatWindow,
  initials,
  someOf,
  statusTone,
} from './format';

describe('formatting', () => {
  it('prints IST date-times in the app’s format', () => {
    expect(formatDateTime(new Date('2026-10-12T05:00:00Z'))).toBe('12 Oct 2026, 10:30 AM');
    expect(formatDateTime(new Date('2026-10-12T18:45:00Z'))).toBe('13 Oct 2026, 12:15 AM');
  });

  it('prints IST times of day', () => {
    expect(formatTime(new Date('2026-10-12T05:00:00Z'))).toBe('10:30 AM');
    expect(formatTime(new Date('2026-10-12T18:45:00Z'))).toBe('12:15 AM');
  });

  it('prints IST dates', () => {
    expect(formatDate(new Date('2026-10-12T18:30:00Z'))).toBe('13 Oct 2026');
    expect(formatLongDate(new Date('2026-10-12T18:30:00Z'))).toBe('Tuesday, 13 October');
    expect(formatDay(new Date('2026-10-13T18:30:00Z'))).toBe('Wed, 14 Oct');
    expect(formatShortDate(new Date('2026-10-13T18:30:00Z'))).toBe('14 Oct');
  });

  it.each([
    [null, 'Never'],
    ['2026-12-18', 'Today'],
    ['2026-12-17', 'Yesterday'],
    ['2026-12-12', '6 days ago'],
    ['2026-12-11', '11 Dec 2026'],
  ])('says how long ago %s was on 18 December', (day, text) => {
    expect(formatDayAgo(day, '2026-12-18')).toBe(text);
  });

  it('maps statuses to a badge tone, with a neutral fallback', () => {
    expect(statusTone('active')).toBe('success');
    expect(statusTone('disabled')).toBe('danger');
    expect(statusTone('something-new')).toBe('secondary');
  });

  it('takes avatar initials from the first two words', () => {
    expect(initials('Asha Mohanty')).toBe('AM');
    expect(initials('  ravi  kumar patnaik ')).toBe('RK');
    expect(initials('Sita')).toBe('S');
  });

  it.each([
    [74, '74%'],
    [66.666, '66.67%'],
    [12.5, '12.5%'],
    [0, '0%'],
  ])('prints %d as %s', (value, text) => {
    expect(formatPct(value)).toBe(text);
  });

  it.each([
    [512, '512 bytes'],
    [2_000_000_000, '2 GB'],
    [640_000_000, '640 MB'],
    [1_540_000, '1.5 MB'],
  ])('prints %d bytes as %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });

  it.each([
    [45, '45 s'],
    [750, '13 min'],
    [3600, '1 h'],
    [3900, '1 h 5 min'],
  ])('prints %d seconds as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });
});

describe('someOf (M24)', () => {
  it.each([
    [['BTCSE 2026–30'], 'BTCSE 2026–30'],
    [['A', 'B'], 'A and B'],
    [['A', 'B', 'C'], 'A, B and C'],
    [['A', 'B', 'C', 'D'], 'A, B, C and 1 more'],
    [Array.from({ length: 1_204 }, (_, i) => `N${i}`), 'N0, N1, N2 and 1,201 more'],
  ])('names the first of many within a sentence: %#', (names, words) => {
    expect(someOf(names)).toBe(words);
  });
});

describe('formatWindow (M20b)', () => {
  it('names the day once for a test within a day, and both days otherwise', () => {
    const opens = new Date('2027-01-10T04:30:00Z');
    expect(formatWindow(opens, new Date('2027-01-10T07:30:00Z'))).toBe('Sunday 10 Jan, 10:00 AM to 1:00 PM');
    expect(formatWindow(opens, new Date('2027-01-11T07:30:00Z'))).toBe(
      'Sunday 10 Jan, 10:00 AM to Monday 11 Jan, 1:00 PM',
    );
    // A day is India's: 11:30 PM to 12:30 AM IST crosses midnight there, not in UTC.
    expect(formatWindow(new Date('2027-01-10T18:00:00Z'), new Date('2027-01-10T19:00:00Z'))).toBe(
      'Sunday 10 Jan, 11:30 PM to Monday 11 Jan, 12:30 AM',
    );
  });
});

describe('formatRupees (M21)', () => {
  it.each([
    [49_900, '₹499', '₹499.00'],
    [39_920, '₹399.20', '₹399.20'],
    [100, '₹1', '₹1.00'],
    [5, '₹0.05', '₹0.05'],
    [0, '₹0', '₹0.00'],
    [149_900, '₹1,499', '₹1,499.00'],
    [14_999_900, '₹1,49,999', '₹1,49,999.00'],
    [1_03_27_896, '₹1,03,278.96', '₹1,03,278.96'],
    [-9_980, '−₹99.80', '−₹99.80'],
    [-49_900, '−₹499', '−₹499.00'],
  ])('%i paise → %s, and in an account %s', (paise, short, exact) => {
    expect(formatRupees(paise)).toBe(short);
    expect(formatRupees(paise, true)).toBe(exact);
  });
});

it.each([
  [90, '$0.90'],
  [1_554, '$15.54'],
  [185_000, '$1,850.00'],
])('prints %i US cents as %s', (cents, text) => {
  expect(formatDollars(cents)).toBe(text);
});

describe('formatRating (M21 §10.9)', () => {
  it('keeps one decimal, half up', () => {
    expect(formatRating(4.6)).toBe('4.6');
    expect(formatRating(4)).toBe('4.0');
    expect(formatRating(14 / 3)).toBe('4.7');
    expect(formatRating(4.25)).toBe('4.3');
  });
});
