import { componentsOf, creditTotal, type Credits } from '@/lib/domain/catalog';
import { coursePercentage, roundedBy, savedGrid, type ComponentMarks, type Grid } from '@/lib/domain/evaluation';
import { examCredits, paperOf } from '@/lib/domain/marking';
import { ceilTo, roundHalfUp } from '@/lib/domain/round';
import { BELOW, COMPONENT_WORD, EXAM_LIMITS, examMark, type Component } from '@/lib/schemas/exams';
import type { MarkingRules } from '@/lib/schemas/marking';

// (M08): a student's grade sheet for a term, from the locked internal marks and the exam section's marks.

type Maxima = Record<Component, number>;

// Each component is out of 100: what its internal parts add up to, and the exam's or the examiner's marks.
export const internalMaxima = (rules: MarkingRules): Maxima =>
  ofEach((component) => rules[component].parts.reduce((sum, part) => sum + part.max, 0));
export const externalMaxima = (rules: MarkingRules): Maxima => ofEach((component) => rules[component].externalMax);
// What the exam section's marks are out of.
export const paperMaxima = (rules: MarkingRules): Maxima => ofEach((component) => paperOf(rules[component]));
const ofEach = (value: (component: Component) => number): Maxima => ({
  theory: value('theory'),
  practice: value('practice'),
  project: value('project'),
});

// The papers of one course: what each of its exams is marked out of.
export type Paper = { component: Component; max: number };
export const papersOf = (credits: Credits, rules: MarkingRules): Paper[] =>
  componentsOf(examCredits(credits, rules)).map((component) => ({ component, max: paperOf(rules[component]) }));

// The first grade, highest first, that the course percentage (already rounded) reaches. The rules keep a grade from 0 %,
// so every percentage has one.
export function gradeFor(pct: number, scale: MarkingRules['grades']['scale']): { grade: string; points: number } {
  for (const entry of [...scale].sort((a, b) => b.minPct - a.minPct)) {
    if (pct >= entry.minPct) return { grade: entry.grade, points: entry.points };
  }
  throw new Error('The grade scale has no grade from 0 %.');
}

export type External = { component: Component; marks: number | null; max: number; absent: boolean };

// A student's exam marks as they are typed: a number, or AB.
export const examMarksOf = (
  externals: readonly { component: Component; marks?: number | null; absent: boolean }[],
): Partial<Record<string, number | 'AB'>> =>
  Object.fromEntries(
    externals.flatMap(({ component, marks, absent }) => {
      const mark = absent ? 'AB' : (marks ?? null);
      return mark === null ? [] : [[component, mark] as const];
    }),
  );

// The exam marks a page of students has once it is saved, against the papers of their class. A paper without one is a mark
// still to come, so that student's are not `whole` yet, but there is none to come for whoever may not sit the exam
// (`kept`).
export function typedExams(
  grid: Grid,
  papers: readonly Paper[],
  had: (studentId: string) => readonly External[],
  kept: (studentId: string) => boolean,
) {
  const saved = savedGrid(
    grid,
    papers.map(({ component, max }) => ({ key: component, name: 'This paper', max })),
    new Map(grid['student[]'].map((studentId) => [studentId, examMarksOf(had(studentId))])),
    examMark,
  );
  if ('refused' in saved) return saved;
  return {
    rows: saved.rows.map(({ studentId, marks }) => {
      const before = had(studentId);
      const was = examMarksOf(before);
      const externals = papers.flatMap(({ component, max }): External[] => {
        const mark = marks[component];
        if (mark === was[component]) return before.filter((one) => one.component === component);
        if (mark === undefined) return [];
        return [{ component, marks: mark === 'AB' ? null : mark, max, absent: mark === 'AB' }];
      });
      return { studentId, externals, whole: externals.length === papers.length || kept(studentId) };
    }),
  };
}

export type CourseMarks = {
  courseCode: string;
  credits: Credits;
  // Null: its class has no marking policy yet.
  rules: MarkingRules | null;
  locked: boolean;
  // The student's internal marks (null: none worked out), and why a missing one is missing, from its parts.
  internals: ComponentMarks | null;
  notes?: Partial<Record<Component, string>>;
  // The exam section's marks, out of what the paper is marked out of (null: no row for the student yet).
  externals: readonly External[] | null;
};

// The least marks someone did not reach: in the internal marks, in the exam, or in both together.
export type Below = { component: Component; on: (typeof BELOW)[number]; least: number };

export type GradeSheetRow = {
  components: {
    component: Component;
    internal: number;
    internalMax: number;
    external: number | null;
    externalMax: number;
    absent: boolean;
    marks: number;
  }[];
  pct: number;
  grade: string;
  gradePoint: number;
  below: Below[];
};

type RowResult = { ok: true; row: GradeSheetRow } | { ok: false; missing: string[] };

// The least marks someone falls short of, `pct` of `max`; null when they have them, or none are asked for.
const shortOf = (got: number, pct: number | null, max: number): number | null => {
  const least = ceilTo(((pct ?? 0) * max) / 100, 2);
  return got < least ? least : null;
};

// The internal and the exam's marks are compared as they are shown, at 2 decimals; both together as the course's
// percentage is, after it is rounded. Of an exam nobody sat, nothing is asked.
function belowLeast(marked: GradeSheetRow['components'][number], rules: MarkingRules): Below[] {
  const { component, internal, internalMax, external, externalMax, marks } = marked;
  const { pass } = rules[component];
  const sat = externalMax === 0 || external !== null;
  const least: Record<Below['on'], number | null> = {
    internal: shortOf(roundHalfUp(internal, 2), pass.internal, internalMax),
    exam: sat ? shortOf(roundHalfUp(external ?? 0, 2), pass.exam, externalMax) : null,
    together: sat ? shortOf(roundedBy(rules.rounding, marks), pass.together, 100) : null,
  };
  return BELOW.flatMap((on) => {
    const asked = least[on];
    return asked === null ? [] : [{ component, on, least: asked }];
  });
}

// Whoever has all their internal marks, and less than the least of them in one component, may not sit the course's exam.
export function barred(credits: Credits, rules: MarkingRules, internals: ComponentMarks | null): boolean {
  const maxima = internalMaxima(rules);
  const marks = componentsOf(credits).map((component) => ({ component, mark: internals?.[component] ?? null }));
  return (
    marks.every(({ mark }) => mark !== null) &&
    marks.some(
      ({ component, mark }) =>
        shortOf(roundHalfUp(mark ?? 0, 2), rules[component].pass.internal, maxima[component]) !== null,
    )
  );
}

// One credit course on the sheet. Nothing is guessed (M08 decision 2): a course that is not locked, a missing internal
// or a missing external leaves the row out and says why. A component without an exam asks for no mark of one, and
// neither does a course whose least internal marks someone did not reach, as they may not sit it: their grade is the
// scale's last. AB in any other exam gives the absent grade (decision 3), and counts 0 in the % shown. Below any other
// least mark the grade is the scale's last too, whatever the percentage.
export function gradeSheetRow(course: CourseMarks): RowResult {
  const { courseCode: code, rules, internals, externals } = course;
  if (!rules) return { ok: false, missing: [`${code}: no marking policy yet`] };
  const { grades } = rules;
  const has = componentsOf(course.credits);
  const [internalMax, externalMax, paperMax] = [internalMaxima(rules), externalMaxima(rules), paperMaxima(rules)];
  const examOf = (component: Component) => externals?.find((one) => one.component === component);
  const components = has.map((component) => {
    const internal = internals?.[component] ?? 0;
    const [max, paper] = [externalMax[component], paperMax[component]];
    const exam = max > 0 ? examOf(component) : undefined;
    const absent = exam?.absent ?? false;
    const got = absent ? null : (exam?.marks ?? null);
    const external = got === null || paper === max ? got : (got * max) / paper;
    return {
      component,
      internal,
      internalMax: internalMax[component],
      external,
      externalMax: max,
      absent,
      marks: internal + (external ?? 0),
    };
  });
  const open = has.filter((component) => (internals?.[component] ?? null) === null);
  const below = components.flatMap((component) => belowLeast(component, rules));
  const kept = barred(course.credits, rules, internals);
  const examined = has.filter((component) => externalMax[component] > 0);
  const waited = kept ? [] : examined;
  const missing = [
    ...(course.locked ? [] : ['marks not locked yet']),
    ...open.map((component) => {
      const note = course.notes?.[component];
      return `${COMPONENT_WORD[component]} internal missing${note ? ` (${note})` : ''}`;
    }),
    ...(waited.length > 0 && !externals
      ? ['no end-semester marks']
      : waited.flatMap((component) => (examOf(component) ? [] : [`no ${COMPONENT_WORD[component]} external mark`]))),
    ...examined.flatMap((component) => {
      const [max, paper] = [examOf(component)?.max, paperMax[component]];
      return max === undefined || max === paper
        ? []
        : [`the ${COMPONENT_WORD[component]} exam was marked out of ${max}, and its marking policy says ${paper}`];
    }),
  ];
  const pct = coursePercentage(
    course.credits,
    Object.fromEntries(components.map((one) => [one.component, one.marks])),
    rules.rounding,
  );
  if (pct === null) missing.push('has no credits to grade');
  if (pct === null || missing.length > 0) return { ok: false, missing: missing.map((why) => `${code}: ${why}`) };
  if (!kept && components.some((one) => one.absent)) {
    const { absentGrade: grade, absentPoints: gradePoint } = grades;
    return { ok: true, row: { components, pct, grade, gradePoint, below: [] } };
  }
  const { grade, points } = gradeFor(below.length > 0 ? 0 : pct, grades.scale);
  return { ok: true, row: { components, pct, grade, gradePoint: points, below } };
}

// Credit-weighted grade points over every graded course, absent ones included, at 2 dp.
export function sgpa(rows: readonly { credits: Credits; gradePoint: number }[]): number | null {
  let weighted = 0;
  let credits = 0;
  for (const row of rows) {
    const total = creditTotal(row.credits);
    if (total === 0) continue;
    weighted += total * row.gradePoint;
    credits += total;
  }
  return credits === 0 ? null : roundHalfUp(weighted / credits, 2);
}

export type SheetResult =
  | {
      status: 'draft';
      rows: (GradeSheetRow & { courseCode: string; credits: Credits })[];
      credits: number;
      sgpa: number | null;
    }
  | { status: 'incomplete'; missing: string[] };

// The whole sheet: every credit course of the term graded, or the sheet is incomplete with every reason (at most 20).
export function gradeSheet(courses: readonly CourseMarks[]): SheetResult {
  const results = courses.map((course) => ({ course, result: gradeSheetRow(course) }));
  const missing = results.flatMap(({ result }) => (result.ok ? [] : result.missing));
  if (missing.length > 0) {
    return {
      status: 'incomplete',
      missing:
        missing.length > EXAM_LIMITS.missing
          ? [...missing.slice(0, EXAM_LIMITS.missing - 1), `and ${missing.length - EXAM_LIMITS.missing + 1} more`]
          : missing,
    };
  }
  const rows = results.flatMap(({ course, result }) =>
    result.ok ? [{ ...result.row, courseCode: course.courseCode, credits: course.credits }] : [],
  );
  return {
    status: 'draft',
    rows,
    credits: rows.reduce((sum, row) => sum + creditTotal(row.credits), 0),
    sgpa: courses.every((course) => course.rules?.grades.showSgpa) ? sgpa(rows) : null,
  };
}
