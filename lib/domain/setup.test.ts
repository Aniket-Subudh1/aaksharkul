import { describe, expect, it } from 'vitest';
import { istDateToDate } from '@/lib/domain/time';
import {
  academicYearOf,
  addedWords,
  intakeName,
  sectionNames,
  semesterAt,
  setupDone,
  startYears,
  termCode,
  termName,
  termNow,
  termStatus,
} from './setup';

describe('intakeName', () => {
  it('gives the years a batch runs from and to', () => {
    expect(intakeName('BTCSE', 2026, 8)).toBe('BTCSE 2026–30');
    expect(intakeName('MBA', 2025, 3)).toBe('MBA 2025–27');
    expect(intakeName('PGD', 2026, 1)).toBe('PGD 2026–27');
    expect(intakeName('BTCSE', 2099, 8)).toBe('BTCSE 2099–03');
  });
});

describe('sectionNames', () => {
  it('names them in letters, and leaves the whole batch without a name', () => {
    expect(sectionNames(3)).toEqual(['A', 'B', 'C']);
    expect(sectionNames(20).at(-1)).toBe('T');
    expect(sectionNames(1)).toEqual([]);
  });
});

describe('academicYearOf', () => {
  it('turns in June', () => {
    expect(academicYearOf('2026-07-15')).toBe('2026-27');
    expect(academicYearOf('2027-01-05')).toBe('2026-27');
    expect(academicYearOf('2026-06-01')).toBe('2026-27');
    expect(academicYearOf('2026-05-31')).toBe('2025-26');
    expect(academicYearOf('2099-07-01')).toBe('2099-00');
  });
});

describe('semesterAt', () => {
  it('counts from the year a batch starts: odd from June to November, even from December to May', () => {
    expect(semesterAt(2026, '2026-07-15')).toBe(1);
    expect(semesterAt(2026, '2027-01-05')).toBe(2);
    expect(semesterAt(2026, '2026-12-20')).toBe(2);
    expect(semesterAt(2026, '2027-05-31')).toBe(2);
    expect(semesterAt(2026, '2027-06-01')).toBe(3);
    expect(semesterAt(2023, '2026-07-15')).toBe(7);
    expect(semesterAt(2023, '2027-01-05')).toBe(8);
  });

  it('is below 1 before a batch has started', () => {
    expect(semesterAt(2027, '2026-07-15')).toBe(-1);
    expect(semesterAt(2027, '2027-01-05')).toBe(0);
  });
});

describe('startYears', () => {
  it('gives the years of a programme whose students are here, the latest first', () => {
    expect(startYears('2026-12-30', 8)).toEqual([
      { startYear: 2026, year: 1 },
      { startYear: 2025, year: 2 },
      { startYear: 2024, year: 3 },
      { startYear: 2023, year: 4 },
    ]);
    expect(startYears('2026-06-01', 4)).toEqual([
      { startYear: 2026, year: 1 },
      { startYear: 2025, year: 2 },
    ]);
  });
  it('has those of the coming June from January on, in no year yet', () => {
    expect(startYears('2027-01-05', 4)).toEqual([
      { startYear: 2027, year: 0 },
      { startYear: 2026, year: 1 },
      { startYear: 2025, year: 2 },
    ]);
  });
  it('counts half a year as a year', () => {
    expect(startYears('2026-09-01', 3).map((one) => one.startYear)).toEqual([2026, 2025]);
    expect(startYears('2026-09-01', 1).map((one) => one.startYear)).toEqual([2026]);
  });
});

describe('termName', () => {
  it('says odd from June to November and even from December to May', () => {
    expect(termName('2026-07-15')).toBe('Odd semester 2026');
    expect(termName('2026-11-30')).toBe('Odd semester 2026');
    expect(termName('2026-12-30')).toBe('Even semester 2027');
    expect(termName('2027-01-04')).toBe('Even semester 2027');
  });
  it('names the one that follows', () => {
    expect(termName('2026-07-15', true)).toBe('Even semester 2027');
    expect(termName('2027-01-04', true)).toBe('Odd semester 2027');
    expect(termName('2026-12-10', true)).toBe('Odd semester 2027');
    expect(termName('2026-06-01', true)).toBe('Even semester 2027');
  });
});

describe('termCode', () => {
  it('puts the year first and leaves out what every term is', () => {
    expect(termCode('Odd semester 2026', '2026-07-15')).toBe('2026-ODD');
    expect(termCode('Even semester 2027', '2027-01-04')).toBe('2027-EVEN');
    expect(termCode('Term 2, 2026-27', '2027-01-04')).toBe('2026-2-27');
    expect(termCode('Monsoon', '2026-07-15')).toBe('MONSOON');
  });
  it('is no longer than a code may be, and the month where the name has no letters to take', () => {
    expect(termCode('Autumn and winter semester of 2026', '2026-07-15')).toHaveLength(20);
    expect(termCode('विषम सत्र', '2026-07-15')).toBe('2026-07');
    expect(termCode('Term', '2026-07-15')).toBe('2026-07');
  });
  it('is the month where any of the name is in another script, whatever is left of it in letters and digits', () => {
    expect(termCode('विषम सत्र 2026', '2026-07-15')).toBe('2026-07');
    expect(termCode('सम सत्र 2027 (Even)', '2027-01-04')).toBe('2027-01');
  });
  it('gets the next number that is free where another term has it, and is no longer for that', () => {
    const taken = new Set(['2026-ODD', '2026-ODD-2', '2026-07', '2026-AUTUMN-AND-WINT']);
    expect(termCode('Odd semester 2026', '2026-07-15', taken)).toBe('2026-ODD-3');
    expect(termCode('विषम सत्र', '2026-07-15', taken)).toBe('2026-07-2');
    expect(termCode('Autumn and winter semester of 2026', '2026-07-15', taken)).toBe('2026-AUTUMN-AND-W-2');
    expect(termCode('Even semester 2027', '2027-01-04', taken)).toBe('2027-EVEN');
  });
});

const term = (code: string, first: string, last: string) => ({
  code,
  startsOn: istDateToDate(first),
  endsOn: istDateToDate(last),
});
const odd = term('ODD', '2026-07-15', '2026-12-10');
const even = term('EVEN', '2027-01-05', '2027-05-20');

describe('termStatus', () => {
  it('counts the last day to its end in India', () => {
    expect(termStatus(odd, new Date('2026-07-14T18:29:59Z'))).toBe('upcoming');
    expect(termStatus(odd, new Date('2026-07-14T18:30:00Z'))).toBe('current');
    expect(termStatus(odd, new Date('2026-12-10T18:29:59Z'))).toBe('current');
    expect(termStatus(odd, new Date('2026-12-10T18:30:00Z'))).toBe('closed');
    expect(termStatus(even, new Date('2026-12-16T06:00:00Z'))).toBe('upcoming');
  });
});

describe('termNow', () => {
  const on = (day: string, ...terms: ReturnType<typeof term>[]) =>
    termNow(terms, new Date(`${day}T06:00:00Z`))?.code ?? null;

  it('is the term running today, and between two the one that has ended', () => {
    expect(on('2026-09-01', even, odd)).toBe('ODD');
    expect(on('2027-02-01', even, odd)).toBe('EVEN');
    expect(on('2026-12-20', even, odd)).toBe('ODD');
  });

  it('is the later to start of two that overlap, the first to come before any, and none without terms', () => {
    const first = term('FIRST-YEARS', '2026-08-20', '2026-12-30');
    expect(on('2026-09-01', odd, first)).toBe('FIRST-YEARS');
    expect(on('2026-12-20', odd, first)).toBe('FIRST-YEARS');
    expect(on('2026-01-01', even, odd)).toBe('ODD');
    expect(on('2026-01-01')).toBeNull();
  });

  it('is with `ahead` the one to come between two', () => {
    const next = (day: string) => termNow([even, odd], new Date(`${day}T06:00:00Z`), true)?.code;
    expect(next('2026-12-20')).toBe('EVEN');
    expect(next('2026-09-01')).toBe('ODD');
    expect(next('2027-12-20')).toBe('EVEN');
  });
});

describe('setupDone', () => {
  const state = {
    departments: 6,
    programs: 5,
    intakes: 17,
    terms: 2,
    courses: 92,
    students: 0,
    unplaced: 0,
    policies: 1,
    classes: 0,
  };
  it('counts a step as done once there is one of its kind', () => {
    const done = setupDone(state);
    expect([done.departments, done.programmes, done.intakes, done.terms, done.courses]).toEqual(Array(5).fill(true));
    expect([done.people, done.marking, done.classes]).toEqual([false, true, false]);
  });
  it('asks for a marking policy only where marks are kept', () => {
    expect(setupDone({ ...state, policies: 0 }).marking).toBe(false);
    expect(setupDone({ ...state, policies: null })).not.toHaveProperty('marking');
  });
  it('counts students only once one of them has a batch', () => {
    expect(setupDone({ ...state, students: 60, unplaced: 60 }).people).toBe(false);
    expect(setupDone({ ...state, students: 60, unplaced: 59 }).people).toBe(true);
  });
});

describe('addedWords', () => {
  const words = ['batch', 'batches'] as const;
  it('says what was added and what was here', () => {
    expect(addedWords(words, 1, 0)).toBe('1 batch added.');
    expect(addedWords(words, 1200, 3)).toBe('1,200 batches added, 3 here already.');
    expect(addedWords(words, 0, 1)).toBe('1 batch was here already.');
    expect(addedWords(words, 0, 2)).toBe('2 batches were here already.');
  });
});
