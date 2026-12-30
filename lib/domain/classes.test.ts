import { describe, expect, it } from 'vitest';
import { classesToMake, classTitle, retitled, toJoin, toLeave, type OpenClass, type Seat } from './classes';

const DS = { courseId: 'ds', elective: false };
const AI = { courseId: 'ai', elective: true };

describe('classTitle', () => {
  it('tells apart two batches that take one course in one term', () => {
    const [course, term] = [{ code: 'CSE2101', title: 'Data Structures' }, { code: '2026-ODD' }];
    expect(classTitle(course, term, { name: 'BTCSE 2026–30' }, 'A')).toBe(
      'CSE2101 · Data Structures · 2026-ODD · BTCSE 2026–30 A',
    );
    expect(classTitle(course, term, { name: 'BTECE 2026–30' }, null)).toBe(
      'CSE2101 · Data Structures · 2026-ODD · BTECE 2026–30',
    );
  });
});

describe('retitled', () => {
  it('changes the batch a title ends with, and nothing that reads like it before', () => {
    const [course, term] = [{ code: 'ME2025', title: 'Statics since 2025' }, { code: '2025-ODD' }];
    const [before, now] = ['2025', 'BTME 2025–29'];
    for (const section of ['A', null]) {
      const title = classTitle(course, term, { name: before }, section);
      expect(retitled(title, before, now, section)).toBe(classTitle(course, term, { name: now }, section));
    }
  });

  it('leaves a title that names no batch, or another one', () => {
    const old = 'CSE2101 · Data Structures · 2025-ODD · A';
    expect(retitled(old, '2025', 'BTCSE 2025–29', 'A')).toBe(old);
    const theirs = 'CSE2101 · Data Structures · 2026-ODD · BTECE 2026–30 A';
    expect(retitled(theirs, 'BTCSE 2026–30', 'BTCSE 2026–29', 'A')).toBe(theirs);
  });
});

describe('classesToMake', () => {
  it('gives each section a class of each course', () => {
    expect(classesToMake(['A', 'B'], [DS, { courseId: 'os', elective: false }], [])).toEqual([
      { courseId: 'ds', section: 'A', elective: false },
      { courseId: 'ds', section: 'B', elective: false },
      { courseId: 'os', section: 'A', elective: false },
      { courseId: 'os', section: 'B', elective: false },
    ]);
  });

  it('gives a batch without sections one, and one to a course that students choose', () => {
    expect(classesToMake([], [DS], [])).toEqual([{ courseId: 'ds', section: null, elective: false }]);
    expect(classesToMake(['A', 'B'], [AI], [])).toEqual([{ courseId: 'ai', section: null, elective: true }]);
  });

  it('leaves out what is there already, whoever made it', () => {
    expect(classesToMake(['A', 'B', 'C'], [DS], [{ courseId: 'ds', section: 'B' }]).map((one) => one.section)).toEqual([
      'A',
      'C',
    ]);
    // One class for the whole batch has every section in it.
    expect(classesToMake(['A', 'B'], [DS], [{ courseId: 'ds', section: null }])).toEqual([]);
    // Someone made the elective's class for one section.
    expect(classesToMake(['A', 'B'], [AI], [{ courseId: 'ai', section: 'A' }])).toEqual([]);
    expect(classesToMake([], [DS], [{ courseId: 'ds', section: null }])).toEqual([]);
    // Nothing is taken for another course's.
    expect(classesToMake(['A'], [DS], [{ courseId: 'os', section: 'A' }])).toHaveLength(1);
  });

  it('makes none where the semester has no courses', () => {
    expect(classesToMake(['A'], [], [])).toEqual([]);
  });
});

const open = (id: string, over: Partial<OpenClass> = {}): OpenClass => ({
  id,
  courseId: 'ds',
  termId: 't1',
  intakeId: 'b26',
  section: 'A',
  elective: false,
  ...over,
});
const seat = (classId: string, over: Partial<Seat> = {}): Seat => ({
  classId,
  active: true,
  bySection: true,
  ...over,
});
const ids = (classes: OpenClass[]) => classes.map((one) => one.id);
const inA = { intakeId: 'b26', section: 'A' };

describe('toJoin', () => {
  const classes = [
    open('dsA'),
    open('dsB', { section: 'B' }),
    open('osAll', { courseId: 'os', section: null }),
    open('ai', { courseId: 'ai', section: null, elective: true }),
    open('ds25', { intakeId: 'b25' }),
  ];

  it('is every class of the section and of the whole batch, but not one students choose', () => {
    expect(ids(toJoin(inA, classes, []))).toEqual(['dsA', 'osAll']);
    // With no section, only what the whole batch takes together; with no batch, nothing.
    expect(ids(toJoin({ intakeId: 'b26', section: null }, classes, []))).toEqual(['osAll']);
    expect(ids(toJoin({ intakeId: null, section: null }, [...classes, open('run', { intakeId: null })], []))).toEqual(
      [],
    );
  });

  it('is not one they are in, nor one a teacher dropped them from', () => {
    expect(ids(toJoin(inA, classes, [seat('dsA'), seat('osAll', { active: false })]))).toEqual([]);
  });

  it('is not a second class of a course they take that term', () => {
    // They repeat it with the batch below, where a teacher added them.
    expect(ids(toJoin(inA, classes, [seat('ds25', { bySection: false })]))).toEqual(['osAll']);
    // In another term it is another class.
    const next = open('dsNext', { termId: 't2' });
    expect(ids(toJoin(inA, [...classes, next], [seat('dsA')]))).toEqual(['dsNext', 'osAll']);
    // A course with a class for the section and one for the whole batch: the section's.
    expect(ids(toJoin(inA, [open('dsAll', { section: null }), open('dsA')], []))).toEqual(['dsA']);
  });
});

describe('toLeave', () => {
  const classes = [
    open('dsA'),
    open('dsB', { section: 'B' }),
    open('osAll', { courseId: 'os', section: null }),
    open('ai', { courseId: 'ai', section: null, elective: true }),
  ];
  const seats = [seat('dsA'), seat('osAll'), seat('ai', { bySection: false })];

  it('is what their section no longer has, once they change it', () => {
    expect(ids(toLeave(inA, classes, seats))).toEqual([]);
    expect(ids(toLeave({ intakeId: 'b26', section: 'B' }, classes, seats))).toEqual(['dsA']);
  });

  it('is everything their batch put them in, once they are in another or in none', () => {
    expect(ids(toLeave({ intakeId: 'b25', section: 'A' }, classes, seats))).toEqual(['dsA', 'osAll']);
    expect(ids(toLeave({ intakeId: null, section: null }, classes, seats))).toEqual(['dsA', 'osAll']);
  });

  it('is never a class someone put them in, nor one they are out of already', () => {
    const elsewhere = { intakeId: 'b26', section: 'B' };
    expect(ids(toLeave(elsewhere, classes, [seat('dsA', { bySection: false })]))).toEqual([]);
    expect(ids(toLeave(elsewhere, classes, [seat('dsA', { active: false })]))).toEqual([]);
  });
});
