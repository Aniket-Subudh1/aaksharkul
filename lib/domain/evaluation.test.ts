import { describe, expect, it } from 'vitest';
import {
  addedUp,
  attendancePoints,
  computeInternalMarks,
  coursePercentage,
  inTheWay,
  partMarks,
  reviewAverages,
  savedGrid,
  typedMark,
  type HeldMarks,
  type InternalMarksInput,
} from './evaluation';
import { roundHalfUp } from './round';
import { FIRST_RULES, type MarkingPart, type MarkingRules } from '@/lib/schemas/marking';

const c = (theory: number, practice: number, project: number) => ({ theory, practice, project });

describe('coursePercentage', () => {
  it.each([
    // Credits 1-2-2 with 87, 89 and 92: 449 / 5 = 89.8.
    [c(1, 2, 2), { theory: 87, practice: 89, project: 92 }, 90, 90, 89.8],
    [c(3, 0, 1), { theory: 72.5, project: 80 }, 75, 74, 74.38],
    [c(1.5, 0, 1.5), { theory: 60, project: 61 }, 61, 61, 60.5],
    [c(2, 0, 0), { theory: 90 }, 90, 90, 90],
    // E4 and E5.
    [c(3, 0, 0), { theory: 74.2 }, 75, 74, 74.2],
    [c(3, 1, 0), { theory: 72.5, practice: 81 }, 75, 75, 74.63],
    // 3 × 42.7 + 51.9 = 180 → 45, which plain binary sums put a hair above.
    [c(3, 1, 0), { theory: 42.7, practice: 51.9 }, 45, 45, 45],
    [c(3, 0, 1), { theory: 80 }, null, null, null],
    [c(3, 0, 1), { theory: 80, project: null }, null, null, null],
    [c(0, 0, 0), {}, null, null, null],
  ])('credits %o, marks %o → up %s, nearest %s, none %s', (credits, marks, up, nearest, none) => {
    expect(coursePercentage(credits, marks, 'up')).toBe(up);
    expect(coursePercentage(credits, marks, 'nearest')).toBe(nearest);
    expect(coursePercentage(credits, marks, 'none')).toBe(none);
  });
});

const BANDS = [
  { minPct: 90, marks: 5 },
  { minPct: 85, marks: 4 },
  { minPct: 80, marks: 3 },
  { minPct: 75, marks: 2 },
];
describe('attendancePoints', () => {
  it.each([
    [100, 5],
    [90, 5],
    [89.99, 4],
    [85, 4],
    [84.99, 3],
    [80, 3],
    [79.99, 2],
    [75, 2],
    [74.99, 0],
    [0, 0],
  ])('%d %% → %d', (pct, marks) => {
    expect(attendancePoints(pct, BANDS)).toBe(marks);
  });
});

const r = (counted: number, maxMarks: number) => ({ counted, maxMarks });
describe('partMarks', () => {
  it.each([
    [15, [r(34, 50)], 10.2],
    [15, [r(16, 20)], 12],
    [15, [r(7, 9)], 11.67],
    [5, [r(8, 10), r(30, 50)], 3.5],
    [5, [r(8, 10), r(30, 50), r(0, 10)], 2.33],
    [5, [r(10, 10), r(10, 10)], 5],
    [15, [r(0, 20)], 0],
  ])('out of %d, %o → %d', (max, results, marks) => {
    expect(roundHalfUp(partMarks(max, results) ?? Number.NaN, 2)).toBe(marks);
  });
  it('is null while nothing counts toward the part', () => {
    expect(partMarks(15, [])).toBeNull();
    expect(partMarks(15, [], 2)).toBeNull();
  });
  it.each([
    // By their share, not their marks: 8 of 10 and 30 of 50 before a test missed.
    [2, [r(8, 10), r(0, 10), r(30, 50)], 28],
    [1, [r(8, 10), r(0, 10), r(30, 50)], 32],
    // Fewer than count so far: the mean of those there are.
    [2, [r(30, 50)], 24],
    [3, [r(8, 10), r(30, 50)], 28],
  ])('of 40 by the best %d of %o → %d', (best, results, marks) => {
    expect(roundHalfUp(partMarks(40, results, best) ?? Number.NaN, 2)).toBe(marks);
  });
});

describe('addedUp', () => {
  it.each([
    [[4, 8, 7.5, 9, 4, 8], 40.5],
    [[5, 10, 10, 10, 5, 10], 50],
    [[4, 8, null, 9, 4, 8], null],
  ])('%o → %s', (marks, total) => {
    expect(addedUp(marks)).toBe(total);
  });
});

const none = { counted: [], attendance: { attended: 0, held: 0 }, entered: {}, reviewed: {} };
const part = (key: string, max: number, source: 'assessments' | 'entered' | 'attendance' | 'reviews') => ({
  key,
  name: key,
  max,
  source,
  best: null,
  bands: source === 'attendance' ? BANDS : [],
});
// 15 + 15 + 5 + 5 of theory, and lab work of 40 with 10 for its record.
const RULES: MarkingRules = {
  ...FIRST_RULES,
  theory: {
    ...FIRST_RULES.theory,
    parts: [
      part('midTerm1', 15, 'assessments'),
      part('midTerm2', 15, 'assessments'),
      part('assignment', 5, 'assessments'),
      part('attendance', 5, 'attendance'),
    ],
  },
  practice: { ...FIRST_RULES.practice, parts: [part('lab', 40, 'entered'), part('record', 10, 'entered')] },
};

describe('computeInternalMarks', () => {
  it('works out a new university’s first class: 8 of 10 and 30 of 50 are 28 of 40 (E1)', () => {
    const counted = [
      { part: 'internal', ...r(8, 10) },
      { part: 'internal', ...r(30, 50) },
    ];
    expect(computeInternalMarks({ ...none, credits: c(3, 0, 0), rules: FIRST_RULES, counted })).toEqual({
      parts: [{ component: 'theory', key: 'internal', marks: 28, max: 40, count: 2 }],
      attendancePct: null,
      components: { theory: 28 },
      complete: true,
      internalPct: 70,
    });
  });

  it('adds up the parts of theory and practical: 28.53 of 40 and 40.5 of 50 are 76.7 %', () => {
    const marks = computeInternalMarks({
      ...none,
      credits: c(3, 1, 0),
      rules: RULES,
      counted: [
        { part: 'midTerm1', ...r(34, 50) },
        { part: 'midTerm2', ...r(16, 20) },
        { part: 'assignment', ...r(8, 10) },
        { part: 'assignment', ...r(30, 50) },
        { part: 'assignment', ...r(0, 10) },
        // Of a part these rules do not have, and one of a component the class does not have.
        { part: 'quiz', ...r(10, 10) },
        { part: 'projectWork', ...r(10, 10) },
      ],
      attendance: { attended: 17, held: 20 },
      entered: { practice: { lab: 32.5, record: 8 }, project: { projectWork: 50 } },
    });
    expect(marks.parts.map((p) => [p.key, roundHalfUp(p.marks ?? Number.NaN, 2), p.max, p.count])).toEqual([
      ['midTerm1', 10.2, 15, 1],
      ['midTerm2', 12, 15, 1],
      ['assignment', 2.33, 5, 3],
      ['attendance', 4, 5, 20],
      ['lab', 32.5, 40, 1],
      ['record', 8, 10, 1],
    ]);
    expect(roundHalfUp(marks.components.theory ?? Number.NaN, 2)).toBe(28.53);
    expect(marks.components).toMatchObject({ practice: 40.5 });
    expect(marks.components).not.toHaveProperty('project');
    expect(marks).toMatchObject({ attendancePct: 85, complete: true, internalPct: 76.7 });
  });

  it('stays open while a test, a typed mark, a review or the classes are missing (E6)', () => {
    expect(computeInternalMarks({ ...none, credits: c(0, 1, 0), rules: FIRST_RULES })).toMatchObject({
      parts: [{ key: 'lab', marks: null, count: 0 }],
      components: { practice: null },
      complete: false,
      internalPct: null,
    });
    const reviewed: MarkingRules = {
      ...RULES,
      project: { ...RULES.project, parts: [part('report', 30, 'reviews'), part('viva', 20, 'reviews')] },
    };
    const marks = computeInternalMarks({
      ...none,
      credits: c(1, 0, 1),
      rules: reviewed,
      counted: [{ part: 'midTerm1', ...r(10, 20) }],
      // Typed under a part whose marks come from reviews: not taken for one.
      entered: { project: { viva: 18 } },
      reviewed: { report: 24 },
    });
    expect(marks.parts.map((p) => p.marks)).toEqual([7.5, null, null, null, 24, null]);
    expect(marks).toMatchObject({
      attendancePct: null,
      components: { theory: null, project: null },
      complete: false,
      internalPct: null,
    });
  });

  it.each([
    // Unrounded, 449 of 500 is 89.8 %: the step of 85.
    [449, 500, 4, 89.8],
    // E3: 75 % and 72.5 %.
    [30, 40, 2, 75],
    [29, 40, 0, 72.5],
  ])('gives %d classes of %d %d marks', (attended, held, marks, pct) => {
    const work = computeInternalMarks({ ...none, credits: c(1, 0, 0), rules: RULES, attendance: { attended, held } });
    expect(work.parts.at(-1)).toMatchObject({ key: 'attendance', marks, count: held });
    expect(work.attendancePct).toBe(pct);
  });

  it('does not take a mark typed under the same key in another component', () => {
    const typed: MarkingPart = { key: 'viva', name: 'Viva', max: 10, source: 'entered', best: null, bands: [] };
    const rules: MarkingRules = { ...FIRST_RULES, practice: { ...FIRST_RULES.practice, parts: [typed] } };
    const work = (entered: InternalMarksInput['entered']) =>
      computeInternalMarks({ ...none, credits: c(0, 1, 0), rules, entered }).components.practice;
    expect(work({ practice: { viva: 7 } })).toBe(7);
    expect(work({ project: { viva: 7 } })).toBeNull();
  });

  it('has no share of internal marks where every mark is given in the exam', () => {
    const rules: MarkingRules = { ...FIRST_RULES, theory: { ...FIRST_RULES.theory, parts: [], externalMax: 100 } };
    expect(computeInternalMarks({ ...none, credits: c(3, 0, 0), rules })).toEqual({
      parts: [],
      attendancePct: null,
      components: { theory: 0 },
      complete: true,
      internalPct: null,
    });
  });

  it('leaves attendance alone where no marks are given for it', () => {
    const attendance = { attended: 30, held: 40 };
    expect(computeInternalMarks({ ...none, credits: c(0, 1, 0), rules: RULES, attendance }).attendancePct).toBeNull();
  });
});

describe('typedMark', () => {
  it.each([
    ['', null],
    ['  ', null],
    ['0', 0],
    [' 7.5 ', 7.5],
    ['7.50', 7.5],
    ['5.', 5],
    ['.25', 0.25],
    ['7.125', undefined],
    ['-1', undefined],
    ['1e1', undefined],
    ['7,5', undefined],
    // Absent is a mark of an exam alone.
    ['AB', undefined],
  ])('reads "%s" as %s', (raw, mark) => {
    expect(typedMark(raw)).toBe(mark);
  });
});

describe('savedGrid', () => {
  const PARTS = [
    { key: 'record', name: 'Record', max: 10 },
    { key: 'viva', name: 'Viva', max: 5 },
  ];
  const BOTH = ['record', 'viva'];
  // A page as it is posted: what is in its boxes, and what was in them and what they were out of when it was opened.
  const page = (keys: string[], students: string[], marks: string[], was: string[], of?: number[]) => ({
    'part[]': keys,
    'student[]': students,
    'mark[]': marks,
    'was[]': was,
    'of[]': of ?? students.flatMap(() => keys.map((key) => (key === 'record' ? 10 : 5))),
  });
  const saved = (posted: ReturnType<typeof page>, before: Record<string, Record<string, number>>) =>
    savedGrid(posted, PARTS, new Map(Object.entries(before)), typedMark);
  const wrong = (words: Record<string, string>) => ({
    refused: 'Please correct the highlighted fields.',
    wrong: Object.fromEntries(Object.entries(words).map(([box, why]) => [`mark-${box}`, [why]])),
  });

  it('puts what was typed in its place, takes away what was emptied, and keeps what the page does not show', () => {
    const typed = page(BOTH, ['a', 'b'], ['8.5', '', '', '5'], ['9', '4', '', '']);
    expect(saved(typed, { a: { record: 9, viva: 4 } })).toEqual({
      rows: [
        { studentId: 'a', marks: { record: 8.5 } },
        { studentId: 'b', marks: { viva: 5 } },
      ],
    });
    // 0 is a mark, and one under a key the class no longer has is not lost.
    expect(saved(page(['viva'], ['a'], ['0'], ['4']), { a: { old: 3, record: 9, viva: 4 } })).toEqual({
      rows: [{ studentId: 'a', marks: { old: 3, record: 9, viva: 0 } }],
    });
  });

  it('brings back nothing that somebody else has changed since the page was opened', () => {
    // The page says 9, 4 and nothing; by now they are 7, none and 3. Only the last box was typed in.
    const opened = page(BOTH, ['a', 'b'], ['9', '4', '', '5'], ['9', '4', '', '']);
    expect(saved(opened, { a: { record: 7 }, b: { record: 3 } })).toEqual({
      rows: [
        { studentId: 'a', marks: { record: 7 } },
        { studentId: 'b', marks: { record: 3, viva: 5 } },
      ],
    });
    // The same mark written another way is not a mark typed.
    expect(saved(page(['record'], ['a'], ['9.0'], ['9']), { a: { record: 7 } })).toEqual({
      rows: [{ studentId: 'a', marks: { record: 7 } }],
    });
  });

  it('refuses a mark that somebody else has changed meanwhile, until its box says what is there', () => {
    const over = (mark: string, was: string) => page(['record'], ['a'], [mark], [was]);
    const changed = wrong({ 'a-record': 'Changed to 7 meanwhile. Type 7 to go on, or reload the page.' });
    expect(saved(over('8', '9'), { a: { record: 7 } })).toEqual(changed);
    expect(saved(over('8', ''), { a: { record: 7 } })).toEqual(changed);
    expect(saved(over('', '9'), { a: { record: 7 } })).toEqual(changed);
    expect(saved(over('7', '9'), { a: { record: 7 } })).toEqual({ rows: [{ studentId: 'a', marks: { record: 7 } }] });
    expect(saved(over('8', '9'), {})).toEqual(
      wrong({ 'a-record': 'Taken away meanwhile. Empty this box to go on, or reload the page.' }),
    );
    expect(saved(over('', '9'), {})).toEqual({ rows: [{ studentId: 'a', marks: {} }] });
  });

  it('says at each box what is wrong with it, and then saves none', () => {
    const typed = page(BOTH, ['a', 'b'], ['10', '5', '10.01', '7.125'], ['', '', '', '']);
    expect(saved(typed, {})).toEqual(
      wrong({ 'b-record': 'Record is out of 10.', 'b-viva': 'Type a mark with at most two decimals.' }),
    );
    // What the page showed already is not found fault with.
    expect(saved(page(BOTH, ['a'], ['12', '4'], ['12', '']), { a: { record: 12 } })).toEqual({
      rows: [{ studentId: 'a', marks: { record: 12, viva: 4 } }],
    });
  });

  it('takes no mark out of 5 for a part that is out of 10 by now', () => {
    const before = { a: { record: 4 } };
    expect(saved(page(BOTH, ['a'], ['4', '5'], ['4', ''], [5, 5]), before)).toEqual({
      rows: [{ studentId: 'a', marks: { record: 4, viva: 5 } }],
    });
    expect(saved(page(['record'], ['a'], ['5'], ['4'], [5]), before)).toEqual(
      wrong({ 'a-record': 'Record is out of 10 now, not 5. Reload the page.' }),
    );
    // Taken away, it is out of nothing.
    expect(saved(page(['record'], ['a'], [''], ['4'], [5]), before)).toEqual({ rows: [{ studentId: 'a', marks: {} }] });
  });

  it.each([
    ['a part the class no longer has', page(['record', 'lab'], ['a'], ['1', '2'], ['', ''])],
    ['no part at all', page([], ['a'], [], [])],
    ['a part twice', page(['viva', 'viva'], ['a'], ['1', '2'], ['', ''])],
    ['a student twice', page(['viva'], ['a', 'a'], ['1', '2'], ['', ''])],
    ['fewer marks than boxes', page(BOTH, ['a', 'b'], ['1', '2', '3'], ['', '', '', ''])],
    ['fewer marks it was opened with', page(BOTH, ['a'], ['1', '2'], [''])],
    ['fewer numbers they are out of', page(BOTH, ['a'], ['1', '2'], ['', ''], [10])],
  ])('refuses a page with %s, so that no mark lands in another’s place', (_, posted) => {
    expect(saved(posted, { a: { record: 9, viva: 4 } })).toEqual({
      refused: 'This class’s marks have changed since you opened the page. Reload it and try again.',
    });
  });
});

const KEYS = ['relevance', 'literature', 'methodology', 'analysis', 'interpretation', 'report'];
const review = (...marks: (number | null)[]) =>
  Object.fromEntries(KEYS.flatMap((key, i) => (marks[i] === null ? [] : [[key, marks[i]]])));
describe('reviewAverages', () => {
  it.each([
    [[review(4, 4, 8, 8, 7, 8), review(5, 4, 9, 7, 8, 9)], [4.5, 4, 8.5, 7.5, 7.5, 8.5], 40.5],
    [[review(4, null, 8, 8, 7, 8), review(5, 3, 9, 7, 8, 9)], [4.5, 3, 8.5, 7.5, 7.5, 8.5], 39.5],
    [[review(4, null, 8, 8, 7, 8)], [4, undefined, 8, 8, 7, 8], null],
    [[], [undefined, undefined, undefined, undefined, undefined, undefined], null],
  ])('%o → %o, internal %s', (reviews, averages, internal) => {
    const result = reviewAverages(reviews, KEYS);
    expect(KEYS.map((key) => result[key])).toEqual(averages);
    expect(addedUp(KEYS.map((key) => result[key]))).toBe(internal);
  });
});

// A class of theory and practical by its own rules: a mid-term with tests, an assignment nothing counts toward yet, a
// record and lab work a teacher typed.
describe('inTheWay', () => {
  const credits = c(3, 1, 0);
  const held = (over: Partial<HeldMarks> = {}): HeldMarks => ({
    tests: ['midTerm1', null],
    given: [
      { entered: { practice: { record: 9, lab: 20 } }, reviews: [] },
      { entered: { practice: { record: 6, lab: 31.5 } }, reviews: [] },
    ],
    exams: [
      { component: 'theory', max: 60 },
      { component: 'practice', max: 50 },
    ],
    ...over,
  });
  const nothing = { gone: [], outOf: [], exams: [] };
  const rulesWith = (change: (rules: MarkingRules) => void) => {
    const rules = structuredClone(RULES);
    change(rules);
    return rules;
  };
  const way = (now: MarkingRules, over?: Partial<HeldMarks>, renamed = true) =>
    inTheWay(held(over), RULES, now, credits, renamed);

  it('is nothing where each part in use is still there, whatever its tests give now or it is called', () => {
    expect(way(RULES)).toEqual(nothing);
    const now = rulesWith(({ theory, practice }) => {
      theory.parts[0] = { ...theory.parts[0], name: 'First mid-term', max: 10, best: 2 };
      // Nothing counts toward these yet, and attendance is worked out from the classes each time.
      theory.parts = [theory.parts[0], part('quiz', 30, 'assessments')];
      practice.parts = [part('record', 10, 'entered'), { ...part('lab', 40, 'entered'), name: 'Lab work' }];
    });
    expect(way(now)).toEqual(nothing);
  });

  it('is a part with tests or marks that is gone, or whose marks come from somewhere else now', () => {
    const typed = rulesWith(({ theory, practice }) => {
      theory.parts[0].source = 'entered';
      practice.parts = [part('lab', 40, 'entered')];
    });
    expect(way(typed)).toEqual({ ...nothing, gone: ['midTerm1', 'record'] });
    // The same part of another kind of teaching is not the one the marks are kept under.
    const moved = rulesWith(({ theory, practice }) => {
      theory.parts.push(part('record', 10, 'entered'));
      practice.parts = [part('lab', 40, 'entered')];
    });
    expect(way(moved)).toEqual({ ...nothing, gone: ['record'] });
    expect(way(typed, { tests: [], given: [] })).toEqual(nothing);
  });

  it('is a part whose name another has now: two names exchanged would exchange their marks', () => {
    const exchanged = rulesWith(({ practice }) => {
      practice.parts[0].name = 'Record';
      practice.parts[1].name = 'Lab';
    });
    expect(way(exchanged)).toEqual({ ...nothing, gone: ['lab', 'record'] });
  });

  it('is a part of another policy that is not called the same', () => {
    const other = rulesWith(({ theory, practice }) => {
      theory.parts[0].name = 'Internal assessment';
      practice.parts[1].name = 'RECORD';
    });
    expect(way(other, {}, false)).toEqual({ ...nothing, gone: ['midTerm1'] });
    expect(way(other)).toEqual(nothing);
  });

  it('is a part whose marks were typed out of another number, be it more or less', () => {
    const other = rulesWith(({ practice }) => {
      practice.parts = [part('lab', 32, 'entered'), { ...part('record', 20, 'entered'), name: 'Lab record' }];
    });
    const record = { name: 'record', was: 10, now: 20 };
    expect(way(other)).toEqual({ ...nothing, outOf: [{ name: 'lab', was: 40, now: 32 }, record] });
    // Nobody has a mark for lab work yet.
    const given = [{ entered: { practice: { record: 9 } }, reviews: [] }];
    expect(way(other, { given })).toEqual({ ...nothing, outOf: [record] });
  });

  it('is an exam marked out of another number than it is now, not one that counts for more or less', () => {
    const counts = rulesWith(({ theory }) => (theory.externalMax = 50));
    expect(way({ ...counts, theory: { ...counts.theory, paperMax: 60 } })).toEqual(nothing);
    const papers = rulesWith(({ theory, practice }) => {
      theory.paperMax = 100;
      practice.externalMax = 0;
    });
    expect(way(papers)).toEqual({
      ...nothing,
      exams: [
        { component: 'theory', max: 60, paper: 100 },
        { component: 'practice', max: 50, paper: 0 },
      ],
    });
    expect(way(papers, { exams: [] })).toEqual(nothing);
  });

  it('is what a project’s reviews gave, also in a class that had no rules yet', () => {
    const reviewed = (key: string, name: string) =>
      rulesWith(({ project }) => (project.parts = [{ ...part(key, 10, 'reviews'), name }]));
    const project = { tests: [], given: [{ entered: {}, reviews: [{ panel: 7 }, { panel: 9.5 }] }], exams: [] };
    const now = reviewed('panel', 'Panel');
    expect(inTheWay(project, now, now, c(0, 0, 2), true)).toEqual(nothing);
    const less = structuredClone(now);
    less.project.parts[0].max = 9;
    expect(inTheWay(project, now, less, c(0, 0, 2), true)).toEqual({
      ...nothing,
      outOf: [{ name: 'Panel', was: 10, now: 9 }],
    });
    // The usual six, until it has rules of its own.
    const usual = { ...project, given: [{ entered: {}, reviews: [{ projectReport: 8 }] }] };
    expect(inTheWay(usual, null, reviewed('projectReport', 'Report'), c(0, 0, 2), true)).toEqual(nothing);
    expect(inTheWay(usual, null, now, c(0, 0, 2), true)).toEqual({ ...nothing, gone: ['Report'] });
  });
});
