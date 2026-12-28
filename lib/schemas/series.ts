import { z } from 'zod';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import { objectId } from '@/lib/schemas/common';
import { ids, pasted, TEST_LIMITS } from '@/lib/schemas/tests';

// M20b (TST-07): a test series is a set of standalone tests on a timetable, with one summary of results.
export const SERIES_STATUSES = ['draft', 'published'] as const;
export type SeriesStatus = (typeof SERIES_STATUSES)[number];

// The tests that count in a series' summary; a quiz or an assignment in it is practice.
export const SERIES_MODES = ['written_test', 'coding_test', 'lab_test'] as const;

export const SERIES_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  line: 200,
  tests: 200,
  // A series' timetable, and one student's tests, a page.
  page: 50,
  // The percentages of the last tests a student took, kept for their own line.
  recent: 5,
} as const;

// A new series is its name; the line for the students is added on its page.
export const SaveSeries = z.object({
  seriesId: z.preprocess((value) => (value === '' ? undefined : value), objectId.optional()),
  title: z
    .string()
    .trim()
    .min(SERIES_LIMITS.titleMin, `Use at least ${SERIES_LIMITS.titleMin} characters.`)
    .max(SERIES_LIMITS.titleMax, `Use at most ${SERIES_LIMITS.titleMax} characters.`),
  line: z.string().trim().max(SERIES_LIMITS.line, `Use at most ${SERIES_LIMITS.line} characters.`).default(''),
});

export const SeriesRef = z.object({ seriesId: objectId });

// The tests ticked in **Add tests**.
export const AddToSeries = z.object({
  seriesId: objectId,
  'testIds[]': ids(SERIES_LIMITS.tests, `A series holds at most ${SERIES_LIMITS.tests} tests.`).pipe(
    z.array(objectId).min(1, 'Tick a test.'),
  ),
});
export const TakeFromSeries = z.object({ seriesId: objectId, testId: objectId });

// Every student of the workspace, or the groups and people chosen; with nothing chosen, nobody yet.
export const SERIES_GIVEN_TO = ['everyone', 'chosen'] as const;
export const GiveSeries = z.object({
  seriesId: objectId,
  to: z.enum(SERIES_GIVEN_TO, 'Choose who takes it.'),
  'groupIds[]': ids(ASSESSMENT_LIMITS.givenGroups, `Choose at most ${ASSESSMENT_LIMITS.givenGroups} groups.`),
  'batchIds[]': ids(ASSESSMENT_LIMITS.givenBatches, `Choose at most ${ASSESSMENT_LIMITS.givenBatches}.`),
  'userIds[]': ids(TEST_LIMITS.named, `Choose at most ${TEST_LIMITS.named} people, or use a group.`),
  names: pasted(TEST_LIMITS.named),
});
