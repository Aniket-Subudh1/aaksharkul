// M20b (TST-07): a test series is a set of standalone tests on a timetable, with one summary of results.
export const SERIES_STATUSES = ['draft', 'published'] as const;
export type SeriesStatus = (typeof SERIES_STATUSES)[number];

export const SERIES_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  line: 200,
  tests: 200,
  // The percentages of the last tests a student took, kept for their own line.
  recent: 5,
} as const;
