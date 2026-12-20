import { takersOf } from '@/lib/data/members';
import { countedAttempt } from '@/lib/domain/attempts';
import { seriesFigures, seriesStandings } from '@/lib/domain/series';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { SeriesResult } from '@/lib/models/series-result';
import { Submission } from '@/lib/models/submission';
import { TestSeries } from '@/lib/models/test-series';
import type { SeriesSummaryJob } from '@/lib/schemas/jobs';
import { SERIES_MODES } from '@/lib/schemas/series';

// `compute/seriesSummary` (M20b, TST-07): every student's standing in a published series, from its tests whose
// results are out (lib/domain/series.ts). A row for everyone the series is given to, written 1,000 at a time; the
// rows of people it is no longer given to, and every row of a series that is gone or has nothing released, are
// deleted. The figures of the whole series go on the series. Run again, it writes the same rows.
export async function seriesSummary({ seriesId }: SeriesSummaryJob, now: Date): Promise<void> {
  const series = await TestSeries.findById(seriesId, { testIds: 1, givenTo: 1, status: 1 }).lean();
  if (!series || series.status !== 'published') {
    await SeriesResult.deleteMany({ seriesId });
    if (series) await TestSeries.updateOne({ _id: series._id }, { $set: { figures: null } });
    return;
  }
  const tests = await Assessment.find(
    { _id: { $in: series.testIds }, offeringId: null, status: 'results_published', mode: { $in: SERIES_MODES } },
    { maxMarks: 1, attemptPolicy: 1 },
  )
    .sort({ opensAt: 1, _id: 1 })
    .lean();
  const taken = new Map<string, { testId: string; total: number; percentile: number | null }[]>();
  if (tests.length > 0) {
    for await (const ids of takersOf(series.givenTo, { seriesId: series._id })) {
      for (const id of ids) taken.set(String(id), []);
    }
  }
  for (const test of tests) {
    const attempts = Submission.find(
      { assessmentId: test._id, status: 'graded' },
      { studentId: 1, attemptNo: 1, status: 1, total: 1, percentile: 1 },
    )
      .lean()
      .cursor();
    const byStudent = new Map<
      string,
      { attemptNo: number; status: string; total?: number | null; percentile?: number | null }[]
    >();
    for await (const attempt of attempts) {
      const studentId = String(attempt.studentId);
      if (!taken.has(studentId)) continue;
      byStudent.set(studentId, [...(byStudent.get(studentId) ?? []), attempt]);
    }
    for (const [studentId, mine] of byStudent) {
      const counted = countedAttempt(mine, test.attemptPolicy);
      if (counted) {
        taken
          .get(studentId)
          ?.push({ testId: String(test._id), total: counted.total, percentile: counted.percentile ?? null });
      }
    }
  }
  const rows = [
    ...seriesStandings(
      tests.map((test) => ({ id: String(test._id), maxMarks: test.maxMarks })),
      [...taken].map(([id, mine]) => ({ id, taken: mine })),
    ),
  ];
  for (let at = 0; at < rows.length; at += 1_000) {
    await SeriesResult.bulkWrite(
      rows.slice(at, at + 1_000).map(([studentId, row]) => ({
        updateOne: {
          filter: { seriesId: series._id, studentId },
          update: { $set: { ...row, computedAt: now } },
          upsert: true,
        },
      })),
    );
  }
  await SeriesResult.deleteMany({ seriesId: series._id, computedAt: { $ne: now } });
  await TestSeries.updateOne(
    { _id: series._id },
    { $set: { figures: tests.length > 0 ? { ...seriesFigures(rows.map(([, row]) => row)), computedAt: now } : null } },
  );
  log.info('series summary', { seriesId, released: tests.length, students: rows.length });
}
