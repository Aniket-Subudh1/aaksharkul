import { describe, expect, it } from 'vitest';
import {
  externalMaxima,
  gradeFor,
  gradeSheet,
  gradeSheetRow,
  internalMaxima,
  paperMaxima,
  papersOf,
  sgpa,
  typedExams,
  type CourseMarks,
  type External,
} from './grades';
import type { Component } from '@/lib/schemas/exams';
import { FIRST_RULES, type MarkingRules } from '@/lib/schemas/marking';

const c = (theory: number, practice: number, project: number) => ({ theory, practice, project });
const ext = (component: Component, marks: number | 'AB', max = component === 'theory' ? 60 : 50) => ({
  component,
  marks: marks === 'AB' ? null : marks,
  max,
  absent: marks === 'AB',
});
// 40 + 60, 50 + 50 and 50 + 50, rounded up, with 35 % asked in each exam.
const RULES: MarkingRules = { ...FIRST_RULES, rounding: 'up' };
const course = (over: Partial<CourseMarks> & Pick<CourseMarks, 'courseCode' | 'credits'>): CourseMarks => ({
  rules: RULES,
  locked: true,
  internals: {},
  externals: [],
  ...over,
});

// The worked table: each component's marks split into internal + external.
const DECT0901 = course({
  courseCode: 'DECT0901',
  credits: c(1, 2, 2),
  internals: { theory: 30, practice: 44, project: 47 },
  externals: [ext('theory', 57), ext('practice', 45), ext('project', 45)],
});
const DEMO1535 = course({
  courseCode: 'DEMO1535',
  credits: c(3, 0, 1),
  internals: { theory: 30, project: 40 },
  externals: [ext('theory', 44), ext('project', 40)],
});
const DEMO1014 = course({
  courseCode: 'DEMO1014',
  credits: c(1.5, 0, 1.5),
  internals: { theory: 25, project: 30 },
  externals: [ext('theory', 35), ext('project', 31)],
});

describe('maxima', () => {
  it('splits each component into what its parts and its exam count for', () => {
    expect(internalMaxima(RULES)).toEqual({ theory: 40, practice: 50, project: 50 });
    expect(externalMaxima(RULES)).toEqual({ theory: 60, practice: 50, project: 50 });
    expect(paperMaxima(RULES)).toEqual({ theory: 60, practice: 50, project: 50 });
    const hundred = { ...RULES, theory: { ...RULES.theory, paperMax: 100 } };
    expect([externalMaxima(hundred).theory, paperMaxima(hundred).theory]).toEqual([60, 100]);
  });
});

describe('gradeFor', () => {
  it.each([
    [100, 'O', 10],
    [90, 'O', 10],
    [89, 'A+', 9],
    [70, 'A', 8],
    [61, 'B+', 7],
    [40, 'P', 4],
    [39, 'F', 0],
    [0, 'F', 0],
  ])('%d %% → %s (%d)', (pct, grade, points) => {
    expect(gradeFor(pct, RULES.grades.scale)).toEqual({ grade, points });
  });
});

describe('gradeSheet', () => {
  it.each([
    [DECT0901, 90, 'O', 10],
    [DEMO1535, 76, 'A', 8],
    [DEMO1014, 61, 'B+', 7],
  ])('%s', (marks, pct, grade, gradePoint) => {
    expect(gradeSheetRow(marks)).toMatchObject({ ok: true, row: { pct, grade, gradePoint, below: [] } });
  });

  it('gives the worked example SGPA 103 / 12 = 8.58', () => {
    const sheet = gradeSheet([DECT0901, DEMO1535, DEMO1014]);
    expect(sheet).toMatchObject({ status: 'draft', credits: 12, sgpa: 8.58 });
  });

  it('grades a new university’s first class: 28 and 45 are 73, an A (E1)', () => {
    const first = course({
      courseCode: 'C1',
      credits: c(3, 0, 0),
      rules: FIRST_RULES,
      internals: { theory: 28 },
      externals: [ext('theory', 45)],
    });
    expect(gradeSheetRow(first)).toMatchObject({ ok: true, row: { pct: 73, grade: 'A', gradePoint: 8 } });
  });

  it('keeps each component as internal + external out of 100', () => {
    const result = gradeSheetRow(DEMO1535);
    expect(result.ok && result.row.components).toEqual([
      { component: 'theory', internal: 30, internalMax: 40, external: 44, externalMax: 60, absent: false, marks: 74 },
      { component: 'project', internal: 40, internalMax: 50, external: 40, externalMax: 50, absent: false, marks: 80 },
    ]);
  });

  it('gives Ab, 0 points, for AB in practice only; its credits stay in the SGPA (4.42)', () => {
    const absent = course({ ...DECT0901, internals: { theory: 30, practice: 45, project: 47 } });
    absent.externals = [ext('theory', 57), ext('practice', 'AB'), ext('project', 45)];
    expect(gradeSheetRow(absent)).toMatchObject({ ok: true, row: { pct: 73, grade: 'Ab', gradePoint: 0, below: [] } });
    expect(gradeSheet([absent, DEMO1535, DEMO1014])).toMatchObject({ credits: 12, sgpa: 4.42 });
  });

  it('leaves the SGPA out when the rules of one of its courses hide it', () => {
    const hidden = { ...RULES, grades: { ...RULES.grades, showSgpa: false } };
    expect(gradeSheet([DECT0901, { ...DEMO1535, rules: hidden }])).toMatchObject({ status: 'draft', sgpa: null });
  });

  it('guesses nothing: an unlocked course, a missing internal and a missing end-sem row are listed', () => {
    const sheet = gradeSheet([
      { ...DEMO1535, locked: false },
      { ...DEMO1014, internals: { theory: null, project: 30 }, notes: { theory: 'Attendance' } },
      { ...DECT0901, externals: null },
      { ...DEMO1535, externals: [ext('theory', 44)] },
    ]);
    expect(sheet).toEqual({
      status: 'incomplete',
      missing: [
        'DEMO1535: marks not locked yet',
        'DEMO1014: theory internal missing (Attendance)',
        'DECT0901: no end-semester marks',
        'DEMO1535: no project external mark',
      ],
    });
  });

  it('waits for the marking policy of a class that has none, and says nothing else of it', () => {
    expect(gradeSheet([DECT0901, { ...DEMO1535, rules: null, locked: false, externals: null }])).toEqual({
      status: 'incomplete',
      missing: ['DEMO1535: no marking policy yet'],
    });
  });

  it('keeps at most 20 reasons', () => {
    const courses = Array.from({ length: 25 }, (_, i) => ({ ...DEMO1535, courseCode: `C${i}`, externals: null }));
    const sheet = gradeSheet(courses);
    expect(sheet.status === 'incomplete' && sheet.missing).toHaveLength(20);
    expect(sheet.status === 'incomplete' && sheet.missing.at(-1)).toBe('and 6 more');
  });
});

describe('the least marks to pass', () => {
  const theory = (internal: number, exam: number | 'AB' | null, pass: Partial<MarkingRules['theory']['pass']>) => {
    const least = { internal: null, exam: null, together: null, ...pass };
    return gradeSheetRow(
      course({
        courseCode: 'C1',
        credits: c(3, 0, 0),
        rules: { ...FIRST_RULES, theory: { ...FIRST_RULES.theory, pass: least } },
        internals: { theory: internal },
        externals: exam === null ? null : [ext('theory', exam)],
      }),
    );
  };

  it('full internal marks and nothing in the exam was a pass before there were any, and is none with 35 %', () => {
    expect(theory(40, 0, {})).toMatchObject({ ok: true, row: { pct: 40, grade: 'P', gradePoint: 4, below: [] } });
    expect(theory(40, 0, { exam: 35 })).toMatchObject({
      ok: true,
      row: { pct: 40, grade: 'F', gradePoint: 0, below: [{ component: 'theory', on: 'exam', least: 21 }] },
    });
  });

  it('counts a mark as it is shown, so one that only binary sums keep below is reached', () => {
    // 35 % of 40 is 14; 10 × (0 + 0.72 + 0.04) + 3 and the like come out as 13.999999999999998.
    expect(theory(13.999999999999998, 30, { internal: 35 })).toMatchObject({ ok: true, row: { below: [] } });
    expect(theory(13.99, 30, { internal: 35 })).toMatchObject({
      ok: true,
      row: { grade: 'F', below: [{ component: 'theory', on: 'internal', least: 14 }] },
    });
  });

  it('asks for both together after the rounding', () => {
    expect(theory(15.5, 24, { together: 40 })).toMatchObject({ ok: true, row: { pct: 40, grade: 'P', below: [] } });
    expect(theory(15.4, 24, { together: 40 })).toMatchObject({
      ok: true,
      row: { pct: 39, grade: 'F', below: [{ component: 'theory', on: 'together', least: 40 }] },
    });
  });

  it('waits for no exam of whoever may not sit it, and says the internal marks before an AB', () => {
    const below = [{ component: 'theory', on: 'internal', least: 16 }];
    expect(theory(12, null, { internal: 40, exam: 35 })).toMatchObject({
      ok: true,
      row: { pct: 12, grade: 'F', below, components: [{ external: null, absent: false }] },
    });
    expect(theory(12, 'AB', { internal: 40, exam: 35 })).toMatchObject({ ok: true, row: { grade: 'F', below } });
    expect(theory(16, 'AB', { internal: 40, exam: 35 })).toMatchObject({ ok: true, row: { grade: 'Ab', below: [] } });
    // One whose internal marks are not known yet is not taken for one below them.
    const open = course({ courseCode: 'C1', credits: c(3, 0, 0), internals: { theory: null }, externals: null });
    open.rules = {
      ...FIRST_RULES,
      theory: { ...FIRST_RULES.theory, pass: { internal: 40, exam: null, together: null } },
    };
    expect(gradeSheetRow(open)).toEqual({
      ok: false,
      missing: ['C1: theory internal missing', 'C1: no end-semester marks'],
    });
  });
});

describe('a component without an exam', () => {
  const rules: MarkingRules = {
    ...FIRST_RULES,
    practice: {
      parts: [{ ...FIRST_RULES.practice.parts[0], max: 100 }],
      externalMax: 0,
      paperMax: null,
      pass: { internal: null, exam: null, together: 50 },
    },
  };
  it('is graded by its internal marks alone, and nothing is asked of the exam section', () => {
    const lab = course({ courseCode: 'L1', credits: c(0, 2, 0), rules, internals: { practice: 50 }, externals: null });
    expect(gradeSheetRow(lab)).toEqual({
      ok: true,
      row: {
        components: [
          {
            component: 'practice',
            internal: 50,
            internalMax: 100,
            external: null,
            externalMax: 0,
            absent: false,
            marks: 50,
          },
        ],
        pct: 50,
        grade: 'B',
        gradePoint: 6,
        below: [],
      },
    });
    expect(gradeSheetRow({ ...lab, internals: { practice: 49.4 } })).toMatchObject({
      ok: true,
      row: { pct: 49, grade: 'F', below: [{ component: 'practice', on: 'together', least: 50 }] },
    });
  });
  it('still waits for the exam of its other component', () => {
    const both = course({
      courseCode: 'C2',
      credits: c(3, 1, 0),
      rules,
      internals: { theory: 30, practice: 80 },
      externals: null,
    });
    expect(gradeSheetRow(both)).toEqual({ ok: false, missing: ['C2: no end-semester marks'] });
    expect(gradeSheetRow({ ...both, externals: [ext('theory', 45)] })).toMatchObject({ ok: true, row: { pct: 76 } });
  });
});

describe('a paper marked out of more than it counts', () => {
  const rules: MarkingRules = { ...FIRST_RULES, theory: { ...FIRST_RULES.theory, paperMax: 100 } };
  const marked = (marks: number, max: number) =>
    gradeSheetRow(
      course({
        courseCode: 'C1',
        credits: c(3, 0, 0),
        rules,
        internals: { theory: 30 },
        externals: [ext('theory', marks, max)],
      }),
    );
  it('is brought down to what it counts: 71 of 100 are 42.6 of 60', () => {
    expect(marked(71, 100)).toMatchObject({
      ok: true,
      row: { components: [{ external: 42.6, externalMax: 60, marks: 72.6 }], pct: 73, grade: 'A', below: [] },
    });
    // 35 % of the paper is 35 % of what it counts.
    expect(marked(35, 100)).toMatchObject({ ok: true, row: { below: [] } });
    expect(marked(34, 100)).toMatchObject({
      ok: true,
      row: { below: [{ component: 'theory', on: 'exam', least: 21 }] },
    });
  });
  it('is not taken for marks brought in while its policy said otherwise', () => {
    expect(marked(42, 60)).toEqual({
      ok: false,
      missing: ['C1: the theory exam was marked out of 60, and its marking policy says 100'],
    });
  });
});

describe('exam marks typed on the page', () => {
  const [A, B, C] = ['a', 'b', 'c'];
  const papers = papersOf(c(3, 1, 0), RULES);
  // One line a student: what is in the boxes of the theory and the practical exam, and what they were opened with.
  type Line = [marks: [string, string], was?: [string, string]];
  const page = (lines: Record<string, Line>, keys = ['theory', 'practice'], of = [60, 50]) => ({
    'part[]': keys,
    'student[]': Object.keys(lines),
    'mark[]': Object.values(lines).flatMap(([marks]) => marks),
    'was[]': Object.values(lines).flatMap(([, was]) => was ?? ['', '']),
    'of[]': Object.values(lines).flatMap(() => of),
  });
  const typed = (
    posted: ReturnType<typeof page>,
    had: Partial<Record<string, External[]>> = {},
    kept: readonly string[] = [],
  ) =>
    typedExams(
      posted,
      papers,
      (one) => had[one] ?? [],
      (one) => kept.includes(one),
    );
  const wrong = (words: Record<string, string>) => ({
    refused: 'Please correct the highlighted fields.',
    wrong: Object.fromEntries(Object.entries(words).map(([box, why]) => [`mark-${box}`, [why]])),
  });

  it('have the papers of the course, each out of its own maximum', () => {
    expect(papers).toEqual([
      { component: 'theory', max: 60 },
      { component: 'practice', max: 50 },
    ]);
    const noLab = { ...RULES, practice: { ...RULES.practice, externalMax: 0 } };
    const hundred = { ...noLab, theory: { ...RULES.theory, paperMax: 100 } };
    expect(papersOf(c(3, 1, 0), hundred)).toEqual([{ component: 'theory', max: 100 }]);
  });

  it('are a number, AB or nothing yet, and a student is whole once each paper has one', () => {
    expect(typed(page({ a: [['41.5', '50']], b: [[' ab ', '']], c: [['', ' ']] }))).toEqual({
      rows: [
        { studentId: A, externals: [ext('theory', 41.5), ext('practice', 50)], whole: true },
        { studentId: B, externals: [ext('theory', 'AB')], whole: false },
        { studentId: C, externals: [], whole: false },
      ],
    });
  });

  it('are not waited for of whoever may not sit the exam', () => {
    expect(typed(page({ a: [['', '']], b: [['', '']], c: [['0', '']] }), {}, [A, C])).toEqual({
      rows: [
        { studentId: A, externals: [], whole: true },
        { studentId: B, externals: [], whole: false },
        { studentId: C, externals: [ext('theory', 0)], whole: true },
      ],
    });
  });

  it('keep what a file brought meanwhile, also beside a mark that is typed', () => {
    const had = { a: [ext('theory', 45), ext('practice', 30)], b: [ext('theory', 'AB')] };
    // The page was opened when there were none: only the practical mark of the second student was typed.
    expect(typed(page({ a: [['', '']], b: [['', '25']] }), had)).toEqual({
      rows: [
        { studentId: A, externals: [ext('theory', 45), ext('practice', 30)], whole: true },
        { studentId: B, externals: [ext('theory', 'AB'), ext('practice', 25)], whole: true },
      ],
    });
    expect(
      typed(
        page({
          a: [
            ['44', '30'],
            ['', '30'],
          ],
          b: [['', '']],
        }),
        had,
      ),
    ).toEqual(wrong({ 'a-theory': 'Changed to 45 meanwhile. Type 45 to go on, or reload the page.' }));
    expect(typed(page({ b: [['31', '']] }), had)).toEqual(
      wrong({ 'b-theory': 'Changed to AB meanwhile. Type AB to go on, or reload the page.' }),
    );
    expect(
      typed(
        page({
          b: [
            ['', ''],
            ['AB', ''],
          ],
        }),
        had,
      ),
    ).toEqual({
      rows: [{ studentId: B, externals: [], whole: false }],
    });
  });

  it('stay out of what they were marked out of until they are typed again', () => {
    const [old, now] = [{ ...ext('theory', 60), max: 100 }, ext('theory', 60)];
    const again = (mark: string) =>
      typed(
        page({
          a: [
            [mark, ''],
            ['60', ''],
          ],
        }),
        { a: [old] },
      );
    expect(again('60')).toEqual({ rows: [{ studentId: A, externals: [old], whole: false }] });
    expect(again('59')).toEqual({ rows: [{ studentId: A, externals: [{ ...now, marks: 59 }], whole: false }] });
  });

  it('are refused at their own box, every one that is wrong', () => {
    const two = 'Type a mark with at most two decimals, or AB.';
    expect(typed(page({ a: [['60', '-1']], b: [['60.5', '50']], c: [['41.555', 'A']] }))).toEqual(
      wrong({ 'b-theory': 'This paper is out of 60.', 'c-theory': two, 'a-practice': two, 'c-practice': two }),
    );
  });

  it('are not taken from a page that shows other papers than the class has', () => {
    const other = { refused: 'This class’s marks have changed since you opened the page. Reload it and try again.' };
    expect(typed(page({ a: [['1', '2']] }, ['theory', 'project']))).toEqual(other);
    expect(typed(page({ a: [['1', '2']] }, ['theory']))).toEqual(other);
  });
});

describe('sgpa', () => {
  it('is null without credits and skips a 0-0-0 course', () => {
    expect(sgpa([])).toBeNull();
    expect(sgpa([{ credits: c(0, 0, 0), gradePoint: 10 }])).toBeNull();
    expect(
      sgpa([
        { credits: c(3, 0, 1), gradePoint: 8 },
        { credits: c(0, 0, 0), gradePoint: 10 },
      ]),
    ).toBe(8);
  });
});
