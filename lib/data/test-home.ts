import 'server-only';
import { listTests, type TestList } from '@/lib/data/assessments';
import { listSeries, type SeriesList } from '@/lib/data/series';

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
    }
  | {
      side: 'student';
      // Open now, the first to close first: the first of them, or else of `coming`, is the next test.
      open: Take;
      coming: Take;
      // The latest results that are out, and the series given to them, each with their own standing.
      results: Take;
      series: Extract<SeriesList, { view: 'take' }>['rows'];
    };

const SHOWN = 5;

export async function getTestHome(): Promise<TestHome> {
  // The first answer says which side this is: someone who runs no test gets the tests they take.
  const open = await listTests('own', { state: 'open' }, 1, true);
  if (open.view === 'own') {
    const [coming, latest] = await Promise.all([
      listTests('own', { state: 'upcoming' }, 1, true),
      listTests('own', {}, 1),
    ]);
    return {
      side: 'staff',
      canCreate: open.canCreate,
      tests: latest.total,
      open: open.rows.slice(0, SHOWN),
      coming: coming.view === 'own' ? coming.rows.slice(0, SHOWN) : [],
      latest: latest.view === 'own' ? latest.rows.slice(0, SHOWN) : [],
    };
  }
  const [coming, results, series] = await Promise.all([
    listTests('take', { state: 'upcoming' }, 1, true),
    listTests('take', { state: 'results' }, 1),
    listSeries('take', 1),
  ]);
  return {
    side: 'student',
    open: open.rows.slice(0, SHOWN),
    coming: coming.view === 'take' ? coming.rows.slice(0, SHOWN) : [],
    results: results.view === 'take' ? results.rows.slice(0, SHOWN) : [],
    series: series.view === 'take' ? series.rows.slice(0, SHOWN) : [],
  };
}
