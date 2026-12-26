import { describe, expect, it } from 'vitest';
import {
  classDates,
  istDateToDate,
  istDayKey,
  istLocal,
  istMonth,
  istTimeOfDay,
  istWeekStart,
  parseIstLocal,
  tomorrowFromEvening,
} from './time';

describe('parseIstLocal', () => {
  it.each([
    ['2026-10-12T10:30', '2026-10-12T05:00:00.000Z'],
    ['2026-10-13T00:15', '2026-10-12T18:45:00.000Z'],
  ])('parseIstLocal(%s) = %s', (input, expected) => {
    expect(parseIstLocal(input).toISOString()).toBe(expected);
  });

  it.each(['2026-02-30T10:00', '2026-10-12T24:00', '2026-10-12', 'not a date'])('rejects %s', (input) => {
    expect(() => parseIstLocal(input)).toThrow(RangeError);
  });
});

describe('istDateToDate', () => {
  it('is midnight IST', () => {
    expect(istDateToDate('2026-10-13').toISOString()).toBe('2026-10-12T18:30:00.000Z');
  });
});

describe('istDayKey', () => {
  it.each([
    ['2026-10-12T18:29:59Z', '2026-10-12'],
    ['2026-10-12T18:30:00Z', '2026-10-13'],
    ['2026-03-31T18:30:00Z', '2026-04-01'],
  ])('istDayKey(%s) = %s', (input, expected) => {
    expect(istDayKey(new Date(input))).toBe(expected);
  });
});

describe('classDates', () => {
  it('lists class days from the first date on the chosen weekdays', () => {
    expect(classDates('2026-07-06', [1, 3, 5], 5)).toEqual([
      '2026-07-06',
      '2026-07-08',
      '2026-07-10',
      '2026-07-13',
      '2026-07-15',
    ]);
  });

  it('moves a start on a non-class day to the next class day', () => {
    expect(classDates('2026-07-07', [1, 3, 5], 2)).toEqual(['2026-07-08', '2026-07-10']);
  });

  it('refuses an empty or impossible weekday list', () => {
    expect(() => classDates('2026-07-06', [], 3)).toThrow(RangeError);
    expect(() => classDates('2026-07-06', [7], 3)).toThrow(RangeError);
  });
});

describe('istTimeOfDay', () => {
  it('gives the IST time for a time input', () => {
    expect(istTimeOfDay(new Date('2026-10-12T05:00:00.000Z'))).toBe('10:30');
    expect(istTimeOfDay(new Date('2026-10-12T18:45:00.000Z'))).toBe('00:15');
  });
});

describe('istLocal', () => {
  it('gives a date and time box its IST wall clock, over midnight and over the year', () => {
    expect(istLocal(new Date('2026-10-12T05:00:00.000Z'))).toBe('2026-10-12T10:30');
    expect(istLocal(new Date('2026-12-31T18:45:00.000Z'))).toBe('2027-01-01T00:15');
  });
});

describe('istWeekStart', () => {
  it.each([
    ['2026-10-19', '2026-10-19'],
    ['2026-10-21', '2026-10-19'],
    ['2026-10-25', '2026-10-19'],
    ['2026-11-01', '2026-10-26'],
    ['2027-01-01', '2026-12-28'],
  ])('the week of %s starts on %s', (day, monday) => {
    expect(istWeekStart(day)).toBe(monday);
  });
});

// M20b (TST-08): the notice of the day before goes from six in the evening, for the tests of the next day in India.
describe('tomorrowFromEvening', () => {
  const tenth = { from: parseIstLocal('2027-01-10T00:00'), to: parseIstLocal('2027-01-11T00:00') };
  it.each([
    ['2027-01-09T17:59', null],
    ['2027-01-09T18:00', tenth],
    ['2027-01-09T23:59', tenth],
    ['2027-01-10T00:00', null],
    ['2027-01-10T09:30', null],
    ['2027-01-10T18:30', { from: parseIstLocal('2027-01-11T00:00'), to: parseIstLocal('2027-01-12T00:00') }],
  ])('at %s IST → %j', (now, expected) => {
    expect(tomorrowFromEvening(parseIstLocal(now))).toEqual(expected);
  });
});

// M20b (J7): the student's month of tests. 1 Jan 2027 is a Friday (1 Jan 2026 was a Thursday, and 2026 has 365 days);
// 1 Dec 2026 is a Tuesday (334 days after a Thursday); 1 Feb 2028 is a Tuesday (1 Jan 2028 is a Saturday, 31 days
// before), in a leap year.
describe('istMonth', () => {
  it.each([
    ['2027-01-09', { first: '2027-01-01', next: '2027-02-01', days: 31, offset: 4 }],
    ['2026-12-31', { first: '2026-12-01', next: '2027-01-01', days: 31, offset: 1 }],
    ['2028-02-29', { first: '2028-02-01', next: '2028-03-01', days: 29, offset: 1 }],
    ['2027-02-01', { first: '2027-02-01', next: '2027-03-01', days: 28, offset: 0 }],
  ])('%s → %j', (day, expected) => {
    expect(istMonth(day)).toEqual(expected);
  });
});
