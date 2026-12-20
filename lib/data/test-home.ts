import 'server-only';
import { listTests, testsOpening, type TestList } from '@/lib/data/assessments';
import { listSeries, type SeriesList } from '@/lib/data/series';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey, istMonth } from '@/lib/domain/time';
import { TestStats } from '@/lib/models/test-stats';

// M20b (TST-01): Home of a workspace that only runs tests, for whoever runs tests and for whoever takes them. It is
// put together from the lists of Tests and Series, so it shows what those pages show and nothing more.

type Own = Extract<TestList, { view: 'own' }>['rows'];
type Take = Extract<TestList, { view: 'take' }>['rows'];

export type TestHome =
  | {
      side: 'staff';
      canCreate: boolean;
      // How many tests they run; none yet means "Make your first test".
      tests: number;
      // Open now, the first to close first; then those to come; then the latest of all, whatever their state.
      open: Own;
      coming: Own;
      latest: Own;
      // Of the tests that have closed: answers still to mark, and those all marked whose results are not out yet.
      toMark: Own;
      toPublish: Own;
      // The average of each of the last tests whose results are out, the oldest first (20 Dec 2026, the owner's "C").
      averages: { id: string; title: string; pct: number }[];
    }
  | {
      side: 'student';
      // Open now, the first to close first: the first of them, or else of `coming`, is the next test.
      open: Take;
      coming: Take;
      // The latest results that are out, and the series given to them, each with their own standing.
      results: Take;
      series: Extract<SeriesList, { view: 'take' }>['rows'];
      // This month in India, for its calendar: its first day (YYYY-MM-DD), its length, how far its first day stands
      // after a Monday, today's date, and the days that hold a test: the next one, others to come, and those handed in.
      month: { first: string; days: number; offset: number; today: number; marks: { day: number; kind: TestDay }[] };
    };

export type TestDay = 'next' | 'coming' | 'taken';
// A day with two tests shows the one that matters more.
const WEIGHT: Record<TestDay, number> = { taken: 0, coming: 1, next: 2 };

const SHOWN = 5;
const CHART = 6;

export async function getTestHome(): Promise<TestHome> {
  // The first answer says which side this is: someone who runs no test gets the tests they take.
  const open = await listTests('own', { state: 'open' }, 1, true);
  if (open.view === 'own') {
    const [coming, latest, closed, out] = await Promise.all([
      listTests('own', { state: 'upcoming' }, 1, true),
      listTests('own', {}, 1),
      listTests('own', { state: 'closed' }, 1),
      listTests('own', { state: 'results' }, 1),
    ]);
    const ownRows = (list: TestList) => (list.view === 'own' ? list.rows : []);
    const released = ownRows(out).slice(0, CHART);
    await db();
    const stats = await TestStats.find({ _id: { $in: released.map((row) => row.id) } }, { averagePct: 1 }).lean();
    const average = new Map(stats.map((s) => [String(s._id), s.averagePct]));
    return {
      side: 'staff',
      canCreate: open.canCreate,
      tests: latest.total,
      open: open.rows.slice(0, SHOWN),
      coming: ownRows(coming).slice(0, SHOWN),
      latest: ownRows(latest).slice(0, SHOWN),
      toMark: [...open.rows, ...ownRows(closed)].filter((row) => row.toGrade > 0).slice(0, SHOWN),
      toPublish: ownRows(closed)
        .filter((row) => row.toGrade === 0 && row.handedIn > 0)
        .slice(0, SHOWN),
      averages: released
        .flatMap((row) => {
          const pct = average.get(row.id);
          return typeof pct === 'number' ? [{ id: row.id, title: row.title, pct }] : [];
        })
        .reverse(),
    };
  }
  const now = new Date();
  const today = istDayKey(now);
  const month = istMonth(today);
  const [coming, results, series, opening] = await Promise.all([
    listTests('take', { state: 'upcoming' }, 1, true),
    listTests('take', { state: 'results' }, 1),
    listSeries('take', 1),
    testsOpening(istDateToDate(month.first), istDateToDate(month.next)),
  ]);
  const comingRows = coming.view === 'take' ? coming.rows : [];
  const next = (open.rows[0] ?? comingRows[0])?.id;
  const marks = new Map<number, TestDay>();
  for (const test of opening) {
    const kind = test.id === next ? 'next' : test.handedIn ? 'taken' : test.closesAt > now ? 'coming' : null;
    if (!kind) continue;
    const day = Number(istDayKey(test.opensAt).slice(8));
    const had = marks.get(day);
    if (!had || WEIGHT[kind] > WEIGHT[had]) marks.set(day, kind);
  }
  return {
    side: 'student',
    open: open.rows.slice(0, SHOWN),
    coming: comingRows.slice(0, SHOWN),
    results: results.view === 'take' ? results.rows.slice(0, SHOWN) : [],
    series: series.view === 'take' ? series.rows.slice(0, SHOWN) : [],
    month: {
      first: month.first,
      days: month.days,
      offset: month.offset,
      today: Number(today.slice(8)),
      marks: [...marks].map(([day, kind]) => ({ day, kind })),
    },
  };
}
