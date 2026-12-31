import { describe, expect, it } from 'vitest';
import { computeInternalMarks, type PartValues } from './evaluation';
import { gradeSheet, paperMaxima, type Below } from './grades';
import {
  examCredits,
  lastYearOf,
  markingOf,
  paperOf,
  partChoices,
  partsOf,
  policyFor,
  reviewParts,
  sameClasses,
  testParts,
  type Class,
  type Covers,
} from './marking';
import type { Component } from '@/lib/schemas/exams';
import { FIRST_RULES, MarkingRules, type MarkingKind, type PartSource } from '@/lib/schemas/marking';

const covers = (name: string, fromYear: number | null, programIds: string[] = [], courseIds: string[] = []) => ({
  name,
  fromYear,
  programIds,
  courseIds,
});
const one = (startYear: number, programId = 'cse', courseId = 'c1'): Class => ({ startYear, programId, courseId });

describe('policyFor', () => {
  const policies = [
    covers('first rules', null),
    covers('rules of 2025', 2025),
    covers('rules of 2022', 2022),
    covers('MBA', null, ['mba']),
    covers('MBA of 2026', 2026, ['mba', 'mca']),
    covers('internship', null, [], ['intern']),
    covers('MBA internship', null, ['mba'], ['intern']),
  ];
  it.each([
    ['the one from the batch’s own year', one(2025), 'rules of 2025'],
    ['one from before it, until the next', one(2024), 'rules of 2022'],
    ['the one for every batch, before any other begins', one(2019), 'first rules'],
    ['one that names the programme, before a later one for all', one(2025, 'mba'), 'MBA'],
    ['the later of two that name it', one(2026, 'mba'), 'MBA of 2026'],
    ['one that names the course, before one that names the programme', one(2026, 'mca', 'intern'), 'internship'],
    ['one that names both, before all', one(2026, 'mba', 'intern'), 'MBA internship'],
  ])('takes %s', (_, batch, name) => {
    expect(policyFor(policies, batch)?.name).toBe(name);
    expect(policyFor(policies.toReversed(), batch)?.name).toBe(name);
  });
  it('has none for a batch from before the first of them, or of a programme none names', () => {
    expect(policyFor([covers('rules of 2025', 2025)], one(2024))).toBeNull();
    expect(policyFor([covers('MBA', null, ['mba'])], one(2025))).toBeNull();
    expect(policyFor([covers('internship', null, [], ['intern'])], one(2025))).toBeNull();
    expect(policyFor([], one(2025))).toBeNull();
  });
});

describe('sameClasses', () => {
  const all: Covers = covers('all', 2025);
  it.each([
    [all, covers('b', 2025), true],
    [all, covers('b', null), false],
    [all, covers('b', 2025, ['mba']), false],
    [covers('a', 2025, ['mba']), covers('b', 2025, ['mca', 'mba']), true],
    [covers('a', 2025, ['mba']), covers('b', 2025, ['mca']), false],
    [covers('a', 2025, ['mba']), covers('b', 2025, ['mba'], ['intern']), false],
    [covers('a', null, [], ['intern']), covers('b', null, [], ['intern', 'seminar']), true],
  ])('%o and %o: %s', (a, b, same) => {
    expect(sameClasses(a, b)).toBe(same);
    expect(sameClasses(b, a)).toBe(same);
  });
});

describe('lastYearOf', () => {
  const policies = [
    covers('first rules', null),
    covers('rules of 2022', 2022),
    covers('rules of 2025', 2025),
    covers('MBA', 2024, ['mba']),
    covers('management', 2026, ['mba', 'mca']),
    covers('MCA', 2028, ['mca']),
    covers('internship', 2025, ['mba'], ['intern']),
    covers('internships', 2027, ['mba'], ['intern', 'seminar']),
  ];
  it.each([
    ['until the next for every batch begins', 'first rules', 2021],
    ['the one after it, not the last of them', 'rules of 2022', 2024],
    ['for good where only policies that name someone begin later', 'rules of 2025', null],
    ['until one that names its programme among others begins', 'MBA', 2025],
    ['for good where another takes over a part of what it names', 'management', null],
    ['until one that names its course among others begins', 'internship', 2026],
    ['for good as the last of them', 'internships', null],
  ])('counts %s', (_, name, last) => {
    const policy = policies.find((other) => other.name === name);
    expect(policy && lastYearOf(policy, policies)).toBe(last);
    // And so the choice falls: this one up to that year, another after it.
    if (!policy || last === null) return;
    const [programId = 'cse'] = policy.programIds;
    const [courseId = 'c1'] = policy.courseIds;
    expect(policyFor(policies, one(last, programId, courseId))?.name).toBe(name);
    expect(policyFor(policies, one(last + 1, programId, courseId))?.name).not.toBe(name);
  });
});

it('lists the parts of a policy, each with what it is a part of', () => {
  const listed = (of: ReturnType<typeof partsOf>) => of.map((part) => [part.component, part.key, part.max]);
  expect(listed(partsOf(FIRST_RULES))).toEqual([
    ['theory', 'internal', 40],
    ['practice', 'lab', 50],
    ['project', 'projectWork', 50],
  ]);
  expect(listed(partsOf(FIRST_RULES, { theory: 3, practice: 0, project: 1 }))).toEqual([
    ['theory', 'internal', 40],
    ['project', 'projectWork', 50],
  ]);
});

describe('a class’s own rules', () => {
  it('are its copy, and none before it has one', () => {
    expect(markingOf({ policy: { rules: FIRST_RULES } })).toEqual(FIRST_RULES);
    expect([markingOf({}), markingOf({ policy: null })]).toEqual([null, null]);
    // A copy that no rules can be read from is a fault to see, not a class without marks.
    expect(() => markingOf({ policy: { rules: { theory: {} } } })).toThrow();
  });

  const both: MarkingRules = {
    ...FIRST_RULES,
    practice: {
      ...FIRST_RULES.practice,
      parts: [
        { key: 'lab', name: 'Lab work', max: 30, source: 'entered', best: null, bands: [] },
        { key: 'labTest', name: 'Lab tests', max: 20, source: 'assessments', best: null, bands: [] },
      ],
    },
  };
  it('say which parts its tests count toward: those made of tests, of what it has credits in', () => {
    const keys = (theory: number, practice: number) =>
      testParts(both, { theory, practice, project: 1 }).map((part) => part.key);
    expect(keys(3, 1)).toEqual(['internal', 'labTest']);
    expect(keys(3, 0)).toEqual(['internal']);
    expect(keys(0, 0)).toEqual([]);
    expect(testParts(null, { theory: 3, practice: 0, project: 0 })).toEqual([]);
  });

  it('name them alone, and the kind of teaching only where there are two', () => {
    const choices = (theory: number, practice: number) =>
      partChoices(testParts(both, { theory, practice, project: 0 })).map(({ value, label }) => `${value}: ${label}`);
    expect(choices(3, 1)).toEqual(['internal: Internal assessment (theory)', 'labTest: Lab tests (practical)']);
    expect(choices(0, 1)).toEqual(['labTest: Lab tests']);
  });

  it('say what a review is marked on, and the usual six where there are none', () => {
    const reviewed = structuredClone(FIRST_RULES);
    reviewed.project.parts = [
      { key: 'panel', name: 'Panel', max: 20, source: 'reviews', best: null, bands: [] },
      { key: 'guide', name: 'Guide', max: 30, source: 'entered', best: null, bands: [] },
    ];
    expect(reviewParts(reviewed).map((part) => part.key)).toEqual(['panel']);
    expect(reviewParts(FIRST_RULES)).toEqual([]);
    expect(reviewParts(null).map((part) => part.max)).toEqual([5, 5, 10, 10, 10, 10]);
  });

  it('say which of its credits an exam is held for, and what its paper is out of', () => {
    const credits = { theory: 3, practice: 1, project: 2 };
    const noLabExam = { ...FIRST_RULES, practice: { ...FIRST_RULES.practice, externalMax: 0 } };
    expect(examCredits(credits, noLabExam)).toEqual({ theory: 3, practice: 0, project: 2 });
    expect(examCredits(credits, null)).toEqual(credits);
    const { theory } = FIRST_RULES;
    expect([theory, { ...theory, paperMax: 100 }, { ...theory, externalMax: 0 }].map(paperOf)).toEqual([60, 100, 0]);
  });
});

// The rule books of five universities and colleges, left unnamed, each with students worked out by hand from its text.
const part = (key: string, max: number, source: PartSource, more: { best?: number; bands?: number[][] } = {}) => ({
  key,
  name: key,
  max,
  source,
  best: more.best ?? null,
  bands: (more.bands ?? []).map(([minPct, marks]) => ({ minPct, marks })),
});
const kind = (
  parts: MarkingKind['parts'],
  externalMax: number,
  pass: Partial<MarkingKind['pass']>,
  paperMax: number | null = null,
): MarkingKind => ({ parts, externalMax, paperMax, pass: { internal: null, exam: null, together: null, ...pass } });
const grades = (absentGrade: string, ...scale: [string, number, number][]) => ({
  scale: scale.map(([grade, minPct, points]) => ({ grade, minPct, points })),
  absentGrade,
  absentPoints: 0,
  showSgpa: true,
});
const steps = (...marks: number[]) => [96, 91, 86, 81, 75].map((minPct, i) => [minPct, marks[i]]);

const BOOKS = {
  one: MarkingRules.parse({
    theory: kind([part('midTerm', 35, 'assessments'), part('assignment', 5, 'assessments')], 60, {
      exam: 35,
      together: 40,
    }),
    practice: kind(
      ['record', 'viva', 'test', 'report'].map((key) => part(key, 10, 'entered')),
      60,
      { exam: 35, together: 40 },
    ),
    project: kind([part('committee', 20, 'reviews'), part('supervisor', 20, 'entered')], 60, { together: 40 }),
    rounding: 'none',
    grades: grades(
      'Ab',
      ['O', 90, 10],
      ['A+', 80, 9],
      ['A', 70, 8],
      ['B+', 60, 7],
      ['B', 50, 6],
      ['C', 40, 5],
      ['U', 0, 0],
    ),
  }),
  two: MarkingRules.parse({
    theory: kind(
      [
        part('tests', 30, 'assessments'),
        part('attendance', 5, 'attendance', { bands: steps(5, 4, 3, 2, 1) }),
        part('assignment', 5, 'assessments'),
      ],
      60,
      { exam: 40, together: 40 },
    ),
    practice: kind(
      [
        part('labWork', 30, 'entered'),
        part('labTests', 15, 'assessments'),
        part('labViva', 5, 'entered'),
        part('labAttendance', 10, 'attendance', { bands: steps(10, 8, 6, 4, 2) }),
      ],
      40,
      { exam: 40, together: 40 },
    ),
    project: kind([part('guide', 25, 'entered'), part('committee', 35, 'reviews')], 40, { exam: 40, together: 40 }),
    rounding: 'nearest',
    grades: grades(
      'FR',
      ['A+', 91, 10],
      ['A', 81, 9],
      ['B+', 71, 8],
      ['B', 61, 7],
      ['C+', 51, 6],
      ['C', 46, 5],
      ['D', 40, 4],
      ['F', 0, 0],
    ),
  }),
  three: MarkingRules.parse({
    theory: kind(
      [
        part('quiz', 5, 'assessments'),
        part('assignment', 5, 'assessments'),
        part('experiential', 5, 'entered'),
        part('attendance', 5, 'attendance', {
          bands: [
            [100, 5],
            [95, 4.75],
            [90, 4.5],
            [85, 4.25],
            [80, 4],
            [75, 3.75],
          ],
        }),
        part('midSem', 20, 'assessments'),
      ],
      60,
      { exam: 35, together: 40 },
    ),
    practice: kind(
      [
        part('execution', 20, 'entered'),
        part('result', 30, 'entered'),
        part('labReport', 30, 'entered'),
        part('labViva', 20, 'entered'),
      ],
      0,
      { together: 50 },
    ),
    project: kind(
      [
        part('review1', 10, 'reviews'),
        part('review2', 15, 'reviews'),
        part('review3', 15, 'reviews'),
        part('paper', 10, 'entered'),
      ],
      50,
      { together: 50 },
    ),
    rounding: 'none',
    grades: grades(
      'S',
      ['O', 90, 10],
      ['E', 80, 9],
      ['A', 70, 8],
      ['B', 60, 7],
      ['C', 50, 6],
      ['D', 40, 5],
      ['F', 0, 0],
    ),
  }),
  four: MarkingRules.parse({
    theory: kind(
      [part('tests', 25, 'assessments', { best: 2 }), part('termWork', 25, 'assessments')],
      50,
      { internal: 40, exam: 35, together: 40 },
      100,
    ),
    practice: kind(
      [part('conduct', 20, 'entered'), part('record', 10, 'entered'), part('labTests', 20, 'assessments')],
      50,
      { internal: 40, exam: 35, together: 40 },
      100,
    ),
    project: kind(
      [part('report', 50, 'entered'), part('presentation', 25, 'reviews'), part('viva', 25, 'reviews')],
      0,
      { together: 40 },
    ),
    rounding: 'nearest',
    grades: grades(
      'AB',
      ['O', 90, 10],
      ['A+', 80, 9],
      ['A', 70, 8],
      ['B+', 60, 7],
      ['B', 55, 6],
      ['C', 50, 5],
      ['P', 40, 4],
      ['F', 0, 0],
    ),
  }),
  five: MarkingRules.parse({
    theory: kind(
      [part('internal', 25, 'assessments'), part('midSem', 25, 'assessments')],
      50,
      { exam: 35, together: 40 },
      100,
    ),
    practice: kind([part('labWork', 50, 'entered')], 50, { together: 40 }),
    project: kind(
      [part('interim1', 15, 'reviews'), part('interim2', 15, 'reviews'), part('projectReport', 20, 'entered')],
      50,
      { together: 40 },
    ),
    rounding: 'up',
    grades: grades(
      'Ab',
      ['O', 80, 10],
      ['A+', 70, 9],
      ['A', 60, 8],
      ['B+', 55, 7],
      ['B', 50, 6],
      ['C', 45, 5],
      ['P', 40, 4],
      ['F', 0, 0],
    ),
  }),
};

// One course of one student: tests as [part, marks, out of], what was typed, classes attended of those held, and the
// exam's marks (null: the exam section has none).
type Course = {
  component?: Component;
  credits?: number;
  tests?: [string, number, number][];
  typed?: PartValues;
  classes?: [number, number];
  exam: number | null;
};
const sheet = (rules: MarkingRules, ...courses: Course[]) => {
  const worked = gradeSheet(
    courses.map(({ component = 'theory', credits = 3, tests = [], typed = {}, classes = [0, 0], exam }, i) => {
      const own = { theory: 0, practice: 0, project: 0, [component]: credits };
      const marks = computeInternalMarks({
        credits: own,
        rules,
        counted: tests.map(([key, counted, maxMarks]) => ({ part: key, counted, maxMarks })),
        attendance: { attended: classes[0], held: classes[1] },
        entered: { [component]: typed },
        reviewed: {},
      });
      return {
        courseCode: `C${i + 1}`,
        credits: own,
        rules,
        locked: true,
        internals: marks.components,
        externals:
          exam === null ? null : [{ component, marks: exam, max: paperMaxima(rules)[component], absent: false }],
      };
    }),
  );
  if (worked.status === 'incomplete') return worked.missing;
  return {
    sgpa: worked.sgpa,
    rows: worked.rows.map(({ pct, grade, gradePoint, below }) => [pct, grade, gradePoint, ...below.map(said)]),
  };
};
const said = ({ on, least }: Below) => `${on} ${least}`;
const row = (rules: MarkingRules, course: Course) => {
  const worked = sheet(rules, course);
  return Array.isArray(worked) ? worked : worked.rows[0];
};

describe('a rule book of 40 + 60 whose marks are not rounded (E10)', () => {
  const mids = (a: number, b: number): [string, number, number][] => [
    ['midTerm', a, 35],
    ['midTerm', b, 35],
  ];
  const work = (a: number, b: number): [string, number, number][] => [
    ['assignment', a, 5],
    ['assignment', b, 5],
  ];
  it.each<[string, Course, unknown[]]>([
    // 26.5 + 4.5 + 43.
    ['a clear pass', { tests: [...mids(28, 25), ...work(4, 5)], exam: 43 }, [74, 'A', 8]],
    // 32 + 5 + 20: 57, and 20 of 60 is under 35 %.
    ['enough in all, not in the exam', { tests: [...mids(33, 31), ...work(5, 5)], exam: 20 }, [57, 'U', 0, 'exam 21']],
    // 15 + 4 + 21: both exactly.
    ['just enough of both', { tests: [...mids(16, 14), ...work(4, 4)], exam: 21 }, [40, 'C', 5]],
    ['half a mark less', { tests: [...mids(15, 14), ...work(4, 4)], exam: 21 }, [39.5, 'U', 0, 'together 40']],
    // 26.5 + 4 + 39: rounded, it would be an A.
    ['half a mark under a grade', { tests: [...mids(29, 24), ...work(4, 4)], exam: 39 }, [69.5, 'B+', 7]],
  ])('%s', (_, course, expected) => {
    expect(row(BOOKS.one, course)).toEqual(expected);
  });
  it('weighs the two courses of a term by their credits', () => {
    const theory: Course = { tests: [...mids(28, 25), ...work(4, 5)], exam: 43 };
    const typed = { record: 8, viva: 9, test: 7.5, report: 8.5 };
    const lab: Course = { component: 'practice', credits: 1, typed, exam: 51 };
    expect(sheet(BOOKS.one, theory, lab)).toEqual({
      sgpa: 8.25,
      rows: [
        [74, 'A', 8],
        [84, 'A+', 9],
      ],
    });
  });
});

describe('a rule book with marks for attendance in theory and laboratory (E11)', () => {
  const theory = (a: number, b: number, work: number, classes: [number, number], exam: number): Course => ({
    tests: [
      ['tests', a, 50],
      ['tests', b, 50],
      ['assignment', work, 10],
    ],
    classes,
    exam,
  });
  const lab = (labWork: number, a: number, b: number, labViva: number, classes: [number, number], exam: number) => ({
    component: 'practice' as const,
    credits: 1.5,
    typed: { labWork, labViva },
    tests: [
      ['labTests', a, 50],
      ['labTests', b, 50],
    ] satisfies [string, number, number][],
    classes,
    exam,
  });
  it.each<[string, Course, unknown[]]>([
    // 23.7 + 4 (44 of 48 is 91.67 %) + 4 + 42 = 73.7.
    ['a clear pass', theory(38, 41, 8, [44, 48], 42), [74, 'B+', 8]],
    // 26 + 11.4 + 4 + 8 (14 of 15) + 33 = 82.4.
    ['the laboratory beside it', lab(26, 36, 40, 4, [14, 15], 33), [82, 'A', 9]],
    ['enough in all, not in the exam', theory(45, 43, 10, [47, 48], 23), [59, 'F', 0, 'exam 24']],
    // 13.5 + 1 (75 % exactly) + 1.5 + 24.
    ['just enough of everything', theory(20, 25, 3, [36, 48], 24), [40, 'D', 4]],
    ['one class less', theory(20, 25, 3, [35, 48], 24), [39, 'F', 0, 'together 40']],
    // 29 of 36 is 80.56 %, which is not 81: 2 marks, and 30 of 36 gives 4.
    ['a class under the next step', lab(21, 30, 32, 3.5, [29, 36], 24), [60, 'C+', 6]],
    ['a class over it', lab(21, 30, 32, 3.5, [30, 36], 24), [62, 'B', 7]],
  ])('%s', (_, course, expected) => {
    expect(row(BOOKS.two, course)).toEqual(expected);
  });
});

describe('a rule book whose laboratories have no exam (E12)', () => {
  const theory = (
    quiz: number,
    work: number[],
    typed: number,
    classes: [number, number],
    mid: number,
    exam: number,
  ) => ({
    tests: [['quiz', quiz, 10], ...work.map((marks) => ['assignment', marks, 10]), ['midSem', mid, 20]] as [
      string,
      number,
      number,
    ][],
    typed: { experiential: typed },
    classes,
    exam,
  });
  const lab = (execution: number, result: number, labReport: number, labViva: number): Course => ({
    component: 'practice',
    credits: 2,
    typed: { execution, result, labReport, labViva },
    exam: null,
  });
  it.each<[string, Course, unknown[]]>([
    ['enough in all, not in the exam', theory(10, [10, 10], 5, [50, 50], 18, 20.5), [58.5, 'F', 0, 'exam 21']],
    ['half the marks of a laboratory', lab(10, 15, 14, 11), [50, 'C', 6]],
    ['half a mark less, though D starts at 40', lab(9.5, 15, 14, 11), [49.5, 'F', 0, 'together 50']],
    // 74 % earns nothing for attendance, and 76 % 3.75.
    ['one class under 75 %', theory(6, [6], 3, [37, 50], 9.5, 30), [48.5, 'D', 5]],
    ['one class more', theory(6, [6], 3, [38, 50], 9.5, 30), [52.25, 'C', 6]],
  ])('%s', (_, course, expected) => {
    expect(row(BOOKS.three, course)).toEqual(expected);
  });
  it('makes a whole sheet with no exam mark for the laboratory', () => {
    expect(sheet(BOOKS.three, theory(8, [9, 7], 4.5, [45, 50], 15, 41), lab(16, 24.5, 25, 16))).toEqual({
      sgpa: 8.4,
      rows: [
        [73, 'A', 8],
        [81.5, 'E', 9],
      ],
    });
  });
});

describe('a rule book of 50 + 50, the best two of three tests, and papers of 100 (E13)', () => {
  const theory = (tests: number[], work: number[], exam: number | null): Course => ({
    credits: 4,
    tests: [
      ...tests.map((marks): [string, number, number] => ['tests', marks, 25]),
      ...work.map((marks): [string, number, number] => ['termWork', marks, 25]),
    ],
    exam,
  });
  it.each<[string, Course, unknown[]]>([
    // 20.5 + 22.5 + 35.5 = 78.5.
    ['a clear pass', theory([18, 21, 20], [22, 23], 71), [79, 'A', 8]],
    ['enough in all, not in the exam', theory([23, 24, 22], [24, 23], 34), [64, 'F', 0, 'exam 17.5']],
    ['just enough of everything', theory([8, 10, 7], [10, 12], 40), [40, 'P', 4]],
    ['too little together', theory([8, 10, 7], [10, 12], 35), [38, 'F', 0, 'together 40']],
    ['too little internal, though 45 % in all', theory([8, 9, 7], [10, 12], 50), [45, 'F', 0, 'internal 20']],
    // Not let into the exam, so there is no mark of it.
    ['too little internal, and no exam', theory([8, 9, 7], [10, 12], null), [20, 'F', 0, 'internal 20']],
    // 3.5 + 16.5 is 20, which plain binary sums put a hair below.
    ['twenty exactly', theory([4, 3, 2], [9, 24], 40), [40, 'P', 4]],
    // The test not taken drops out: 14.5 + 16.5 + 18.5 = 49.5, half a mark up.
    ['a test not taken', theory([18, 0, 11], [15, 18], 37), [50, 'C', 5]],
  ])('%s', (_, course, expected) => {
    expect(row(BOOKS.four, course)).toEqual(expected);
  });
  it('weighs the two courses of a term by their credits', () => {
    const lab: Course = {
      component: 'practice',
      credits: 1,
      typed: { conduct: 17, record: 8 },
      tests: [
        ['labTests', 76, 100],
        ['labTests', 84, 100],
      ],
      exam: 80,
    };
    expect(sheet(BOOKS.four, theory([18, 21, 20], [22, 23], 71), lab)).toEqual({
      sgpa: 8.2,
      rows: [
        [79, 'A', 8],
        [81, 'A+', 9],
      ],
    });
  });
});

describe('a rule book whose percentages always go up (E14)', () => {
  const theory = (tests: [number, number][], mid: number, exam: number): Course => ({
    tests: [...tests.map(([marks, of]): [string, number, number] => ['internal', marks, of]), ['midSem', mid, 50]],
    exam,
  });
  const three = (a: number, b: number, c: number): [number, number][] => [
    [a, 20],
    [b, 10],
    [c, 20],
  ];
  it.each<[string, Course, unknown[]]>([
    // 18.75 + 16 + 31.5 = 66.25.
    ['a clear pass', theory(three(14, 8, 15), 32, 63), [67, 'A', 8]],
    // 34.5 % in the exam does not go up to 35.
    ['enough in all, not in the exam', theory(three(18, 9, 19), 44, 34.5), [63, 'F', 0, 'exam 17.5']],
    // 10.83 + 11 + 17.5 = 39.33.
    ['a pass by rounding up', theory(three(8, 4, 10), 22, 35), [40, 'P', 4]],
    ['39 exactly stays 39', theory(three(8, 4, 9.2), 22, 35), [39, 'F', 0, 'together 40']],
    ['79.25 is an O', theory(three(17, 9, 16), 41, 75), [80, 'O', 10]],
    // 16.25 + 14 + 23.75 is 54, which plain binary sums put a hair above.
    [
      '54 exactly stays 54',
      theory(
        [
          [8, 20],
          [14, 20],
          [17, 20],
        ],
        28,
        47.5,
      ),
      [54, 'B', 6],
    ],
  ])('%s', (_, course, expected) => {
    expect(row(BOOKS.five, course)).toEqual(expected);
  });
  it('weighs the two courses of a term by their credits', () => {
    const lab: Course = { component: 'practice', credits: 1, typed: { labWork: 41 }, exam: 38 };
    expect(sheet(BOOKS.five, theory(three(14, 8, 15), 32, 63), lab)).toEqual({
      sgpa: 8.25,
      rows: [
        [67, 'A', 8],
        [79, 'A+', 9],
      ],
    });
  });
});
