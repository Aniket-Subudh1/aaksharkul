import { attendancePct } from '@/lib/domain/attendance';
import type { Credits } from '@/lib/domain/catalog';
import {
  addedUp,
  attendancePoints,
  coursePercentage,
  partMarks,
  type ComponentMarks,
  type PartValues,
} from '@/lib/domain/evaluation';
import { gradeFor, type External } from '@/lib/domain/grades';
import { roundHalfUp } from '@/lib/domain/round';
import { COMPONENTS } from '@/lib/schemas/exams';
import type { MarkingKind, MarkingRules, PartSource } from '@/lib/schemas/marking';
import type { OldGrades, OldPolicy } from '@/lib/schemas/old-marking';

// M24 (§13): the marking policy of the release before in the new shape, and that release's own arithmetic, which every
// class's marks are worked out with once more before anything moves. For `scripts/migrate-m24.ts` alone, and gone with it.

const THEORY = [
  ['midTerm1', 'theoryMidTerm1', 'Mid-term I'],
  ['midTerm2', 'theoryMidTerm2', 'Mid-term II'],
  ['assignment', 'theoryAssignment', 'Assignment'],
  ['attendance', 'theoryAttendance', 'Attendance'],
] as const;
const PRACTICE = [
  ['practiceConcept', 'Concept'],
  ['practicePlanning', 'Planning and execution'],
  ['practiceResult', 'Result and interpretation'],
  ['practiceRecord', 'Record'],
  ['practiceConduct', 'Conduct'],
  ['practiceViva', 'Viva'],
] as const;
const PROJECT = [
  ['projectRelevance', 'Relevance'],
  ['projectLiterature', 'Literature'],
  ['projectMethodology', 'Methodology'],
  ['projectAnalysis', 'Analysis and results'],
  ['projectInterpretation', 'Interpretation'],
  ['projectReport', 'Report'],
] as const;
export const OLD_REVIEW_KEYS = PROJECT.map(([key]) => key);

const bandsOf = (policy: OldPolicy) =>
  ([1, 2, 3, 4] as const).map((n) => ({ minPct: policy[`band${n}Pct`], marks: policy[`band${n}Marks`] }));
const oldExternals = (policy: OldPolicy) => ({
  theory: policy.theoryEndSem,
  practice: 100 - rubricMax(policy, PRACTICE),
  project: policy.projectExtRelevance + policy.projectExtReport + policy.projectExtDefence,
});
type Rubric = typeof PRACTICE | typeof PROJECT;
const rubricMax = (policy: OldPolicy, rubric: Rubric) => rubric.reduce((sum, [key]) => sum + policy[key], 0);

// The same parts under the same keys, so what tests and typed marks are kept under still holds. No least marks: whoever
// passed then passes now.
export function rulesFrom(policy: OldPolicy, grades: OldGrades): MarkingRules {
  const none = { internal: null, exam: null, together: null };
  const externals = oldExternals(policy);
  const rubric = (of: Rubric, source: PartSource) =>
    of.map(([key, name]) => ({ key, name, max: policy[key], source, best: null, bands: [] }));
  const theory: MarkingKind['parts'] = THEORY.map(([key, field, name]) =>
    key === 'attendance'
      ? { key, name, max: policy[field], source: 'attendance', best: null, bands: bandsOf(policy) }
      : { key, name, max: policy[field], source: 'assessments', best: null, bands: [] },
  );
  return {
    theory: { parts: theory, externalMax: externals.theory, paperMax: null, pass: none },
    practice: { parts: rubric(PRACTICE, 'entered'), externalMax: externals.practice, paperMax: null, pass: none },
    project: { parts: rubric(PROJECT, 'reviews'), externalMax: externals.project, paperMax: null, pass: none },
    rounding: 'up',
    grades,
  };
}

export type OldMarks = {
  parts: { key: string; marks: number | null; max: number; count: number }[];
  attendancePct: number | null;
  components: ComponentMarks;
  complete: boolean;
  internalPct: number | null;
};

export function oldInternalMarks(input: {
  credits: Credits;
  policy: OldPolicy;
  counted: readonly { part: string; counted: number; maxMarks: number }[];
  attendance: { attended: number; held: number };
  rubrics: { practice: PartValues; project: PartValues };
}): OldMarks {
  const { credits, policy, counted, attendance } = input;
  const parts: OldMarks['parts'] = [];
  const components: ComponentMarks = {};
  let max = 0;
  if (credits.theory > 0) {
    for (const [key, field] of THEORY) {
      const partMax = policy[field];
      if (key === 'attendance') {
        const { attended, held } = attendance;
        const marks = held > 0 ? attendancePoints((100 * attended) / held, bandsOf(policy)) : null;
        parts.push({ key, max: partMax, count: held, marks });
      } else {
        const results = counted.filter((result) => result.part === key);
        parts.push({ key, max: partMax, count: results.length, marks: partMarks(partMax, results) });
      }
      max += partMax;
    }
    components.theory = addedUp(parts.map((part) => part.marks));
  }
  for (const [component, rubric] of [
    ['practice', PRACTICE],
    ['project', PROJECT],
  ] as const) {
    if (credits[component] === 0) continue;
    components[component] = addedUp(rubric.map(([key]) => input.rubrics[component][key]));
    max += rubricMax(policy, rubric);
  }
  const values = Object.values(components);
  const complete = values.length > 0 && values.every((value) => value !== null && value !== undefined);
  const total = addedUp(values);
  const internalPct = complete && total !== null && max > 0 ? roundHalfUp((100 * total) / max, 2) : null;
  return {
    parts,
    attendancePct: credits.theory > 0 ? attendancePct(attendance.attended, attendance.held) : null,
    components,
    complete,
    internalPct,
  };
}

// The course on a grade sheet, once nothing of it is missing.
export function oldGrade(
  credits: Credits,
  internals: ComponentMarks,
  externals: readonly External[],
  grades: OldGrades,
): { pct: number | null; grade: string; gradePoint: number } | null {
  const has = COMPONENTS.filter((component) => credits[component] > 0);
  const marked = has.map((component) => ({
    component,
    internal: internals[component],
    external: externals.find((one) => one.component === component),
  }));
  if (marked.some(({ internal, external }) => internal === null || internal === undefined || !external)) return null;
  const marks = Object.fromEntries(
    marked.map(({ component, internal, external }) => [
      component,
      (internal ?? 0) + (external?.absent ? 0 : (external?.marks ?? 0)),
    ]),
  );
  const pct = coursePercentage(credits, marks, 'up');
  if (pct === null) return null;
  if (marked.some(({ external }) => external?.absent)) {
    return { pct, grade: grades.absentGrade, gradePoint: grades.absentPoints };
  }
  const { grade, points } = gradeFor(pct, grades.scale);
  return { pct, grade, gradePoint: points };
}
