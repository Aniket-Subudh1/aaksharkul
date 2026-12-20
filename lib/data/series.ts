import 'server-only';
import { notFound } from 'next/navigation';
import { Types, type QueryFilter } from 'mongoose';
import { reachedBy, requireSeries, seriesAccess } from '@/lib/auth/access';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { stateOf, type DisplayState } from '@/lib/data/assessments';
import { escapeRegex } from '@/lib/data/courses';
import { db } from '@/lib/db';
import { countedAttempt } from '@/lib/domain/attempts';
import { pctOf, type SeriesFigures, type SeriesStanding } from '@/lib/domain/series';
import { contactOf } from '@/lib/domain/student-id';
import { Assessment } from '@/lib/models/assessment';
import { Membership } from '@/lib/models/membership';
import { SeriesResult, type SeriesResultDoc } from '@/lib/models/series-result';
import { Submission } from '@/lib/models/submission';
import { NO_ID } from '@/lib/models/tenant';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries, type TestSeriesDoc } from '@/lib/models/test-series';
import type { AssessmentMode } from '@/lib/schemas/assessment';
import { pageSize } from '@/lib/schemas/common';
import { SERIES_LIMITS, SERIES_MODES, type SeriesStatus } from '@/lib/schemas/series';

// M20b (TST-07): test series. Whoever made a series, or holds `tests.manage`, manages it; a published one is read by
// those it is given to, who find the timetable and their own standing and nobody else's (`seriesAccess`).

// The most grants and matching people looked at.
const CAP = 1_000;

const standingOf = (row: SeriesResultDoc): SeriesStanding => ({
  released: row.released,
  taken: row.taken,
  scored: row.scored,
  maxMarks: row.maxMarks,
  overallPct: row.overallPct,
  averagePct: row.averagePct ?? null,
  bestPct: row.bestPct ?? null,
  averagePercentile: row.averagePercentile ?? null,
  recent: row.recent,
  rank: row.rank ?? null,
  of: row.of,
});

export type SeriesSummary = {
  id: string;
  title: string;
  line: string;
  status: SeriesStatus;
  tests: number;
  // The test of it that opens next, or is open now.
  next: { id: string; title: string; opensAt: Date; closesAt: Date } | null;
};

export type SeriesList =
  | {
      view: 'own';
      canCreate: boolean;
      rows: (SeriesSummary & { yours: boolean; everyone: boolean; groups: number })[];
      total: number;
    }
  | { view: 'take'; canCreate: boolean; rows: (SeriesSummary & { mine: SeriesStanding | null })[]; total: number };

// The Series tab. Staff see the series they made, and with `tests.manage` every one, drafts first. Everyone else, and
// staff who ask, see the published series given to them, the newest first, each with their own standing.
export async function listSeries(view: 'own' | 'take', page: number): Promise<SeriesList> {
  const viewer = await requireViewer('member');
  await requireModule('tests');
  const canCreate = viewer.permissions.has('tests.create');
  const canManageAll = viewer.permissions.has('tests.manage');
  await db();
  const own = view === 'own' && (canCreate || canManageAll);
  let query: QueryFilter<TestSeriesDoc>;
  if (own) query = canManageAll ? {} : { createdBy: new Types.ObjectId(viewer.staffId) };
  else {
    const groups = (viewer.membership?.groupIds ?? []).map((id) => new Types.ObjectId(id));
    const grants = await TestGrant.find({ userId: viewer.id, seriesId: { $gt: NO_ID } }, { seriesId: 1 })
      .sort({ grantedAt: -1 })
      .limit(CAP)
      .lean();
    query = {
      status: 'published',
      $or: [
        { _id: { $in: grants.flatMap((g) => g.seriesId ?? []) } },
        ...(reachedBy(viewer, { everyone: true }) ? [{ 'givenTo.everyone': true }] : []),
        ...(groups.length > 0 ? [{ 'givenTo.groupIds': { $in: groups } }] : []),
      ],
    };
  }
  const [docs, total] = await Promise.all([
    TestSeries.find(query, { title: 1, line: 1, status: 1, testIds: 1, givenTo: 1, createdBy: 1 })
      .sort(own ? { status: 1, _id: -1 } : { _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    TestSeries.countDocuments(query),
  ]);
  // The tests of this page's series that are not drafts, by their dates: ten series of at most 200.
  const [ready, lines] = await Promise.all([
    Assessment.find(
      { _id: { $in: docs.flatMap((d) => d.testIds) }, offeringId: null, status: { $ne: 'draft' } },
      { title: 1, opensAt: 1, closesAt: 1 },
    )
      .sort({ opensAt: 1, _id: 1 })
      .lean(),
    own ? [] : SeriesResult.find({ seriesId: { $in: docs.map((d) => d._id) }, studentId: viewer.id }).lean(),
  ]);
  const now = new Date();
  const summary = (doc: (typeof docs)[number]): SeriesSummary => {
    const shown = ready.filter((test) => doc.testIds.some((id) => id.equals(test._id)));
    const next = shown.find((test) => test.closesAt > now);
    return {
      id: String(doc._id),
      title: doc.title,
      line: doc.line ?? '',
      status: doc.status,
      // Whoever manages it counts its drafts too; a student counts what they can see.
      tests: own ? doc.testIds.length : shown.length,
      next: next ? { id: String(next._id), title: next.title, opensAt: next.opensAt, closesAt: next.closesAt } : null,
    };
  };
  if (own) {
    return {
      view: 'own',
      canCreate,
      total,
      rows: docs.map((doc) => ({
        ...summary(doc),
        yours: String(doc.createdBy) === viewer.staffId,
        everyone: Boolean(doc.givenTo?.everyone),
        groups: doc.givenTo?.groupIds?.length ?? 0,
      })),
    };
  }
  const lineOf = new Map(lines.map((row) => [String(row.seriesId), standingOf(row)]));
  return {
    view: 'take',
    canCreate,
    total,
    rows: docs.map((doc) => ({ ...summary(doc), mine: lineOf.get(String(doc._id)) ?? null })),
  };
}

export type SeriesTest = {
  id: string;
  title: string;
  mode: AssessmentMode;
  opensAt: Date;
  closesAt: Date;
  durationMin: number | null;
  maxMarks: number;
  state: DisplayState;
  // Whether it counts in the summary: a quiz or an assignment in a series is practice.
  counts: boolean;
  // Someone taking the series: their counted marks in it once its results are out; null before, or if they took none.
  mark: number | null;
};

export type SeriesPage = {
  view: 'manage' | 'take';
  id: string;
  title: string;
  line: string;
  status: SeriesStatus;
  // In the order of their dates, fifty a page. Someone taking the series sees no draft.
  tests: { rows: SeriesTest[]; total: number };
  // Someone taking it: their standing, null until a result is out.
  mine: SeriesStanding | null;
  // Whoever manages it: the whole series after the last test whose results are out; null before.
  figures: (SeriesFigures & { after: string; computedAt: Date }) | null;
};

// A series' page: its name and its timetable, and the standing of the viewer or of everyone.
export async function getSeries(seriesId: string, page: number): Promise<SeriesPage> {
  const viewer = await requireViewer('member');
  const view = await seriesAccess(viewer, seriesId);
  const take = view === 'take';
  const series = await TestSeries.findById(seriesId, { title: 1, line: 1, status: 1, testIds: 1, figures: 1 }).lean();
  if (!series) notFound();
  const query = {
    _id: { $in: series.testIds },
    offeringId: null,
    ...(take ? { status: { $ne: 'draft' as const } } : {}),
  };
  const [tests, total, mine, last] = await Promise.all([
    Assessment.find(query, {
      title: 1,
      mode: 1,
      opensAt: 1,
      closesAt: 1,
      lateUntil: 1,
      durationMin: 1,
      maxMarks: 1,
      status: 1,
      attemptPolicy: 1,
    })
      .sort({ opensAt: 1, _id: 1 })
      .skip((page - 1) * SERIES_LIMITS.page)
      .limit(SERIES_LIMITS.page)
      .lean(),
    Assessment.countDocuments(query),
    take ? SeriesResult.findOne({ seriesId: series._id, studentId: viewer.id }).lean() : null,
    !take && series.figures
      ? Assessment.findOne(released(series.testIds), { title: 1 }).sort({ opensAt: -1, _id: -1 }).lean()
      : null,
  ]);
  const out = tests.filter((test) => test.status === 'results_published');
  const attempts =
    take && out.length > 0
      ? await Submission.find(
          { assessmentId: { $in: out.map((test) => test._id) }, studentId: viewer.id, status: 'graded' },
          { assessmentId: 1, attemptNo: 1, status: 1, total: 1 },
        ).lean()
      : [];
  const byTest = Map.groupBy(attempts, (attempt) => String(attempt.assessmentId));
  const now = new Date();
  const figures = series.figures;
  return {
    view,
    id: String(series._id),
    title: series.title,
    line: series.line ?? '',
    status: series.status,
    tests: {
      total,
      rows: tests.map((test) => ({
        id: String(test._id),
        title: test.title,
        mode: test.mode,
        opensAt: test.opensAt,
        closesAt: test.closesAt,
        durationMin: test.durationMin ?? null,
        maxMarks: test.maxMarks,
        state: stateOf(test, now),
        counts: SERIES_MODES.some((mode) => mode === test.mode),
        mark: countedAttempt(byTest.get(String(test._id)) ?? [], test.attemptPolicy)?.total ?? null,
      })),
    },
    mine: mine ? standingOf(mine) : null,
    figures:
      figures && last
        ? {
            took: figures.took,
            none: figures.none,
            averagePct: figures.averagePct ?? null,
            bestPct: figures.bestPct ?? null,
            computedAt: figures.computedAt,
            after: last.title,
          }
        : null,
  };
}

// The tests a series counts once their results are out.
const released = (testIds: readonly Types.ObjectId[]) => ({
  _id: { $in: testIds },
  offeringId: null,
  status: 'results_published' as const,
  mode: { $in: SERIES_MODES },
});

// What **Add tests** offers: the standalone tests not yet in the series that the viewer runs (any, with
// `tests.manage`), the latest first; `addToSeries` checks the same.
export async function testsToAdd(
  seriesId: string,
  filter: { q?: string; page: number },
): Promise<{ rows: { id: string; title: string; opensAt: Date }[]; total: number }> {
  const viewer = await requireViewer('member');
  await requireSeries(viewer, seriesId);
  const series = await TestSeries.findById(seriesId, { testIds: 1 }).lean();
  if (!series) notFound();
  const q = filter.q?.trim();
  const query = {
    offeringId: null,
    _id: { $nin: series.testIds },
    ...(viewer.permissions.has('tests.manage') ? {} : { ownerIds: new Types.ObjectId(viewer.staffId) }),
    ...(q ? { title: { $regex: escapeRegex(q), $options: 'i' } } : {}),
  };
  const [tests, total] = await Promise.all([
    Assessment.find(query, { title: 1, opensAt: 1 })
      .sort({ opensAt: -1, _id: -1 })
      .skip((filter.page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Assessment.countDocuments(query),
  ]);
  return { rows: tests.map((test) => ({ id: String(test._id), title: test.title, opensAt: test.opensAt })), total };
}

export type SeriesStudent = {
  name: string;
  contact: string;
  // Null until a test's results are out, and for someone the series is not given to.
  line: SeriesStanding | null;
  // The tests whose results are out, the latest first, fifty a page; `total` null where the student took none.
  tests: {
    rows: {
      id: string;
      title: string;
      closesAt: Date;
      maxMarks: number;
      total: number | null;
      pct: number | null;
      rank: number | null;
      percentile: number | null;
    }[];
    total: number;
  };
};

// One student's standing in a series and their marks in its released tests: for whoever manages it, the side panel of
// a row of its results; for a student who takes it (`of` null), their own, under My results.
export async function studentSeriesResult(seriesId: string, of: string | null, page: number): Promise<SeriesStudent> {
  const viewer = await requireViewer('member');
  if (of === null) await seriesAccess(viewer, seriesId);
  else await requireSeries(viewer, seriesId);
  const studentId = of ?? viewer.id;
  if (!Types.ObjectId.isValid(studentId)) notFound();
  const [series, person] = await Promise.all([
    TestSeries.findById(seriesId, { testIds: 1 }).lean(),
    Membership.findOne({ userId: studentId }, { name: 1, email: 1, loginId: 1 }).lean(),
  ]);
  if (!series || !person) notFound();
  const [line, tests, total] = await Promise.all([
    SeriesResult.findOne({ seriesId: series._id, studentId }).lean(),
    Assessment.find(released(series.testIds), { title: 1, closesAt: 1, maxMarks: 1, attemptPolicy: 1 })
      .sort({ opensAt: -1, _id: -1 })
      .skip((page - 1) * SERIES_LIMITS.page)
      .limit(SERIES_LIMITS.page)
      .lean(),
    Assessment.countDocuments(released(series.testIds)),
  ]);
  const attempts = await Submission.find(
    { assessmentId: { $in: tests.map((test) => test._id) }, studentId, status: 'graded' },
    { assessmentId: 1, attemptNo: 1, status: 1, total: 1, rank: 1, percentile: 1 },
  ).lean();
  const byTest = Map.groupBy(attempts, (attempt) => String(attempt.assessmentId));
  return {
    name: person.name,
    contact: contactOf(person),
    line: line ? standingOf(line) : null,
    tests: {
      total,
      rows: tests.map((test) => {
        const counted = countedAttempt(byTest.get(String(test._id)) ?? [], test.attemptPolicy);
        return {
          id: String(test._id),
          title: test.title,
          closesAt: test.closesAt,
          maxMarks: test.maxMarks,
          total: counted?.total ?? null,
          pct: counted ? pctOf(counted.total, test.maxMarks) : null,
          rank: counted?.rank ?? null,
          percentile: counted?.percentile ?? null,
        };
      }),
    },
  };
}

export type SeriesResults = {
  rows: (SeriesStanding & { studentId: string; name: string; contact: string })[];
  total: number;
  computedAt: Date | null;
};

// A series' results for whoever manages it: the students in order of place, then those who took none; `q` finds
// people by name, roll number or ID, or by a whole e-mail address.
export async function seriesResults(seriesId: string, filter: { q?: string; page: number }): Promise<SeriesResults> {
  const viewer = await requireViewer('member');
  await requireSeries(viewer, seriesId);
  const q = filter.q?.trim();
  const found = q
    ? await Membership.find(q.includes('@') ? { email: q.toLowerCase() } : { $text: { $search: q } }, { userId: 1 })
        .limit(CAP)
        .lean()
    : null;
  const base = {
    seriesId: new Types.ObjectId(seriesId),
    ...(found ? { studentId: { $in: found.map((m) => m.userId) } } : {}),
  };
  const placed = { ...base, rank: { $gt: 0 } };
  const skip = (filter.page - 1) * pageSize;
  const [first, placedTotal, restTotal] = await Promise.all([
    SeriesResult.find(placed).sort({ rank: 1, _id: 1 }).skip(skip).limit(pageSize).lean(),
    SeriesResult.countDocuments(placed),
    SeriesResult.countDocuments({ ...base, rank: null }),
  ]);
  const rest =
    first.length < pageSize
      ? await SeriesResult.find({ ...base, rank: null })
          .sort({ _id: 1 })
          .skip(Math.max(0, skip - placedTotal))
          .limit(pageSize - first.length)
          .lean()
      : [];
  const rows = [...first, ...rest];
  const people = await Membership.find(
    { userId: { $in: rows.map((row) => row.studentId) } },
    { userId: 1, name: 1, email: 1, loginId: 1 },
  ).lean();
  const personOf = new Map(people.map((m) => [String(m.userId), m]));
  return {
    total: placedTotal + restTotal,
    computedAt: rows[0]?.computedAt ?? null,
    rows: rows.map((row) => {
      const person = personOf.get(String(row.studentId));
      return {
        ...standingOf(row),
        studentId: String(row.studentId),
        name: person?.name ?? 'Unknown',
        contact: person ? contactOf(person) : '',
      };
    }),
  };
}
