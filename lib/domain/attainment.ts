import type { Credits } from '@/lib/domain/catalog';
import type { External } from '@/lib/domain/grades';
import { byOutcomeCode } from '@/lib/domain/outcomes';
import { breakdown } from '@/lib/domain/results';
import { roundHalfUp } from '@/lib/domain/round';
import { COMPONENTS } from '@/lib/schemas/exams';
import type { SettingsValue } from '@/lib/schemas/settings';

// (M09): CO, PO and PSO attainment. Pure: the job gathers the marks and stores what these return.

type Settings = SettingsValue<'attainment'>;
// A question as one student met it: the outcomes it carries, what it was out of and what they scored (negative
// marks count 0, as `breakdown` adds them).
export type AssessedItem = { coIds: readonly string[]; maxMarks: number; marks: number };
// A student's end-semester result: `externalPct`'s answer, or null without a usable row.
export type SeeResult = number | 'absent' | null;

const WARNINGS_MAX = 50;
// Shares are compared at 6 places, so a share that is exactly the target in decimal reaches it in binary too.
const reaches = (pct: number, target: number) => roundHalfUp(pct, 6) >= target;

export function level(pct: number, s: Pick<Settings, 'level3Pct' | 'level2Pct' | 'level1Pct'>): 0 | 1 | 2 | 3 {
  return reaches(pct, s.level3Pct) ? 3 : reaches(pct, s.level2Pct) ? 2 : reaches(pct, s.level1Pct) ? 1 : 0;
}

// M09 decision 1: the external % weighted by credits over the components the course has, unrounded, as the course
// percentage is weighted. AB in any part is `absent`; a row missing a part the course has is null.
export function externalPct(credits: Credits, externals: readonly External[]): number | 'absent' | null {
  const parts = COMPONENTS.filter((c) => credits[c] > 0);
  const rows = parts.map((c) => externals.find((e) => e.component === c));
  if (rows.some((row) => row?.absent)) return 'absent';
  let weighted = 0;
  let weight = 0;
  for (const [i, row] of rows.entries()) {
    if (!row || row.marks === null || row.max <= 0) return null;
    weighted += credits[parts[i]] * ((100 * row.marks) / row.max);
    weight += credits[parts[i]];
  }
  return weight === 0 ? null : weighted / weight;
}

// A-179: what a missed assessment counts toward, at 0 marks — each fixed question, and each draw with an outcome
// filter as one question of count × marks each toward every outcome in the filter. A draw without a filter adds
// nothing.
export function missedItems(assessment: {
  items: readonly { coIds: readonly string[]; maxMarks: number }[];
  draws: readonly { coIds: readonly string[]; count: number; marksEach: number }[];
}): AssessedItem[] {
  return [
    ...assessment.items.map((item) => ({ coIds: item.coIds, maxMarks: item.maxMarks, marks: 0 })),
    ...assessment.draws
      .filter((draw) => draw.coIds.length > 0)
      .map((draw) => ({ coIds: draw.coIds, maxMarks: draw.count * draw.marksEach, marks: 0 })),
  ];
}

// What a class says of one course outcome in its survey, 0 to 3 each: the mean; null when nobody said anything.
export const coIndirect = (ratings: readonly number[]): number | null =>
  ratings.length > 0 ? roundHalfUp(ratings.reduce((sum, one) => sum + one, 0) / ratings.length, 2) : null;

// What a programme outcome gets from the course outcomes linked to it: the mean of their values by the links’ levels,
// over those that have one.
function through(
  cells: readonly { coId: string; outcome: string; level: number }[],
  code: string,
  values: ReadonlyMap<string, number | null>,
): number | null {
  let sum = 0;
  let weight = 0;
  for (const cell of cells) {
    const value = cell.outcome === code ? values.get(cell.coId) : null;
    if (value === null || value === undefined) continue;
    sum += value * cell.level;
    weight += cell.level;
  }
  return weight > 0 ? roundHalfUp(sum / weight, 2) : null;
}

// Marks and the survey together, by the share of the marks. Without answers the marks stand alone, and it says so.
export function overallOf(
  direct: number | null,
  indirect: number | null,
  directPct: number,
): { overall: number | null; directOnly: boolean } {
  if (direct === null) return { overall: null, directOnly: false };
  if (indirect === null) return { overall: roundHalfUp(direct, 2), directOnly: true };
  return { overall: roundHalfUp((directPct * direct + (100 - directPct) * indirect) / 100, 2), directOnly: false };
}

export type CoAttainment = {
  coId: string;
  code: string;
  statement: string;
  cie: { assessed: number; attained: number; pct: number; level: number } | null;
  value: number | null;
  met: boolean | null;
  indirect: number | null;
};
export type OfferingAttainment = {
  cos: CoAttainment[];
  see: { considered: number; attained: number; pct: number; level: number; withoutMarks: number } | null;
  // By the marks, and by what the class said in its survey.
  outcomes: { code: string; value: number | null; indirect: number | null }[];
  warnings: string[];
};

// Each CO's CIE over the students assessed on it, the course's one SEE, their weighted value, and the value through the map
// of each outcome it names. The map's cells name COs by id.
export function computeOfferingAttainment(input: {
  cos: readonly { id: string; code: string; statement: string }[];
  cells: readonly { coId: string; outcome: string; level: number }[];
  // What the class said of each CO (`coIndirect`); one that is not there has no answers.
  indirect?: ReadonlyMap<string, number | null>;
  students: readonly { items: readonly AssessedItem[]; see: SeeResult }[];
  // False: no exam is held for the course, so nobody's marks of one are missed.
  exam?: boolean;
  settings: Settings;
}): OfferingAttainment {
  const { settings: s, exam = true, indirect = new Map<string, number | null>() } = input;
  const perStudent = input.students.map((student) =>
    breakdown(student.items.map((item) => ({ groups: item.coIds, maxMarks: item.maxMarks, marks: item.marks }))),
  );
  const warnings: string[] = [];

  const considered = input.students.filter((st) => st.see !== null);
  const seeAttained = considered.filter((st) => typeof st.see === 'number' && reaches(st.see, s.targetPct)).length;
  const seePct = considered.length > 0 ? (100 * seeAttained) / considered.length : null;
  const see =
    seePct === null
      ? null
      : {
          considered: considered.length,
          attained: seeAttained,
          pct: roundHalfUp(seePct, 2),
          level: level(seePct, s),
          withoutMarks: input.students.length - considered.length,
        };
  if (exam && !see && input.students.length > 0) {
    warnings.push('No exam marks yet: each level is from the tests alone.');
  } else if (see && see.withoutMarks > 0) {
    warnings.push(
      `${see.withoutMarks} student${see.withoutMarks === 1 ? ' has' : 's have'} no exam marks and ${see.withoutMarks === 1 ? 'is' : 'are'} left out of the exam’s part.`,
    );
  }

  const cos = input.cos.map((co): CoAttainment => {
    const about = { coId: co.id, code: co.code, statement: co.statement, indirect: indirect.get(co.id) ?? null };
    let assessed = 0;
    let attained = 0;
    for (const sums of perStudent) {
      const sum = sums.get(co.id);
      if (!sum || sum.maxMarks <= 0) continue;
      assessed += 1;
      if (reaches((100 * sum.marks) / sum.maxMarks, s.targetPct)) attained += 1;
    }
    if (assessed === 0) {
      warnings.push(`No published test asks ${co.code}, so it has no level.`);
      return { ...about, cie: null, value: null, met: null };
    }
    const pct = (100 * attained) / assessed;
    const cieLevel = level(pct, s);
    const value = see ? roundHalfUp((s.internalPct * cieLevel + (100 - s.internalPct) * see.level) / 100, 2) : cieLevel;
    return {
      ...about,
      cie: { assessed, attained, pct: roundHalfUp(pct, 2), level: cieLevel },
      value,
      met: value >= s.defaultTargetLevel,
    };
  });

  const direct = new Map(cos.map((co) => [co.coId, co.value]));
  const said = new Map(cos.map((co) => [co.coId, co.indirect]));
  const outcomes = [...new Set(input.cells.map((cell) => cell.outcome))].sort(byOutcomeCode).map((code) => ({
    code,
    value: through(input.cells, code, direct),
    indirect: through(input.cells, code, said),
  }));
  return { cos, see, outcomes, warnings: warnings.slice(0, WARNINGS_MAX) };
}

export type OutcomeValue = {
  code: string;
  direct: number | null;
  indirect: number | null;
  overall: number | null;
  directOnly: boolean;
};

// What the maps link to and the programme does not have: it counts for nothing there, and is said.
export function strayLinks(
  records: readonly { courseId: string; cells: readonly { coId: string; outcome: string }[] }[],
  outcomeCodes: readonly string[],
): string[] {
  const links = new Set(
    records.flatMap(({ courseId, cells }) =>
      cells.flatMap(({ coId, outcome }) => (outcomeCodes.includes(outcome) ? [] : [`${outcome}:${courseId}:${coId}`])),
    ),
  );
  return [...Map.groupBy(links, (link) => link.split(':')[0])]
    .sort(([a], [b]) => byOutcomeCode(a, b))
    .map(
      ([code, { length }]) =>
        `${length} ${length === 1 ? 'link goes' : 'links go'} to ${code}, which this programme does not have.`,
    );
}

// A programme's attainment from its courses' records, for each of its outcomes. A course taught in several sections is
// one course, the mean of its sections' values (A-182); the programme's is the mean of the courses', rounded once.
export function computeProgramAttainment(
  records: readonly {
    courseId: string;
    outcomes: readonly { code: string; value: number | null; indirect: number | null }[];
    cells: readonly { coId: string; outcome: string }[];
  }[],
  outcomeCodes: readonly string[],
  directPct: number,
): {
  courses: { courseId: string; outcomes: OutcomeValue[] }[];
  outcomes: OutcomeValue[];
  warnings: string[];
} {
  const mean = (values: readonly (number | null | undefined)[]) => {
    const known = values.filter((value) => typeof value === 'number');
    return known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : null;
  };
  const rounded = (value: number | null) => (value === null ? null : roundHalfUp(value, 2));
  const valueOf = (code: string, direct: number | null, indirect: number | null): OutcomeValue => ({
    code,
    direct: rounded(direct),
    indirect: rounded(indirect),
    ...overallOf(direct, indirect, directPct),
  });
  const courses = [...Map.groupBy(records, (record) => record.courseId)].map(([courseId, sections]) => ({
    courseId,
    means: outcomeCodes.map((code) => {
      const theirs = sections.map((section) => section.outcomes.find((one) => one.code === code));
      return {
        code,
        direct: mean(theirs.map((one) => one?.value)),
        indirect: mean(theirs.map((one) => one?.indirect)),
      };
    }),
  }));

  return {
    courses: courses.map(({ courseId, means }) => ({
      courseId,
      outcomes: means.map(({ code, direct, indirect }) => valueOf(code, direct, indirect)),
    })),
    outcomes: outcomeCodes.map((code, i) =>
      valueOf(code, mean(courses.map((c) => c.means[i].direct)), mean(courses.map((c) => c.means[i].indirect))),
    ),
    warnings: strayLinks(records, outcomeCodes),
  };
}
