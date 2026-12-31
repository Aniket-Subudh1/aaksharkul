import { z } from 'zod';
import { blankIsMissing, cell, isPartKey, MOST_ROWS, objectId, rowCount } from '@/lib/schemas/common';
import { COMPONENT_WORD, COMPONENTS, type Component } from '@/lib/schemas/exams';

// M24 (UNI-02, UNI-09): how a university marks. A policy says what each kind of teaching in a course is marked on, what a
// student must reach to pass, how the percentage is rounded and which grade it earns.

// `assessments`: the tests and assignments a teacher lets count toward it. `entered`: typed on the Marks tab.
// `attendance`: from the live classes, by bands. `reviews`: from a project's reviews.
export const PART_SOURCES = ['assessments', 'entered', 'attendance', 'reviews'] as const;
export type PartSource = (typeof PART_SOURCES)[number];
export const ROUNDINGS = ['up', 'nearest', 'none'] as const;
export type Rounding = (typeof ROUNDINGS)[number];
export const MARKING_LIMITS = { parts: 8, bands: 6, best: 10, grades: 12, policies: 50, named: 200 } as const;

// The key of a new part: "Mid-term I" is `midTermI`, whatever the part is called later.
export function partKey(name: string, taken: ReadonlySet<string>): string {
  const words = name
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  const joined = words
    .map((word, i) => (i === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()))
    .join('')
    .slice(0, 20);
  const key = isPartKey(joined) ? joined : 'part';
  let free = key;
  for (let n = 2; taken.has(free); n++) free = `${key}${n}`;
  return free;
}

const number = (words: string) => z.coerce.number({ error: words });
const upTo100 = number('Enter a number.').min(0, 'Use 0 to 100.').max(100, 'Use 0 to 100.');
const inHalves = upTo100.multipleOf(0.5, 'Use steps of 0.5.');
const share = number('Enter a percentage.').min(1, 'Use 1 to 100 %.').max(100, 'Use 1 to 100 %.');
const points = number('Points are a number.')
  .min(0, 'Use 0 to 10 points.')
  .max(10, 'Use 0 to 10 points.')
  .multipleOf(0.5, 'Use steps of 0.5.');
const word = (missing: string, max: number, long: string) => z.string(missing).trim().min(1, missing).max(max, long);
const gradeName = word('Give the grade a name.', 4, 'Keep it to 4 characters, like A+.');

const Part = z.object({
  // Made from the name when the part is added and never changed: tests and typed marks are kept under it.
  key: z.string().refine(isPartKey),
  name: word('Give the part a name.', 40, 'Keep the name to 40 characters.'),
  max: inHalves,
  source: z.enum(PART_SOURCES, 'Choose where its marks come from.'),
  // How many of a student's best results count (`assessments`); null: all of them.
  best: number('Enter a number.')
    .int('Use a whole number.')
    .min(1, `Use 1 to ${MARKING_LIMITS.best}.`)
    .max(MARKING_LIMITS.best, `Use 1 to ${MARKING_LIMITS.best}.`)
    .nullable()
    .default(null),
  // `attendance`: at least so many per cent of the classes give so many marks, the highest first; below the last, none.
  bands: z
    .array(z.object({ minPct: share, marks: upTo100.multipleOf(0.25, 'Use steps of 0.25.') }))
    .max(MARKING_LIMITS.bands, `Use at most ${MARKING_LIMITS.bands} steps.`)
    .default([]),
});
export type MarkingPart = z.infer<typeof Part>;

// The least a student needs to pass, each a percentage of its own maximum; null: none asked for.
const Pass = z.object({
  internal: share.nullable().default(null),
  exam: share.nullable().default(null),
  together: share.nullable().default(null),
});

const Kind = z.object({
  parts: z
    .array(Part)
    .min(1, 'Add at least one part.')
    .max(MARKING_LIMITS.parts, `Use at most ${MARKING_LIMITS.parts} parts.`),
  // What the end-of-course exam counts for, or the examiner's marks; 0: there is none.
  externalMax: inHalves,
  // What its paper is marked out of, where that is another number (one of 100 marks that counts 60); null: the same.
  paperMax: number('Enter a number.')
    .int('Use a whole number.')
    .min(1, 'Use 1 to 500.')
    .max(500, 'Use 1 to 500.')
    .nullable()
    .default(null),
  pass: Pass.default({ internal: null, exam: null, together: null }),
});
export type MarkingKind = z.infer<typeof Kind>;

const Grades = z.object({
  scale: z
    .array(
      z.object({
        grade: gradeName,
        minPct: number('Each “from %” is a number.').min(0, 'Use 0 to 100 %.').max(100, 'Use 0 to 100 %.'),
        points,
      }),
    )
    .min(2, 'Keep at least two grades.')
    .max(MARKING_LIMITS.grades, `Use at most ${MARKING_LIMITS.grades} grades.`),
  absentGrade: gradeName,
  absentPoints: points,
  // A form's check box says it in words.
  showSgpa: z.preprocess((value) => (value === 'yes' ? true : value === 'no' ? false : value), z.boolean()),
});

// As they are kept. A policy from before M24 may have a part of 0 marks, which `MarkingRules` no longer takes.
export const KeptRules = z.object({
  theory: Kind,
  practice: Kind,
  project: Kind,
  rounding: z.enum(ROUNDINGS, 'Choose how the percentage is rounded.'),
  grades: Grades,
});
export type MarkingRules = z.infer<typeof KeptRules>;

// What the boxes of a policy have to do with one another; each issue lies at the box that must change.
function checkRules(rules: MarkingRules, ctx: z.RefinementCtx): void {
  const fail = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  const keys = new Set<string>();
  for (const kind of COMPONENTS) {
    const { parts, externalMax, paperMax, pass } = rules[kind];
    const names = new Set<string>();
    parts.forEach((part, i) => {
      const at = [kind, 'parts', i];
      if (keys.has(part.key)) fail([...at, 'key'], 'Two parts cannot have the same key.');
      keys.add(part.key);
      const name = part.name.toLowerCase();
      if (names.has(name)) fail([...at, 'name'], `${part.name} is on a row above already.`);
      names.add(name);
      if (part.max === 0) fail([...at, 'max'], 'Give it marks, or take the part away.');
      if (part.source === 'reviews' && kind !== 'project') {
        fail([...at, 'source'], 'Only a project is marked by its reviews.');
      }
      if (part.source === 'attendance' && parts.findIndex((one) => one.source === 'attendance') < i) {
        fail([...at, 'source'], 'Attendance is on a row above already.');
      }
      if (part.best !== null && part.source !== 'assessments') {
        fail([...at, 'best'], 'Only a part made of tests can count the best of them.');
      }
      if (part.source !== 'attendance') {
        if (part.bands.length > 0) fail([...at, 'bands'], 'Only attendance has steps.');
        return;
      }
      if (part.bands.length === 0) fail([...at, 'bands'], 'Say what attendance gives which marks.');
      part.bands.forEach((band, n) => {
        const above = part.bands[n - 1];
        if (band.marks > part.max) fail([...at, 'bands', n, 'marks'], `At most ${part.max}, the marks of this part.`);
        else if (above && band.marks > above.marks) {
          fail([...at, 'bands', n, 'marks'], `At most ${above.marks}, which ${above.minPct} % gives.`);
        }
        if (above && band.minPct >= above.minPct) {
          fail([...at, 'bands', n, 'minPct'], `Another step starts at ${above.minPct} % already.`);
        }
      });
    });
    const total = parts.reduce((sum, part) => sum + part.max, 0) + externalMax;
    if (total !== 100) {
      const what = externalMax > 0 ? 'parts and the exam' : 'parts';
      fail([kind, 'externalMax'], `The ${COMPONENT_WORD[kind]} ${what} add up to ${total}; they must add up to 100.`);
    }
    if (externalMax === 0) {
      if (paperMax !== null) fail([kind, 'paperMax'], 'There is no exam, so it has no paper.');
      if (pass.exam !== null) fail([kind, 'pass', 'exam'], 'There is no exam, so nothing can be asked for in it.');
      if (pass.internal !== null) fail([kind, 'pass', 'internal'], 'There is no exam: say the least in all instead.');
    }
  }
  const { scale } = rules.grades;
  scale.forEach((one, i) => {
    const at = ['grades', 'scale', i];
    const above = scale[i - 1];
    if (scale.findIndex((other) => other.grade === one.grade) < i) fail([...at, 'grade'], 'Use each grade once.');
    if (!above) return;
    if (one.minPct >= above.minPct) fail([...at, 'minPct'], `${above.grade} starts at ${above.minPct} % already.`);
    if (one.points > above.points) fail([...at, 'points'], `At most ${above.points}, the points of ${above.grade}.`);
  });
  const last = ['grades', 'scale', scale.length - 1];
  if (scale.at(-1)?.minPct !== 0) fail([...last, 'minPct'], 'The lowest grade starts at 0 %, so every mark gets one.');
  const asks = COMPONENTS.some((kind) => Object.values(rules[kind].pass).some((least) => least !== null));
  if (asks && scale.at(-1)?.points !== 0) {
    fail([...last, 'points'], 'It is the grade of whoever does not pass, so it earns 0 points.');
  }
}

// As they are saved.
export const MarkingRules = KeptRules.superRefine(checkRules);

const kind = (key: string, name: string, max: number, source: PartSource): MarkingKind => ({
  parts: [{ key, name, max, source, best: null, bands: [] }],
  externalMax: 100 - max,
  paperMax: null,
  pass: { internal: null, exam: 35, together: null },
});

// What a new university starts from and checks before its first class (D38). No regulator sets one: the exam's 35 % is what
// most rule books ask for, and the grades are the UGC's.
export const FIRST_RULES: MarkingRules = {
  theory: kind('internal', 'Internal assessment', 40, 'assessments'),
  practice: kind('lab', 'Lab work', 50, 'entered'),
  project: kind('projectWork', 'Project work', 50, 'entered'),
  rounding: 'nearest',
  grades: {
    scale: [
      { grade: 'O', minPct: 90, points: 10 },
      { grade: 'A+', minPct: 80, points: 9 },
      { grade: 'A', minPct: 70, points: 8 },
      { grade: 'B+', minPct: 60, points: 7 },
      { grade: 'B', minPct: 50, points: 6 },
      { grade: 'C', minPct: 45, points: 5 },
      { grade: 'P', minPct: 40, points: 4 },
      { grade: 'F', minPct: 0, points: 0 },
    ],
    absentGrade: 'Ab',
    absentPoints: 0,
    showSgpa: true,
  },
};

// --- The form of a policy ---

// The box each value of the rules is typed in, in the shape of the rules: a box a fact, numbered by its row
// (`theoryMax_2`). A list nobody filled in asks for its first row.
type Boxes = string | Boxes[] | { [key: string]: Boxes };
type Raw = Record<string, unknown>;

// A check box posts `no` from the hidden field before it, and `yes` after it when ticked.
const typed = (raw: Raw, box: string) => String([raw[box]].flat().at(-1) ?? '').trim();

// The rows that hold something, as they were typed, or by the percentage in the box `from`, the highest first: one that
// belongs above the others may have been added under them.
function rowsWith(raw: Raw, count: string, boxes: readonly string[], from?: string): number[] {
  const posted = rowCount(10 * MOST_ROWS).safeParse(raw[count]).data ?? 0;
  const filled = Array.from({ length: posted }, (_, i) => i).filter((i) => boxes.some((box) => cell(raw, box, i)));
  if (filled.length === 0) return [0];
  const starts = (i: number) => (from && Number(cell(raw, from, i))) || 0;
  return filled.toSorted((a, b) => starts(b) - starts(a));
}

function kindBoxes(raw: Raw, kind: Component) {
  const steps = rowsWith(raw, `${kind}Steps`, [`${kind}StepPct`, `${kind}StepMarks`], `${kind}StepPct`);
  return {
    parts: rowsWith(raw, `${kind}Rows`, [`${kind}Name`, `${kind}Max`]).map((i) => {
      const source = cell(raw, `${kind}Source`, i);
      return {
        name: `${kind}Name_${i}`,
        key: `${kind}Key_${i}`,
        max: `${kind}Max_${i}`,
        source: `${kind}Source_${i}`,
        ...(source === 'assessments' && { best: `${kind}Best_${i}` }),
        ...(source === 'attendance' && {
          bands: steps.map((n) => ({ minPct: `${kind}StepPct_${n}`, marks: `${kind}StepMarks_${n}` })),
        }),
      };
    }),
    externalMax: `${kind}Exam`,
    paperMax: `${kind}Paper`,
    pass: { internal: `${kind}LeastInternal`, exam: `${kind}LeastExam`, together: `${kind}LeastTogether` },
  };
}

// What stands in the boxes; an empty one is not filled in.
const valuesIn = (raw: Raw, boxes: Boxes): unknown =>
  typeof boxes === 'string'
    ? typed(raw, boxes) || undefined
    : Array.isArray(boxes)
      ? boxes.map((one) => valuesIn(raw, one))
      : Object.fromEntries(Object.entries(boxes).map(([key, one]) => [key, valuesIn(raw, one)]));

// The box a mistake is said at: the one its path leads to, or the first of those below it.
function boxAt(boxes: Boxes, [head, ...rest]: readonly PropertyKey[]): string {
  if (typeof boxes === 'string') return boxes;
  const inside = Object.entries(boxes);
  const [, next] = inside.find(([key]) => key === String(head)) ?? inside[0];
  return boxAt(next, rest);
}

// The rules, and the box that says where the marks of each part come from.
function readRules(
  raw: Raw,
  ctx: z.RefinementCtx,
): { rules: MarkingRules; sourceBoxes: Record<string, string> } | null {
  const kinds = {
    theory: kindBoxes(raw, 'theory'),
    practice: kindBoxes(raw, 'practice'),
    project: kindBoxes(raw, 'project'),
  };
  const boxes = {
    ...kinds,
    rounding: 'rounding',
    grades: {
      scale: rowsWith(raw, 'grades', ['grade', 'gradeFrom', 'gradePoints'], 'gradeFrom').map((i) => ({
        grade: `grade_${i}`,
        minPct: `gradeFrom_${i}`,
        points: `gradePoints_${i}`,
      })),
      absentGrade: 'absentGrade',
      absentPoints: 'absentPoints',
      showSgpa: 'showSgpa',
    },
  };
  // A part that was there keeps its key, whatever it is called now; a new one gets its own.
  const parts = COMPONENTS.flatMap((kind) => kinds[kind].parts);
  const taken = new Set(parts.map((part) => typed(raw, part.key)));
  const keyed = { ...raw };
  for (const part of parts.filter((one) => !typed(raw, one.key))) {
    const key = partKey(typed(raw, part.name), taken);
    taken.add(key);
    keyed[part.key] = key;
  }
  const read = MarkingRules.safeParse(valuesIn(keyed, boxes));
  if (read.success) {
    const sourceBoxes = Object.fromEntries(parts.map((part) => [typed(keyed, part.key), part.source]));
    return { rules: read.data, sourceBoxes };
  }
  for (const { path, message } of read.error.issues) {
    ctx.addIssue({ code: 'custom', path: [boxAt(boxes, path)], message });
  }
  return null;
}

const some = (what: string) =>
  z.preprocess(
    (value) => value ?? [],
    z.array(objectId).max(MARKING_LIMITS.named, `Choose up to ${MARKING_LIMITS.named} ${what}.`),
  );
const YEAR = 'Choose a year.';

// Whom a policy is for. `updatedAt` is when the one that was open had last been changed, so that nobody saves over what
// someone else has changed since.
const PolicyHead = z.object({
  policyId: blankIsMissing(objectId),
  updatedAt: blankIsMissing(z.string()),
  name: word('Give the policy a name.', 60, 'Keep the name to 60 characters.'),
  fromYear: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.coerce.number(YEAR).int(YEAR).min(2000, YEAR).max(2100, YEAR).nullable().default(null),
  ),
  'programIds[]': some('programmes'),
  'courseIds[]': some('courses'),
});

export const SaveMarkingPolicy = z.looseObject({}).transform((raw, ctx) => {
  const head = PolicyHead.safeParse(raw);
  for (const { path, message } of head.error?.issues ?? []) {
    ctx.addIssue({ code: 'custom', path: path.slice(0, 1), message });
  }
  const read = readRules(raw, ctx);
  if (!head.success || !read) return z.NEVER;
  const { 'programIds[]': programIds, 'courseIds[]': courseIds, ...rest } = head.data;
  return { ...rest, programIds: [...new Set(programIds)], courseIds: [...new Set(courseIds)], ...read };
});
export const MarkingPolicyRef = z.object({ policyId: objectId });
export const GiveMarkingPolicy = z.object({ policyId: objectId, termId: objectId });
