import { describe, expect, it } from 'vitest';
import { runDates, runStands } from './run-words';

const days = (startsOn: string | null, endsOn: string | null) => ({ startsOn, endsOn });

describe('runDates', () => {
  it('says the year once when both days are in it', () => {
    expect(runDates(days('2027-01-05', '2027-06-30'))).toBe('5 Jan – 30 Jun 2027');
    expect(runDates(days('2026-07-01', '2027-04-30'))).toBe('1 Jul 2026 – 30 Apr 2027');
  });

  it('says the one day there is, or that there is none', () => {
    expect(runDates(days('2027-01-05', null))).toBe('From 5 Jan 2027');
    expect(runDates(days(null, '2027-06-30'))).toBe('Until 30 Jun 2027');
    expect(runDates(days(null, null))).toBe('No dates');
  });
});

describe('runStands', () => {
  it('counts to the first day', () => {
    expect(runStands(days('2027-01-11', '2027-06-30'), '2026-12-29')).toEqual({ line: 'Starts in 13 days', pct: null });
    expect(runStands(days('2027-01-11', null), '2027-01-10')).toEqual({ line: 'Starts in 1 day', pct: null });
    // 151 days are 4.97 months of 30.4.
    expect(runStands(days('2027-06-01', null), '2027-01-01')).toEqual({ line: 'Starts in 5 months', pct: null });
  });

  it('says what is left and how much has gone, the first and the last day included', () => {
    // 100 days from the first to the last; 25 of them gone.
    expect(runStands(days('2027-01-01', '2027-04-11'), '2027-01-26')).toEqual({ line: '2 months left', pct: 25 });
    expect(runStands(days('2027-01-01', '2027-04-11'), '2027-01-01')).toEqual({ line: '3 months left', pct: 0 });
    expect(runStands(days('2027-01-01', '2027-04-11'), '2027-03-12')).toEqual({ line: '30 days left', pct: 70 });
    expect(runStands(days('2027-01-01', '2027-04-11'), '2027-04-11')).toEqual({ line: 'Last day today', pct: 100 });
    // A batch of one day.
    expect(runStands(days('2027-01-01', '2027-01-01'), '2027-01-01')).toEqual({ line: 'Last day today', pct: 0 });
  });

  it('has no measure without both days', () => {
    expect(runStands(days('2027-01-01', null), '2027-03-12')).toEqual({ line: 'No last day', pct: null });
    expect(runStands(days(null, '2027-04-11'), '2027-04-10')).toEqual({ line: '1 day left', pct: null });
    expect(runStands(days(null, null), '2027-04-10')).toEqual({ line: 'No last day', pct: null });
  });

  it('counts from the last day once it has passed', () => {
    expect(runStands(days('2027-01-01', '2027-04-11'), '2027-04-12')).toEqual({ line: 'Ended 1 day ago', pct: null });
    expect(runStands(days(null, '2027-01-01'), '2027-03-02')).toEqual({ line: 'Ended 2 months ago', pct: null });
  });
});
