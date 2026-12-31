import { describe, expect, it } from 'vitest';
import { surveyEnd, surveyMeans, surveyWarning } from './surveys';

describe('surveyEnd', () => {
  // 31 Dec 2026, 23:30 in India.
  const now = new Date('2026-12-31T18:00:00Z');
  it('is the end of the chosen day in India, from tomorrow to sixty days ahead', () => {
    expect(surveyEnd('2027-01-01', now)).toEqual(new Date('2027-01-01T18:30:00Z'));
    expect(surveyEnd('2027-03-01', now)).toEqual(new Date('2027-03-01T18:30:00Z'));
    expect(surveyEnd('2027-03-02', now)).toBeNull();
    expect(surveyEnd('2026-12-31', now)).toBeNull();
    expect(surveyEnd('2026-12-01', now)).toBeNull();
  });
  it('counts the days by the calendar in India', () => {
    // 1 Jan 2027, 00:30 there; still 31 December by the clock of the server.
    expect(surveyEnd('2027-01-01', new Date('2026-12-31T19:00:00Z'))).toBeNull();
    expect(surveyEnd('2027-03-02', new Date('2026-12-31T19:00:00Z'))).toEqual(new Date('2027-03-02T18:30:00Z'));
  });
});

// Five students, three outcomes: CO1 3, 2, 2, 3, 1; CO2 2, 2, 1, 1, 0; CO3 3, 3, 2, 2, 3.
const said = [
  [3, 2, 3],
  [2, 2, 3],
  [2, 1, 2],
  [3, 1, 2],
  [1, 0, 3],
].map((row) => row.map((rating, i) => ({ coId: `co${i + 1}`, rating })));

describe('surveyMeans', () => {
  it('is the mean for each outcome (A1)', () => {
    // 11, 6 and 13 of 5 answers.
    expect([...surveyMeans(said)]).toEqual([
      ['co1', 2.2],
      ['co2', 1.2],
      ['co3', 2.6],
    ]);
  });
  it('says nothing of fewer than five answers', () => {
    expect(surveyMeans(said.slice(1)).size).toBe(0);
    expect(surveyMeans([]).size).toBe(0);
  });
});

describe('surveyWarning', () => {
  it('says why a survey does not count', () => {
    expect(surveyWarning(0)).toBe('Nobody answered the survey, so each value is by the marks alone.');
    expect(surveyWarning(1)).toMatch(/^The survey has 1 answer\. It counts from 5, /);
    expect(surveyWarning(4)).toMatch(/^The survey has 4 answers\. /);
    expect(surveyWarning(5)).toBeNull();
  });
});
