import { describe, expect, it } from 'vitest';
import {
  coIndirect,
  computeOfferingAttainment,
  computeProgramAttainment,
  externalPct,
  level,
  missedItems,
  overallOf,
} from '@/lib/domain/attainment';
import { SETTINGS } from '@/lib/schemas/settings';

const settings = SETTINGS.attainment.schema.parse({});
const valueOf = (r: ReturnType<typeof computeOfferingAttainment>, code: string) =>
  r.outcomes.find((o) => o.code === code)?.value;

describe('level', () => {
  it.each([
    [70, 3],
    [69.99, 2],
    [60, 2],
    [50, 1],
    [49.99, 0],
  ])('%s %% is level %s', (pct, expected) => {
    expect(level(pct, settings)).toBe(expected);
  });
});

describe('externalPct (M09 decision 1)', () => {
  const ext = (component: 'theory' | 'practice' | 'project', marks: number | null, max: number) => ({
    component,
    marks,
    max,
    absent: marks === null,
  });
  it('weights each external % by its credits', () => {
    expect(externalPct({ theory: 3, practice: 0, project: 0 }, [ext('theory', 40, 60)])).toBeCloseTo(66.6667, 4);
    expect(
      externalPct({ theory: 1, practice: 2, project: 2 }, [
        ext('theory', 30, 60),
        ext('practice', 40, 50),
        ext('project', 35, 50),
      ]),
    ).toBeCloseTo(70, 9);
    expect(
      externalPct({ theory: 3, practice: 1, project: 0 }, [ext('theory', 33, 60), ext('practice', 32, 50)]),
    ).toBeCloseTo(57.25, 9);
  });
  it('is absent when any part is AB, and null when a part the course has is missing', () => {
    expect(
      externalPct({ theory: 1, practice: 2, project: 2 }, [
        ext('theory', 50, 60),
        ext('practice', null, 50),
        ext('project', 45, 50),
      ]),
    ).toBe('absent');
    expect(externalPct({ theory: 3, practice: 1, project: 0 }, [ext('theory', 33, 60)])).toBeNull();
  });
});

describe('missedItems (A-179)', () => {
  it('counts the fixed questions and each filtered draw at 0; an unfiltered draw adds nothing', () => {
    expect(
      missedItems({
        items: [{ coIds: ['co1'], maxMarks: 5 }],
        draws: [
          { coIds: ['co1', 'co2'], count: 2, marksEach: 2 },
          { coIds: [], count: 3, marksEach: 1 },
        ],
      }),
    ).toEqual([
      { coIds: ['co1'], maxMarks: 5, marks: 0 },
      { coIds: ['co1', 'co2'], maxMarks: 4, marks: 0 },
    ]);
  });
});

// "C Programming" (3-0-0), 10 students, quiz q1 (CO1, 5) and q2 (CO2, 5), assignment a1 (CO2, 10) and a2 (CO3, 10), the
// theory external out of 50 (null: AB).
const ROWS: [q1: number, q2: number, a1: number, a2: number, endSem: number | null][] = [
  [5, 4, 9, 8, 40],
  [4, 3, 7, 6, 32],
  [3, 2, 5, 5, 25],
  [5, 5, 10, 9, 45],
  [2, 1, 4, 3, null],
  [4, 4, 8, 7, 30],
  [3, 3, 6, 4, 29],
  [5, 2, 6, 6, 35],
  [1, 3, 5, 8, 31],
  [4, 5, 9, 2, 20],
];
const COS = [
  { id: 'co1', code: 'CO1', statement: 'Write, compile and run a C program' },
  { id: 'co2', code: 'CO2', statement: 'Use control flow and loops' },
  { id: 'co3', code: 'CO3', statement: 'Use arrays and functions' },
];
const CELLS = [
  { coId: 'co1', outcome: 'PO1', level: 3 },
  { coId: 'co1', outcome: 'PO2', level: 1 },
  { coId: 'co1', outcome: 'PSO3', level: 3 },
  { coId: 'co2', outcome: 'PO1', level: 2 },
  { coId: 'co2', outcome: 'PO2', level: 2 },
  { coId: 'co2', outcome: 'PO3', level: 1 },
  { coId: 'co2', outcome: 'PSO3', level: 3 },
  { coId: 'co3', outcome: 'PO1', level: 2 },
  { coId: 'co3', outcome: 'PO2', level: 3 },
  { coId: 'co3', outcome: 'PO3', level: 2 },
  { coId: 'co3', outcome: 'PSO1', level: 1 },
];
const STUDENTS = ROWS.map(([q1, q2, a1, a2, endSem]) => ({
  items: [
    { coIds: ['co1'], maxMarks: 5, marks: q1 },
    { coIds: ['co2'], maxMarks: 5, marks: q2 },
    { coIds: ['co2'], maxMarks: 10, marks: a1 },
    { coIds: ['co3'], maxMarks: 10, marks: a2 },
  ],
  see: externalPct({ theory: 3, practice: 0, project: 0 }, [
    { component: 'theory', marks: endSem, max: 50, absent: endSem === null },
  ]),
}));

describe('computeOfferingAttainment', () => {
  it('works out the documented example (AC-M09-01)', () => {
    const r = computeOfferingAttainment({
      cos: COS,
      cells: CELLS,
      students: STUDENTS,
      settings,
    });
    expect(r.cos.map((co) => [co.code, co.cie, co.value, co.met])).toEqual([
      ['CO1', { assessed: 10, attained: 8, pct: 80, level: 3 }, 2.5, true],
      ['CO2', { assessed: 10, attained: 6, pct: 60, level: 2 }, 2, true],
      ['CO3', { assessed: 10, attained: 6, pct: 60, level: 2 }, 2, true],
    ]);
    expect(r.see).toEqual({ considered: 10, attained: 6, pct: 60, level: 2, withoutMarks: 0 });
    expect(Object.fromEntries(r.outcomes.map((o) => [o.code, o.value]))).toEqual({
      PO1: 2.21,
      PO2: 2.08,
      PO3: 2,
      PSO1: 2,
      PSO3: 2.25,
    });
    expect(r.warnings).toEqual([]);
  });

  it('without end-semester rows, each value is the CIE level and says so', () => {
    const r = computeOfferingAttainment({
      cos: COS,
      cells: CELLS,
      students: STUDENTS.map((st) => ({ ...st, see: null })),
      settings,
    });
    expect(r.cos.map((co) => co.value)).toEqual([3, 2, 2]);
    expect(r.see).toBeNull();
    expect(r.warnings).toEqual(['No end-semester marks yet: each value is the internal assessments alone (CIE only).']);
  });

  it('misses no marks of an exam that is not held', () => {
    const students = STUDENTS.map((st) => ({ ...st, see: null }));
    const r = computeOfferingAttainment({ cos: COS, cells: CELLS, students, exam: false, settings });
    expect(r.cos.map((co) => co.value)).toEqual([3, 2, 2]);
    expect(r).toMatchObject({ see: null, warnings: [] });
  });

  it('a student exactly at the target attains (s3 on CO1, s6 at 30/50); 29/50 does not (s7)', () => {
    const one = (i: number) => computeOfferingAttainment({ cos: COS, cells: [], students: [STUDENTS[i]], settings });
    expect(one(2).cos[0].cie?.attained).toBe(1);
    expect(one(5).see?.attained).toBe(1);
    expect(one(6).see?.attained).toBe(0);
  });

  it('weights CIE 0.4 and SEE 0.6: CO1 2.4 (AC-M09-05)', () => {
    const r = computeOfferingAttainment({
      cos: COS,
      cells: CELLS,
      students: STUDENTS,
      settings: { ...settings, cieWeight: 0.4, seeWeight: 0.6 },
    });
    expect(r.cos.map((co) => co.value)).toEqual([2.4, 2, 2]);
  });

  it('a CO no question carried is null with a warning, never 0 (AC-M09-03)', () => {
    const r = computeOfferingAttainment({
      cos: [...COS, { id: 'co4', code: 'CO4', statement: 'Use files' }],
      cells: [...CELLS, { coId: 'co4', outcome: 'PO4', level: 3 }],
      students: STUDENTS,
      settings,
    });
    expect(r.cos[3]).toMatchObject({ code: 'CO4', cie: null, value: null, met: null });
    expect(valueOf(r, 'PO4')).toBeNull();
    expect(r.warnings).toEqual(['CO4 was not assessed in any published assessment.']);
  });

  it('judges each student on their own drawn paper, and a missed draw at 0', () => {
    const r = computeOfferingAttainment({
      cos: [...COS, { id: 'co4', code: 'CO4', statement: 'Use files' }],
      cells: [],
      students: [
        {
          items: [
            { coIds: ['co1'], maxMarks: 2, marks: 2 },
            { coIds: ['co2'], maxMarks: 2, marks: 0 },
          ],
          see: null,
        },
        {
          items: [
            { coIds: ['co2'], maxMarks: 2, marks: 2 },
            { coIds: ['co2', 'co3'], maxMarks: 2, marks: 1 },
          ],
          see: null,
        },
        { items: missedItems({ items: [], draws: [{ coIds: ['co1', 'co2'], count: 2, marksEach: 2 }] }), see: null },
      ],
      settings,
    });
    expect(r.cos.map((co) => [co.code, co.cie, co.value])).toEqual([
      ['CO1', { assessed: 2, attained: 1, pct: 50, level: 1 }, 1],
      ['CO2', { assessed: 3, attained: 1, pct: 33.33, level: 0 }, 0],
      ['CO3', { assessed: 1, attained: 0, pct: 0, level: 0 }, 0],
      ['CO4', null, null],
    ]);
    expect(r.warnings).toContain('CO4 was not assessed in any published assessment.');
  });
});

// What ten students' five answers say of each outcome, 0 to 3.
const RATINGS = { co1: [3, 2, 2, 3, 1], co2: [2, 2, 1, 1, 0], co3: [3, 3, 2, 2, 3] };
const said = new Map(Object.entries(RATINGS).map(([coId, ratings]) => [coId, coIndirect(ratings)]));
const example = (indirect?: ReadonlyMap<string, number | null>) =>
  computeOfferingAttainment({ cos: COS, cells: CELLS, students: STUDENTS, settings, indirect });

describe('what a class says of its outcomes', () => {
  it('is the mean of the answers to each (A1)', () => {
    expect([...said.values()]).toEqual([2.2, 1.2, 2.6]);
    expect(coIndirect([])).toBeNull();
    expect(coIndirect([1, 1, 0])).toBe(0.67);
  });

  it('reaches the programme’s outcomes by the levels of the links, beside the marks (A2)', () => {
    const r = example(said);
    expect(r.cos.map((co) => co.indirect)).toEqual([2.2, 1.2, 2.6]);
    expect(r.outcomes).toEqual([
      { code: 'PO1', value: 2.21, indirect: 2.03 },
      { code: 'PO2', value: 2.08, indirect: 2.07 },
      { code: 'PO3', value: 2, indirect: 2.13 },
      { code: 'PSO1', value: 2, indirect: 2.6 },
      { code: 'PSO3', value: 2.25, indirect: 1.7 },
    ]);
  });

  it('leaves out a course outcome nobody was asked about', () => {
    const r = example(new Map([...said, ['co3', null]]));
    expect(r.outcomes.find((o) => o.code === 'PO1')?.indirect).toBe(1.8);
    expect(r.outcomes.find((o) => o.code === 'PSO1')).toEqual({ code: 'PSO1', value: 2, indirect: null });
  });
});

describe('overallOf', () => {
  const overall = (directPct: number, indirect?: ReadonlyMap<string, number | null>) =>
    example(indirect).outcomes.map((o) => overallOf(o.value, o.indirect, directPct));

  it('is 80 % of the marks and 20 % of the answers (A3)', () => {
    expect(overall(80, said).map((o) => o.overall)).toEqual([2.17, 2.08, 2.03, 2.12, 2.14]);
    expect(overall(80, said).some((o) => o.directOnly)).toBe(false);
  });
  it('is the marks alone without answers, and says so (A4)', () => {
    expect(overall(80)).toEqual([2.21, 2.08, 2, 2, 2.25].map((value) => ({ overall: value, directOnly: true })));
  });
  it('is the marks alone where only they count (A5)', () => {
    expect(overall(100, said).map((o) => o.overall)).toEqual([2.21, 2.08, 2, 2, 2.25]);
  });
  it('is nothing without marks', () => {
    expect(overallOf(null, 2, 80)).toEqual({ overall: null, directOnly: false });
  });
});

describe('computeProgramAttainment', () => {
  const record = (courseId: string, value: number | null, indirect: number | null = null) => ({
    courseId,
    outcomes: [{ code: 'PO1', value, indirect }],
    cells: [{ coId: `${courseId}1`, outcome: 'PO1' }],
  });
  const program = (...records: Parameters<typeof computeProgramAttainment>[0]) =>
    computeProgramAttainment(records, ['PO1', 'PO2'], 80);

  it('averages the courses, leaving out a course with no value', () => {
    const r = program(record('a', 2.21), record('b', 1.79), record('c', null));
    expect(r.outcomes).toEqual([
      { code: 'PO1', direct: 2, indirect: null, overall: 2, directOnly: true },
      { code: 'PO2', direct: null, indirect: null, overall: null, directOnly: false },
    ]);
  });
  it('counts a course taught in sections once, as their mean, and rounds once (A-182)', () => {
    const r = program(record('a', 2.5), record('a', 2), record('b', 1.5));
    expect(r.courses.find((c) => c.courseId === 'a')?.outcomes[0].direct).toBe(2.25);
    expect(r.outcomes[0].direct).toBe(1.88);
  });
  it('takes the answers of the courses that have them (A6)', () => {
    const r = program(record('a', 2.21, 2.03), record('b', 1.79));
    expect(r.outcomes[0]).toEqual({ code: 'PO1', direct: 2, indirect: 2.03, overall: 2.01, directOnly: false });
    expect(r.courses.map((c) => c.outcomes[0].directOnly)).toEqual([false, true]);
  });
  it('leaves out what the programme does not have, and says how many links go there (A7)', () => {
    const elsewhere = (courseId: string, ...links: [coId: string, outcome: string][]) => ({
      courseId,
      outcomes: links.map(([, code]) => ({ code, value: 3, indirect: 3 })),
      cells: links.map(([coId, outcome]) => ({ coId, outcome })),
    });
    expect(program(record('a', 2), elsewhere('b', ['b1', 'PO12']))).toMatchObject({
      outcomes: [{ code: 'PO1', direct: 2 }, { code: 'PO2' }],
      warnings: ['1 link goes to PO12, which this programme does not have.'],
    });
    // Two sections of one course have the same links.
    const links: [string, string][] = [
      ['b1', 'PSO3'],
      ['b2', 'PSO3'],
      ['b1', 'PO12'],
    ];
    expect(program(elsewhere('b', ...links), elsewhere('b', ...links)).warnings).toEqual([
      '1 link goes to PO12, which this programme does not have.',
      '2 links go to PSO3, which this programme does not have.',
    ]);
  });
});
