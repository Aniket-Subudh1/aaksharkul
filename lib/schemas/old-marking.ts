import { z } from 'zod';

// M24 (§13): the marking policy and the grades as the release before keeps them, one of each for a whole workspace. Read
// by `scripts/migrate-m24.ts` alone, and gone with it.

// Marks in half steps; the evaluation policy's cross-field rules are below.
const marks = (fallback: number) =>
  z.coerce
    .number({ error: 'Enter a number.' })
    .min(0, 'Use 0 to 100.')
    .max(100, 'Use 0 to 100.')
    .multipleOf(0.5, 'Use steps of 0.5.')
    .default(fallback);

const share = z.coerce
  .number({ error: 'Enter a percentage.' })
  .min(1, 'Use a percentage from 1 to 100.')
  .max(100, 'Use a percentage from 1 to 100.');
const percent = (fallback: number) => share.default(fallback);

// A check box posts `no` from the hidden field before it, and `yes` after it when ticked; a stored value is the boolean.
const ticked = (fallback: boolean) =>
  z
    .preprocess((value) => (Array.isArray(value) ? value.includes('yes') : value === 'no' ? false : value), z.boolean())
    .default(fallback);

// (M08): UGC CBCS letter grades (Q-40). The form's
// table posts the scale as lines of `grade | from % | points`; a stored value is the parsed list.
const SCALE = [
  { grade: 'O', minPct: 90, points: 10 },
  { grade: 'A+', minPct: 80, points: 9 },
  { grade: 'A', minPct: 70, points: 8 },
  { grade: 'B+', minPct: 60, points: 7 },
  { grade: 'B', minPct: 50, points: 6 },
  { grade: 'C', minPct: 45, points: 5 },
  { grade: 'P', minPct: 40, points: 4 },
  { grade: 'F', minPct: 0, points: 0 },
];
const scaleLines = (value: unknown) =>
  typeof value !== 'string'
    ? value
    : value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [grade = '', minPct = '', points = ''] = line.split('|').map((part) => part.trim());
          return { grade, minPct, points };
        });
const gradePoints = z.coerce
  .number({ error: 'Points are a number.' })
  .min(0, 'Use 0 to 10 points.')
  .max(10, 'Use 0 to 10 points.')
  .multipleOf(0.5, 'Use steps of 0.5.');

export const OldPolicy = z
  .object({
    theoryMidTerm1: marks(15),
    theoryMidTerm2: marks(15),
    theoryAssignment: marks(5),
    theoryAttendance: marks(5),
    theoryEndSem: marks(60),
    band1Pct: percent(90),
    band1Marks: marks(5),
    band2Pct: percent(85),
    band2Marks: marks(4),
    band3Pct: percent(80),
    band3Marks: marks(3),
    band4Pct: percent(75),
    band4Marks: marks(2),
    practiceConcept: marks(5),
    practicePlanning: marks(10),
    practiceResult: marks(10),
    practiceRecord: marks(10),
    practiceConduct: marks(5),
    practiceViva: marks(10),
    projectRelevance: marks(5),
    projectLiterature: marks(5),
    projectMethodology: marks(10),
    projectAnalysis: marks(10),
    projectInterpretation: marks(10),
    projectReport: marks(10),
    projectExtRelevance: marks(10),
    projectExtReport: marks(20),
    projectExtDefence: marks(20),
  })
  .superRefine((p, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    const theory = p.theoryMidTerm1 + p.theoryMidTerm2 + p.theoryAssignment + p.theoryAttendance + p.theoryEndSem;
    if (theory !== 100) fail('theoryEndSem', `The theory parts add up to ${theory}; they must add up to 100.`);
    const bands = [
      [p.band1Pct, p.band1Marks],
      [p.band2Pct, p.band2Marks],
      [p.band3Pct, p.band3Marks],
      [p.band4Pct, p.band4Marks],
    ];
    bands.forEach(([pct, points], i) => {
      if (points > p.theoryAttendance) {
        fail(`band${i + 1}Marks`, `At most ${p.theoryAttendance}, the attendance part of theory.`);
      }
      if (i === 0) return;
      const [abovePct, abovePoints] = bands[i - 1];
      if (pct >= abovePct) fail(`band${i + 1}Pct`, `Use less than ${abovePct} %, the band above.`);
      if (points > abovePoints) fail(`band${i + 1}Marks`, `Use at most ${abovePoints}, the marks of the band above.`);
    });
    const practice =
      p.practiceConcept + p.practicePlanning + p.practiceResult + p.practiceRecord + p.practiceConduct + p.practiceViva;
    if (practice !== 50) {
      fail(
        'practiceViva',
        `The practice rubric adds up to ${practice}; it must add up to 50 (the examiner marks the other 50).`,
      );
    }
    const project =
      p.projectRelevance +
      p.projectLiterature +
      p.projectMethodology +
      p.projectAnalysis +
      p.projectInterpretation +
      p.projectReport +
      p.projectExtRelevance +
      p.projectExtReport +
      p.projectExtDefence;
    if (project !== 100)
      fail('projectExtDefence', `The project rubrics add up to ${project}; they must add up to 100.`);
  });
export type OldPolicy = z.infer<typeof OldPolicy>;

export const OldGrades = z.object({
  scale: z
    .preprocess(
      scaleLines,
      z
        .array(
          z.object({
            grade: z.string().min(1, 'Give each grade a name.').max(4, 'Keep each grade to 4 characters, like A+.'),
            minPct: z.coerce
              .number({ error: 'Each “from %” is a number.' })
              .min(0, 'Use 0 to 100 %.')
              .max(100, 'Use 0 to 100 %.'),
            points: gradePoints,
          }),
        )
        .min(2, 'Keep at least two grades.')
        .max(12, 'Use at most 12 grades.')
        .superRefine((scale, ctx) => {
          const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
          if (new Set(scale.map((g) => g.grade)).size !== scale.length) fail('Use each grade once.');
          scale.forEach((g, i) => {
            const above = scale[i - 1];
            if (above && g.minPct >= above.minPct)
              fail(`${g.grade} must start below ${above.grade}'s ${above.minPct} %.`);
            if (above && g.points > above.points) fail(`${g.grade} cannot earn more points than ${above.grade}.`);
          });
          if (scale.at(-1)?.minPct !== 0) fail('The last grade must start at 0 %, so every mark gets a grade.');
        }),
    )
    .default(SCALE),
  absentGrade: z
    .string()
    .trim()
    .min(1, 'Give the grade a name.')
    .max(4, 'Keep it to 4 characters, like Ab.')
    .default('Ab'),
  absentPoints: gradePoints.default(0),
  showSgpa: ticked(true),
});
export type OldGrades = z.infer<typeof OldGrades>;
