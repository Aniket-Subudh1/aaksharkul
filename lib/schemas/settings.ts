import { z } from 'zod';
import { RUNNER_LANGUAGES } from './runner';
import { SURVEY_LIMITS } from './surveys';

const share = z.coerce
  .number({ error: 'Enter a percentage.' })
  .min(1, 'Use a percentage from 1 to 100.')
  .max(100, 'Use a percentage from 1 to 100.');
const percent = (fallback: number) => share.default(fallback);

// M09: a level threshold may be 0 (level 1 for any share); the target is 1–100 (`percent`).
const levelPct = (fallback: number) =>
  z.coerce
    .number({ error: 'Enter a percentage.' })
    .min(0, 'Use a percentage from 0 to 100.')
    .max(100, 'Use a percentage from 0 to 100.')
    .default(fallback);
export const whole = (fallback: number, min: number, max: number, unit: string) =>
  z.coerce
    .number({ error: `Enter a number of ${unit}.` })
    .int(`Use whole ${unit}.`)
    .min(min, `Use ${min} to ${max} ${unit}.`)
    .max(max, `Use ${min} to ${max} ${unit}.`)
    .default(fallback);
// A check box posts `no` from the hidden field before it, and `yes` after it when ticked; a stored value is the boolean.
const ticked = (fallback: boolean) =>
  z
    .preprocess((value) => (Array.isArray(value) ? value.includes('yes') : value === 'no' ? false : value), z.boolean())
    .default(fallback);
const weight = (fallback: number) =>
  z.coerce
    .number({ error: 'Enter a weight.' })
    .min(0, 'Use a weight from 0 to 1.')
    .max(1, 'Use a weight from 0 to 1.')
    .multipleOf(0.05, 'Use steps of 0.05.')
    .default(fallback);

// M20d: the languages offered, out of the runner's six. A form posts the ticked boxes, and an empty value with them
// so that none ticked is read as none; a value stored before M20d was a list of `{ key, label, runnerId }` for
// Judge0, of which the keys the runner has are kept.
const offeredKeys = (value: unknown) =>
  (typeof value === 'string' ? [value] : Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
    const key = typeof entry === 'string' ? entry : z.object({ key: z.string() }).safeParse(entry).data?.key;
    return key ? [key] : [];
  });

// The settings registry. Each later milestone adds its key here and its section on /settings.
// A missing document means the defaults; `getSettings(key)` returns `schema.parse(stored ?? {})`.
export const SETTINGS = {
  lessons: {
    // Q-17: 90 % is the proposed threshold until the client confirms it.
    schema: z.object({ completePct: percent(90) }),
    label: 'Lessons',
    description: 'When a video counts as watched, for a student’s progress.',
    fieldHelp: {
      completePct:
        'A video is complete once a student has watched this share of it. Each second counts once, so replaying a part does not add to it. Documents and links are complete when the student marks them done.',
    },
  },
  video: {
    // M22 (VID-01, VID-05).
    schema: z.object({ devicesAtOnce: whole(2, 1, 5, 'devices'), hd: ticked(false) }),
    label: 'Video',
    description: 'How the videos of your courses play for students.',
    fieldHelp: {
      devicesAtOnce:
        'How many phones or computers can play this workspace’s videos at the same time for one student. When they start one more, the one they started first stops.',
      hd: 'A sharper picture for board work and small text. Students use about twice the data when they choose it. Videos already uploaded are made again in the background and keep playing meanwhile.',
    },
  },
  attendance: {
    // Q-17: 75 % is the proposed threshold until the client confirms it.
    schema: z.object({ liveThresholdPct: percent(75) }),
    label: 'Live classes',
    description: 'When a student counts as present in a live class.',
    fieldHelp: {
      liveThresholdPct:
        'A student is present when they were in the class for at least this share of the time from its start to its end. Time in two tabs at once counts once. A teacher can still change any student by hand.',
    },
  },
  attendanceRule: {
    // M24 (UNI-05): no regulation gives every university one share, so there is none until it sets its own.
    schema: z.object({
      minPct: z.preprocess((value) => (value === '' ? null : value), share.nullable()).default(null),
    }),
    label: 'Attendance rule',
    description: 'The least attendance a student needs in the live classes of a course.',
    fieldHelp: {
      minPct:
        'A student below it is shown as short of attendance, to their teacher and to themselves. It changes no mark. Leave it empty for no minimum.',
    },
  },
  codeRunner: {
    schema: z.object({
      languages: z
        .preprocess(
          (value) => (value === undefined ? undefined : offeredKeys(value)),
          z
            .array(z.string())
            .transform((keys) => RUNNER_LANGUAGES.filter((key) => keys.includes(key)))
            .refine((keys) => keys.length > 0, 'Keep at least one language.'),
        )
        .default([...RUNNER_LANGUAGES]),
      runCooldownSec: z.coerce
        .number({ error: 'Enter a number of seconds.' })
        .int('Use whole seconds.')
        .min(1, 'Use 1 to 60 seconds.')
        .max(60, 'Use 1 to 60 seconds.')
        .default(3),
    }),
    label: 'Coding',
    description: 'The languages coding questions can use, and how often a student may run their code.',
    fieldHelp: {
      languages:
        'A coding question can offer the languages ticked here. Untick one only when no running test uses it. SQL is SQLite’s.',
      runCooldownSec:
        'The wait between two runs by the same student. Each question also has its own limit on runs; there are at most 200 runs an hour.',
    },
  },
  proctoring: {
    // Q-24: 90 days is the proposed period until the client confirms it.
    schema: z.object({
      snapshotRetentionDays: z.coerce
        .number({ error: 'Enter a number of days.' })
        .int('Use whole days.')
        .min(7, 'Keep them at least 7 days.')
        .max(365, 'Keep them at most 365 days.')
        .default(90),
    }),
    label: 'Proctoring',
    description: 'How long the camera’s pictures of a watched test are kept.',
    fieldHelp: {
      snapshotRetentionDays:
        'The camera’s pictures are deleted this many days after a test’s results are published. Until then only the test’s teachers and owners see them; the student in them never does.',
    },
  },
  ceTrend: {
    // M06: proposed values; the client has not set them.
    schema: z
      .object({
        window: z.coerce
          .number({ error: 'Enter a number of results.' })
          .int('Use a whole number.')
          .min(3, 'Use 3 to 12 results.')
          .max(12, 'Use 3 to 12 results.')
          .default(6),
        minPoints: z.coerce
          .number({ error: 'Enter a number of results.' })
          .int('Use a whole number.')
          .min(2, 'Use at least 2 results.')
          .max(12, 'Use at most 12 results.')
          .default(3),
        slopeThreshold: z.coerce
          .number({ error: 'Enter a number of points.' })
          .min(0.5, 'Use 0.5 to 20 points.')
          .max(20, 'Use 0.5 to 20 points.')
          .multipleOf(0.5, 'Use steps of 0.5.')
          .default(2),
      })
      .refine((v) => v.minPoints <= v.window, {
        path: ['minPoints'],
        message: 'Use at most the number of results looked at.',
      }),
    label: 'Marks trend',
    description: 'When a student’s marks count as rising, dropping or steady.',
    fieldHelp: {
      window: 'How many of the latest published results are looked at, oldest first.',
      minPoints: 'With fewer published results than this, the trend says "Too few results".',
      slopeThreshold:
        'How many percentage points a result must gain or lose on average, from one to the next, to count as rising or dropping.',
    },
  },
  projects: {
    // M07: proposed values for the commit metrics; the client has not set them. The stock commit messages are
    // chips the form posts separated by commas (new lines work too); a stored value is the list.
    schema: z.object({
      lastMinuteHours: z.coerce
        .number({ error: 'Enter a number of hours.' })
        .int('Use whole hours.')
        .min(1, 'Use 1 to 168 hours.')
        .max(168, 'Use 1 to 168 hours.')
        .default(48),
      hugeCommitLines: z.coerce
        .number({ error: 'Enter a number of lines.' })
        .int('Use whole lines.')
        .min(100, 'Use 100 to 100,000 lines.')
        .max(100_000, 'Use 100 to 100,000 lines.')
        .default(1000),
      messageStopWords: z
        .preprocess(
          (value) =>
            typeof value === 'string'
              ? value
                  .split(/[\n,]/)
                  .map((word) => word.trim().toLowerCase())
                  .filter(Boolean)
              : value,
          z.array(z.string().max(40, 'Keep each one to 40 characters.')).max(50, 'Use at most 50.'),
        )
        .default(['update', 'fix', 'changes', 'commit', 'wip', 'test', 'minor', 'asdf', '.']),
    }),
    label: 'Projects',
    description: 'How a project’s work on GitHub is read for the score suggested while marking a review.',
    fieldHelp: {
      lastMinuteHours: 'Commits this many hours before a project is due count as last-minute.',
      hugeCommitLines: 'A commit that adds and removes more lines than this together is flagged as huge.',
      messageStopWords:
        'A message that is one of these, or shorter than 10 characters, does not count as a good message.',
    },
  },
  attainment: {
    // M09: the team's proposed values until the client confirms the formula (Q-07).
    schema: z
      .object({
        targetPct: percent(60),
        level3Pct: levelPct(70),
        level2Pct: levelPct(60),
        level1Pct: levelPct(50),
        cieWeight: weight(0.5),
        seeWeight: weight(0.5),
        defaultTargetLevel: z.coerce
          .number({ error: 'Enter a level.' })
          .min(0, 'Use a level from 0 to 3.')
          .max(3, 'Use a level from 0 to 3.')
          .multipleOf(0.1, 'Use steps of 0.1.')
          .default(2),
        // UNI-04: a programme outcome by the marks (direct); the rest is what the students say in their survey (indirect).
        directPct: z.coerce
          .number({ error: 'Enter a percentage.' })
          .min(0, 'Use 0 to 100 %.')
          .max(100, 'Use 0 to 100 %.')
          .multipleOf(5, 'Use steps of 5 %.')
          .default(80),
        surveyDays: whole(14, 1, SURVEY_LIMITS.days, 'days'),
      })
      .superRefine((a, ctx) => {
        const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
        if (a.level3Pct <= a.level2Pct) fail('level2Pct', `Use less than ${a.level3Pct} %, the level 3 threshold.`);
        if (a.level2Pct <= a.level1Pct) fail('level1Pct', `Use less than ${a.level2Pct} %, the level 2 threshold.`);
        // Steps of 0.05 add up exactly in hundredths.
        if (Math.round(100 * (a.cieWeight + a.seeWeight)) !== 100) {
          fail(
            'seeWeight',
            `The weights add up to ${Math.round(100 * (a.cieWeight + a.seeWeight)) / 100}; they must add up to 1.`,
          );
        }
      }),
    label: 'Outcomes',
    description: 'When a course’s outcomes, and then a programme’s, count as reached from the marks.',
    fieldHelp: {
      targetPct:
        'A student attains a course outcome when their marks on the questions tagged with it reach this share, and attains the end-semester part when their external marks do.',
      level3Pct: 'The share of students who attain an outcome that makes it level 3.',
      level2Pct: 'The share that makes it level 2; below this but at least the next, level 1.',
      level1Pct: 'The share that makes it level 1; below it, level 0.',
      cieWeight: 'How much the internal (continuous) assessments count in an outcome’s value.',
      seeWeight: 'How much the end-semester exam counts; the two weights add up to 1.',
      defaultTargetLevel: 'The value every course outcome is meant to reach; a course outcome at or above it is met.',
      directPct:
        'The rest is what students say in the survey at the end of a course. Without answers, marks count alone.',
      surveyDays: 'The day a new survey closes. Whoever opens one can choose another.',
    },
  },
  engagement: {
    // M10: the team's proposed values until the client confirms what engagement must mean (Q-26).
    schema: z
      .object({
        windowDays: whole(28, 7, 90, 'days'),
        attendanceWeight: whole(30, 0, 100, 'points'),
        videoWeight: whole(20, 0, 100, 'points'),
        timelinessWeight: whole(25, 0, 100, 'points'),
        practiceWeight: whole(15, 0, 100, 'points'),
        activityWeight: whole(10, 0, 100, 'points'),
        highBand: whole(70, 1, 100, 'points'),
        mediumBand: whole(40, 1, 100, 'points'),
        trendDelta: whole(10, 1, 50, 'points'),
      })
      .superRefine((e, ctx) => {
        const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
        if (e.attendanceWeight + e.videoWeight + e.timelinessWeight + e.practiceWeight + e.activityWeight === 0) {
          fail('activityWeight', 'Give at least one signal a weight.');
        }
        if (e.mediumBand >= e.highBand) fail('mediumBand', `Use less than ${e.highBand}, where high starts.`);
      }),
    label: 'Engagement',
    description: 'How each student’s engagement is worked out every night for their teachers.',
    fieldHelp: {
      windowDays: 'The score looks at this many days up to today; the trend compares it with the same number before.',
      attendanceWeight: 'Live classes attended out of those held in the window.',
      videoWeight: 'Share of every published video watched, since the course began.',
      timelinessWeight: 'Assessments handed in on time out of those that closed in the window.',
      practiceWeight: 'Quiz attempts and code runs, against the class’s most active students.',
      activityWeight: 'Days with any study, against the class’s most active students.',
      highBand: 'A score from this is high.',
      mediumBand: 'A score from this, below high, is medium; below it is low.',
      trendDelta:
        'How many points the score must gain or lose against the window before to count as rising or falling.',
    },
  },
} as const;

export const settingsKey = z.enum([
  'lessons',
  'video',
  'attendance',
  'attendanceRule',
  'codeRunner',
  'proctoring',
  'ceTrend',
  'projects',
  'attainment',
  'engagement',
]);
export type SettingsKey = z.infer<typeof settingsKey>;
export type SettingsValue<K extends SettingsKey> = z.infer<(typeof SETTINGS)[K]['schema']>;
