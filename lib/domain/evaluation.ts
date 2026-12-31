import { attendancePct } from '@/lib/domain/attendance';
import { componentsOf, type Credits } from '@/lib/domain/catalog';
import { paperOf, partsOf, reviewParts, type ClassPart } from '@/lib/domain/marking';
import { ceilTo, roundHalfUp } from '@/lib/domain/round';
import type { Component } from '@/lib/schemas/exams';
import type { MarkingRules, Rounding } from '@/lib/schemas/marking';

// M24 (UNI-02): a student's internal marks by the marking rules of their class. Every value is kept unrounded and shown
// at 2 decimals, but for a course's percentage.

export type ComponentMarks = Partial<Record<Component, number | null>>;

const ROUNDED: Record<Rounding, (value: number) => number> = {
  up: (value) => ceilTo(value, 0),
  nearest: (value) => roundHalfUp(value, 0),
  none: (value) => roundHalfUp(value, 2),
};
export const roundedBy = (rounding: Rounding, value: number): number => ROUNDED[rounding](value);

// Each component is marked out of 100, and the course's percentage is their mean weighted by credits, rounded once. Null
// when a component with credits has no mark yet, or for a course without credits.
export function coursePercentage(credits: Credits, marks: ComponentMarks, rounding: Rounding): number | null {
  let weighted = 0;
  let weight = 0;
  for (const component of componentsOf(credits)) {
    const mark = marks[component];
    if (mark === undefined || mark === null) return null;
    weighted += credits[component] * mark;
    weight += credits[component];
  }
  return weight === 0 ? null : roundedBy(rounding, weighted / weight);
}

// The first step, highest first, that the percentage reaches; below the last, nothing.
export function attendancePoints(pct: number, bands: readonly { minPct: number; marks: number }[]): number {
  return bands.find((band) => pct >= band.minPct)?.marks ?? 0;
}

type Result = { counted: number; maxMarks: number };

// Each test counts equally: the mean of its percentages, scaled to the part, or of a student's `best` ones alone. Null
// while none counts toward it.
export function partMarks(max: number, results: readonly Result[], best: number | null = null): number | null {
  if (results.length === 0) return null;
  const shares = results.map((result) => result.counted / result.maxMarks);
  const taken = best === null ? shares : shares.toSorted((a, b) => b - a).slice(0, best);
  return (max * taken.reduce((sum, one) => sum + one, 0)) / taken.length;
}

// Marks added up; null while any is missing.
export function addedUp(values: readonly (number | null | undefined)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null || value === undefined) return null;
    total += value;
  }
  return total;
}

// Marks by the key of their part.
export type PartValues = Partial<Record<string, number>>;

export type InternalMarksInput = {
  credits: Credits;
  rules: MarkingRules;
  // The student's counted score in each test with results that counts toward a part.
  counted: readonly (Result & { part: string })[];
  // Their finalized live classes.
  attendance: { attended: number; held: number };
  // What a teacher typed for them, in each component, and the averages of their project's reviews.
  entered: Partial<Record<Component, PartValues>>;
  reviewed: PartValues;
};

export type InternalMarks = {
  // `count`: how many tests, classes held or marks stand behind it.
  parts: { component: Component; key: string; marks: number | null; max: number; count: number }[];
  attendancePct: number | null;
  components: ComponentMarks;
  complete: boolean;
  internalPct: number | null;
};

function earned(part: ClassPart, input: InternalMarksInput): { marks: number | null; count: number } {
  const { attended, held } = input.attendance;
  if (part.source === 'assessments') {
    const results = input.counted.filter((result) => result.part === part.key);
    return { marks: partMarks(part.max, results, part.best), count: results.length };
  }
  if (part.source === 'attendance') {
    // The unrounded percentage decides the step; the one at 2 decimals is for showing.
    return { marks: held > 0 ? attendancePoints((100 * attended) / held, part.bands) : null, count: held };
  }
  const mark = (part.source === 'entered' ? input.entered[part.component] : input.reviewed)?.[part.key] ?? null;
  return { marks: mark, count: mark === null ? 0 : 1 };
}

export function computeInternalMarks(input: InternalMarksInput): InternalMarks {
  const { credits, rules, attendance } = input;
  const has = componentsOf(credits);
  const own = partsOf(rules, credits);
  const parts = own.map((part) => ({
    component: part.component,
    key: part.key,
    max: part.max,
    ...earned(part, input),
  }));
  const components: ComponentMarks = Object.fromEntries(
    has.map((component) => [
      component,
      addedUp(parts.filter((part) => part.component === component).map((part) => part.marks)),
    ]),
  );
  const total = addedUp(has.map((component) => components[component]));
  const complete = has.length > 0 && total !== null;
  const max = parts.reduce((sum, part) => sum + part.max, 0);
  return {
    parts,
    // Only where marks are given for it.
    attendancePct: own.some((part) => part.source === 'attendance')
      ? attendancePct(attendance.attended, attendance.held)
      : null,
    components,
    complete,
    internalPct: complete ? roundHalfUp((100 * total) / max, 2) : null,
  };
}

// One page of a grid of marks as it is posted: its parts, its students, and each student's marks part by part, null for a
// blank box.
type Grid = { 'part[]': readonly string[]; 'student[]': readonly string[]; 'mark[]': readonly (number | null)[] };

// What each student of the page has once it is saved: the marks they had, with that of each box in its place, or taken
// away where the box is blank. Refused: a page that shows other parts than the class has now, and a mark above what its
// part is out of, which is said at its `box`.
export function savedGrid(
  { 'part[]': keys, 'student[]': students, 'mark[]': marks }: Grid,
  parts: readonly Pick<ClassPart, 'key' | 'name' | 'max'>[],
  before: ReadonlyMap<string, PartValues>,
): { rows: { studentId: string; criteria: PartValues }[] } | { refused: string; box?: string } {
  const columns = keys.flatMap((key) => parts.find((part) => part.key === key) ?? []);
  if (
    columns.length === 0 ||
    columns.length !== keys.length ||
    new Set(keys).size !== keys.length ||
    new Set(students).size !== students.length ||
    marks.length !== students.length * keys.length
  ) {
    return { refused: 'This class’s marks have changed since you opened the page. Reload it and try again.' };
  }
  const rows = students.map((studentId, i) => ({
    studentId,
    typed: columns.map((part, n) => ({ ...part, mark: marks[i * columns.length + n] })),
  }));
  for (const { studentId, typed } of rows) {
    const over = typed.find(({ mark, max }) => mark !== null && mark > max);
    if (over) return { refused: `${over.name} is out of ${over.max}.`, box: `mark-${studentId}-${over.key}` };
  }
  return {
    rows: rows.map(({ studentId, typed }) => {
      const kept = Object.entries(before.get(studentId) ?? {}).filter(([key]) => !keys.includes(key));
      const given = typed.flatMap(({ key, mark }) => (mark === null ? [] : [[key, mark] as const]));
      return { studentId, criteria: Object.fromEntries([...kept, ...given]) };
    }),
  };
}

// A student's project marks from its reviews: for each part, the mean of the reviews that marked it. One that no review
// marked stays out, so their internal marks stay open.
export function reviewAverages(reviews: readonly PartValues[], keys: readonly string[]): PartValues {
  const averages: PartValues = {};
  for (const key of keys) {
    const marks = reviews.flatMap((review) => review[key] ?? []);
    if (marks.length > 0) averages[key] = marks.reduce((sum, mark) => sum + mark, 0) / marks.length;
  }
  return averages;
}

// What a class has already: the parts its tests count toward, what people gave each of its students, and what its exams
// were marked out of.
export type HeldMarks = {
  tests: readonly (string | null | undefined)[];
  given: readonly { entered: InternalMarksInput['entered']; reviews: readonly PartValues[] }[];
  exams: readonly { component: Component; max: number }[];
};

// What keeps a class from being marked by other rules than its own (`was`, null: it has none yet), as it would lose its
// place in them. `gone`: the parts with tests or marks that are not in them. `over`: those in which someone has more than
// they give. `exams`: marked out of another number than they say, 0 where they have no exam. `renamed`: its own are
// earlier ones of the same policy, so a part may be called something else by now, unless another part has its name.
export function inTheWay(
  held: HeldMarks,
  was: MarkingRules | null,
  now: MarkingRules,
  credits: Credits,
  renamed: boolean,
): {
  gone: string[];
  over: { name: string; max: number }[];
  exams: (HeldMarks['exams'][number] & { paper: number })[];
} {
  const own = was
    ? partsOf(was, credits)
    : reviewParts(null).map((part) => ({ ...part, component: 'project' as const, source: 'reviews' as const }));
  const named = (one: { name: string }, other: { name: string }) => one.name.toLowerCase() === other.name.toLowerCase();
  const used = own.flatMap((part) => {
    const { component, key, source } = part;
    const marks = held.given
      .flatMap(({ entered, reviews }) => (source === 'reviews' ? reviews : [entered[component] ?? {}]))
      .flatMap((one) => one[key] ?? []);
    if (source === 'assessments' ? !held.tests.includes(key) : marks.length === 0) return [];
    const beside = partsOf(now, credits).filter((one) => one.component === component);
    const same = (one: ClassPart) => named(one, part) || (renamed && !beside.some((other) => named(other, part)));
    const place = beside.find((one) => one.key === key && one.source === source && same(one));
    return [{ name: part.name, place, most: Math.max(0, ...marks) }];
  });
  return {
    gone: used.flatMap(({ name, place }) => (place ? [] : [name])),
    over: used.flatMap(({ place, most }) => (place && most > place.max ? [{ name: place.name, max: place.max }] : [])),
    exams: componentsOf(credits).flatMap((component) => {
      const paper = paperOf(now[component]);
      const other = held.exams.find((exam) => exam.component === component && exam.max !== paper);
      return other ? [{ ...other, paper }] : [];
    }),
  };
}
