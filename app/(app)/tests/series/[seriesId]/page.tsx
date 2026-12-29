import type { ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon, CaretDownIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { ActionForm } from '@/components/action-form';
import { STATE_LABEL } from '@/components/assessment-lists';
import { ProgressRing, Sparkline } from '@/components/charts';
import { Several } from '@/components/choice';
import { DataTable, PageNav } from '@/components/data-table';
import { DateTile } from '@/components/date-tile';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageIcon } from '@/components/page-icon';
import { RowMenu } from '@/components/row-menu';
import { Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { TabNav } from '@/components/tab-nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { WhoTakesDialog } from '@/components/who-takes-dialog';
import { requireViewer } from '@/lib/auth/session';
import { cn } from '@/lib/cn';
import { listGroups } from '@/lib/data/groups';
import {
  getSeries,
  seriesResults,
  studentSeriesResult,
  testsToAdd,
  type SeriesPage,
  type SeriesResults,
  type SeriesStudent,
  type SeriesTest,
} from '@/lib/data/series';
import { namedPeople, runsToGive, whoTakesSeries, type WhoTakesSeries } from '@/lib/data/test-people';
import { wordsFor } from '@/lib/domain/words';
import { formatDateTime, formatPct, formatWindow, ordinal, statusTone } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { SERIES_LIMITS } from '@/lib/schemas/series';
import { addToSeries, deleteSeries, giveSeries, publishSeries, saveSeries, takeFromSeries } from '../actions';
import { SeriesFields } from '../fields';

export const metadata: Metadata = { title: 'Test series' };

const Search = z.object({
  tab: z.enum(['results']).optional().catch(undefined),
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  student: objectId.optional().catch(undefined),
  new: z.enum(['who', 'add', 'name', 'delete']).optional().catch(undefined),
  // Add tests' own search and page.
  tq: z.string().trim().max(80).optional().catch(undefined),
  tpage: pageParam.catch(1),
});

export default function SeriesPageRoute({ params, searchParams }: PageProps<'/tests/series/[seriesId]'>) {
  return <SeriesBody params={params} searchParams={searchParams} />;
}

const row = 'flex min-h-14 items-center gap-3.5 border-t py-2.5 first:border-t-0';
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

// M20b (TST-07, J6; mock-ups approved 20 Dec 2026): a test series. Whoever runs it sees its timetable, who takes it
// and how the whole series stands, and its places with each student's tests in a side panel; whoever takes it sees
// their own standing, the timetable with their marks, and under My results their place in each test, nobody else's.
async function SeriesBody({
  params,
  searchParams,
}: {
  params: PageProps<'/tests/series/[seriesId]'>['params'];
  searchParams: PageProps<'/tests/series/[seriesId]'>['searchParams'];
}) {
  await connection();
  const { seriesId } = await params;
  const { tab, page, q, student, new: open, tq, tpage } = Search.parse(await searchParams);
  const results = tab === 'results';
  const s = await getSeries(seriesId, results ? 1 : page);
  const base = `/tests/series/${s.id}`;
  if (s.view === 'take') {
    const mine = results ? await studentSeriesResult(s.id, null, page) : null;
    return (
      <>
        <Header
          s={s}
          meta={s.line || count(s.tests.total, 'test')}
          tabs={
            <TabNav
              inCard
              open={results ? `${base}?tab=results` : base}
              tabs={[
                { href: base, label: 'Timetable' },
                { href: `${base}?tab=results`, label: 'My results' },
              ]}
            />
          }
        />
        <Standing s={s} />
        {mine ? (
          <Section
            icon={<PageIcon name="results" className="size-8" />}
            title="My results"
            description="Each test whose results are out, the latest first"
          >
            {mine.tests.total === 0 ? (
              <p className="text-muted-foreground text-sm">Your results appear here once a test’s results are out.</p>
            ) : (
              <>
                <Marks tests={mine.tests.rows} />
                {mine.tests.total > SERIES_LIMITS.page && (
                  <PageNav
                    shown={mine.tests.rows.length}
                    total={mine.tests.total}
                    page={page}
                    pageSize={SERIES_LIMITS.page}
                    query={{ tab: 'results' }}
                    path={base}
                    className="border-t px-1 pt-3"
                  />
                )}
              </>
            )}
          </Section>
        ) : (
          <Section
            icon={<PageIcon name="week" className="size-8" />}
            title="Timetable"
            description="Your marks beside each test whose results are out"
          >
            <Timetable s={s} page={page} base={base} />
          </Section>
        )}
      </>
    );
  }
  const viewer = await requireViewer('member');
  const workspace = viewer.workspace?.name ?? 'this workspace';
  const [who, places, panel, toAdd, groups, named, batches] = await Promise.all([
    whoTakesSeries(s.id, 1),
    results ? seriesResults(s.id, { q, page }) : null,
    results && student ? studentSeriesResult(s.id, student, 1) : null,
    open === 'add' ? testsToAdd(s.id, { q: tq, page: tpage }) : null,
    open === 'who' ? listGroups() : [],
    open === 'who' ? namedPeople({ seriesId: s.id }) : [],
    open === 'who' ? runsToGive({ seriesId: s.id }) : [],
  ]);
  const ref = <input type="hidden" name="seriesId" value={s.id} />;
  const draft = s.status === 'draft';
  const here = (name: string) => `${base}?${new URLSearchParams({ ...(tab && { tab }), new: name })}`;
  const given = givenTo(who, workspace);
  const meta = [
    count(s.tests.total, 'test'),
    who.to === 'everyone' ? 'given to everyone' : given === 'Nobody yet' ? 'given to nobody yet' : `given to ${given}`,
    count(who.students, 'student'),
  ].join(' · ');
  return (
    <>
      <Header
        s={s}
        meta={meta}
        actions={
          <>
            <Button asChild variant={draft && s.tests.total === 0 ? 'default' : 'outline'} size="sm">
              <Link href={here('add')} scroll={false}>
                <PlusIcon /> Add tests
              </Link>
            </Button>
            {/* M21 (STO-15): a series is sold from its Selling page, by whoever may sell here. */}
            {viewer.permissions.has('store.manage') && viewer.workspace?.modules.includes('store') && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${base}/selling`}>
                  <PageIcon name="baskets" className="size-4" /> Selling
                </Link>
              </Button>
            )}
            {draft && s.tests.total > 0 && (
              <ActionForm
                action={publishSeries}
                submitLabel="Publish"
                submitSize="sm"
                confirm={{
                  title: `Publish “${s.title}”?`,
                  message:
                    'Those it is given to see its timetable from now, and take each test of it once that test is published.',
                }}
              >
                {ref}
              </ActionForm>
            )}
            <RowMenu
              label={s.title}
              items={[
                { kind: 'link', label: 'Change name', href: here('name'), icon: <PencilSimpleIcon /> },
                { kind: 'link', label: 'Delete series', href: here('delete'), icon: <TrashIcon /> },
              ]}
            />
          </>
        }
        tabs={
          <TabNav
            inCard
            open={results ? `${base}?tab=results` : base}
            tabs={[
              { href: base, label: 'Tests', count: s.tests.total },
              {
                href: `${base}?tab=results`,
                label: 'Results',
                count: s.figures ? s.figures.took + s.figures.none : undefined,
              },
            ]}
          />
        }
      />
      {places ? (
        <Places s={s} places={places} page={page} q={q} current={student} base={base} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Section
            icon={<PageIcon name="week" className="size-8" />}
            title="Timetable"
            description="In the order of their dates"
          >
            <Timetable s={s} page={page} base={base} />
          </Section>
          <div className="grid min-w-0 gap-4">
            <Section
              icon={<PageIcon name="students" className="size-8" />}
              title="Who takes it"
              description="Every test of the series is theirs to take."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href={here('who')} scroll={false}>
                    Edit
                  </Link>
                </Button>
              }
            >
              <dl className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[0.9375rem]">
                <dt className="text-muted-foreground">Given to</dt>
                <dd>{given}</dd>
                <dt className="text-muted-foreground">Together</dt>
                <dd>
                  <b className="font-semibold">{count(who.students, 'student')}</b>
                </dd>
              </dl>
            </Section>
            <Section
              icon={<PageIcon name="results" className="size-8" />}
              title={s.figures ? `After ${s.figures.after}` : 'How it stands'}
              description={
                s.figures
                  ? `Worked out ${formatDateTime(s.figures.computedAt)}`
                  : draft
                    ? 'Shown once it is published and a test’s results are out'
                    : 'Shown once a test’s results are out'
              }
            >
              {s.figures && (
                <Tiles
                  tiles={[
                    [s.figures.took.toLocaleString('en-IN'), 'took a test'],
                    [s.figures.averagePct === null ? '—' : formatPct(s.figures.averagePct), 'average overall'],
                    [s.figures.bestPct === null ? '—' : formatPct(s.figures.bestPct), 'best overall'],
                    [s.figures.none.toLocaleString('en-IN'), 'took none yet'],
                  ]}
                />
              )}
            </Section>
          </div>
        </div>
      )}
      {panel && student && (
        <SidePanel
          title={panel.name}
          description={panel.contact}
          closeHref={`${base}?${new URLSearchParams({ tab: 'results', ...(q && { q }), ...(page > 1 && { page: String(page) }) })}`}
        >
          {panel.line ? (
            <Tiles
              tiles={[
                [formatPct(panel.line.overallPct), 'Overall'],
                [panel.line.rank ? `${panel.line.rank} of ${panel.line.of.toLocaleString('en-IN')}` : '—', 'Place'],
                [`${panel.line.taken} of ${panel.line.released}`, 'Taken'],
                [panel.line.bestPct === null ? '—' : formatPct(panel.line.bestPct), 'Best'],
              ]}
            />
          ) : (
            <p className="text-muted-foreground text-sm">No standing yet: the series is not given to them now.</p>
          )}
          <div className="grid gap-1">
            <h3 className="text-muted-foreground text-[0.8125rem] font-medium">Their tests, the latest first</h3>
            <Marks tests={panel.tests.rows} />
            {panel.tests.total > panel.tests.rows.length && (
              <p className="text-muted-foreground text-[0.8125rem]">
                And {count(panel.tests.total - panel.tests.rows.length, 'earlier test')}.
              </p>
            )}
          </div>
          <p className="text-muted-foreground text-[0.8125rem]">
            A test not taken counts 0, so leaving out a hard one never raises a place.
          </p>
        </SidePanel>
      )}
      {open === 'who' && (
        <WhoTakesDialog
          action={giveSeries}
          thing={ref}
          to={who.to}
          batches={batches}
          inBatches={who.batches.map((run) => run.id)}
          words={wordsFor(viewer.workspace?.kind ?? 'institute')}
          groups={groups}
          chosen={who.groups.map((g) => g.id)}
          named={named}
          workspace={workspace}
          students={who.students}
          byLink={false}
          description="Every test of the series is theirs to take, those added later too."
          successMessage="Saved."
        />
      )}
      {toAdd && (
        <FormDialog
          openParam="add"
          icon={<PageIcon name="tests" className="size-8" />}
          title="Add tests"
          description="Tests you run that are not in this series yet. Its students take each one once it is published."
          preface={
            (tq || toAdd.total > pageSize) && (
              <FilterForm
                action={base}
                submitLabel="Search"
                search={{ name: 'tq', label: 'Search your tests', placeholder: 'Name of the test', defaultValue: tq }}
              >
                {tab && <input type="hidden" name="tab" value={tab} />}
                <input type="hidden" name="new" value="add" />
              </FilterForm>
            )
          }
          action={toAdd.total > 0 ? addToSeries : undefined}
          submitLabel="Add tests"
          successMessage="Added to the series."
        >
          {ref}
          {toAdd.total > 0 ? (
            <>
              <Several
                name="testIds[]"
                label="Tests"
                hint="The latest to open first."
                options={toAdd.rows.map((test) => ({
                  value: test.id,
                  label: test.title,
                  detail: `Opens ${formatDateTime(test.opensAt)}`,
                }))}
              />
              {toAdd.total > pageSize && (
                <PageNav
                  shown={toAdd.rows.length}
                  total={toAdd.total}
                  page={tpage}
                  pageSize={pageSize}
                  query={{ ...(tab && { tab }), new: 'add', ...(tq && { tq }) }}
                  path={base}
                  param="tpage"
                />
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              {tq
                ? 'No test of yours matches this search.'
                : 'Every test you run is in this series already. Make a new one under Tests, then add it here.'}
            </p>
          )}
        </FormDialog>
      )}
      {open === 'name' && (
        <FormDialog
          openParam="name"
          icon={<PageIcon name="trophy" className="size-8" />}
          title="Change name"
          action={saveSeries}
          submitLabel="Save changes"
          successMessage="Saved."
        >
          {ref}
          <SeriesFields title={s.title} line={s.line} />
        </FormDialog>
      )}
      {open === 'delete' && (
        <FormDialog
          openParam="delete"
          icon={<TrashIcon className="size-6" />}
          title={`Delete “${s.title}”?`}
          description="Its tests stay, each with what its students did. The series, its places and who it is given to go. This cannot be undone."
          action={deleteSeries}
          submitLabel="Delete series"
          submitVariant="destructive"
          successMessage="Series deleted."
        >
          {ref}
        </FormDialog>
      )}
    </>
  );
}

// "Everyone in …", or the groups, the batches and how many people by name.
function givenTo(who: WhoTakesSeries, workspace: string) {
  if (who.to === 'everyone') return `Everyone in ${workspace}`;
  const named = who.people.total > 0 ? [`${count(who.people.total, 'person', 'people')} by name`] : [];
  return (
    [...who.groups, ...who.batches]
      .map((one) => one.name)
      .concat(named)
      .join(', ') || 'Nobody yet'
  );
}

function Header({ s, meta, actions, tabs }: { s: SeriesPage; meta: string; actions?: ReactNode; tabs?: ReactNode }) {
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href="/tests/series">
          <ArrowLeftIcon /> All series
        </Link>
      </Button>
      <section className="surface mb-4 grid gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <PageIcon name="trophy" className="size-10 shrink-0" />
          <div className="min-w-0 flex-1 basis-56">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-display text-xl text-balance">{s.title}</h1>
              {s.view === 'manage' && (
                <Badge variant={s.status === 'published' ? 'success' : 'secondary'}>
                  {s.status === 'published' ? 'Published' : 'Draft'}
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-0.5 text-[0.8125rem]">{meta}</p>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {tabs}
      </section>
    </>
  );
}

function Tiles({ tiles }: { tiles: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-2.5">
      {tiles.map(([value, label]) => (
        <div key={label} className="bg-muted/60 rounded-xl px-3 py-2.5">
          <dd className="text-[1.375rem] font-semibold tracking-tight tabular-nums">{value}</dd>
          <dt className="text-muted-foreground text-[0.8125rem]">{label}</dt>
        </div>
      ))}
    </dl>
  );
}

// A student's marks in a series' released tests, the latest first: the side panel's list, and their own My results.
function Marks({ tests }: { tests: SeriesStudent['tests']['rows'] }) {
  return (
    <ul className="grid">
      {tests.map((test) => (
        <li key={test.id} className={row}>
          {test.pct === null ? (
            <span className="size-11 shrink-0 rounded-full border-2 border-dashed" aria-hidden="true" />
          ) : (
            <ProgressRing value={test.pct} size={44} label={formatPct(test.pct)} />
          )}
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-medium">{test.title}</span>
            <span className="text-muted-foreground text-[0.8125rem]">
              {test.total === null
                ? 'Not taken'
                : [
                    test.rank ? `Place ${test.rank.toLocaleString('en-IN')}` : 'Taken',
                    test.percentile === null ? null : `${ordinal(test.percentile)} percentile`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
          </span>
          <span className="font-semibold whitespace-nowrap tabular-nums">
            {test.total === null ? '0' : test.total} / {test.maxMarks}
          </span>
        </li>
      ))}
    </ul>
  );
}

// Whoever takes it: their own line, large.
function Standing({ s }: { s: SeriesPage }) {
  const mine = s.mine;
  if (!mine) {
    return (
      <p className="text-muted-foreground surface mb-4 p-4 text-sm sm:p-5">
        Your place shows here once a test’s results are out.
      </p>
    );
  }
  const tiles: [string, string, string][] = [
    [formatPct(mine.overallPct), 'Overall', `over the ${count(mine.released, 'test')} out`],
    [mine.rank ? mine.rank.toLocaleString('en-IN') : '—', 'Your place', `of ${mine.of.toLocaleString('en-IN')}`],
    [`${mine.taken} of ${mine.released}`, 'Taken', mine.taken < mine.released ? 'a test missed counts 0' : 'every one'],
    [mine.bestPct === null ? '—' : formatPct(mine.bestPct), 'Best', 'of the tests you took'],
  ];
  return (
    <section className="surface mb-4 grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-center">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([value, label, line]) => (
          <div key={label} className="bg-muted/60 min-w-0 rounded-2xl px-4 py-3">
            <dd className="text-[1.625rem] leading-tight font-semibold tracking-tight tabular-nums">{value}</dd>
            <dt className="text-sm font-medium">{label}</dt>
            <dd className="text-muted-foreground text-[0.8125rem]">{line}</dd>
          </div>
        ))}
      </dl>
      {mine.recent.length > 1 && (
        <div className="bg-muted/60 grid gap-1.5 rounded-2xl px-4 py-3">
          <span className="text-muted-foreground text-[0.8125rem]">Your last {mine.recent.length}</span>
          <Sparkline
            values={mine.recent}
            label={`Your last tests: ${mine.recent.map(formatPct).join(', ')}`}
            className="h-11 w-full"
          />
        </div>
      )}
    </section>
  );
}

// The tests by their dates. Once more than four have their results out, all but the last three fold into one row.
function Timetable({ s, page, base }: { s: SeriesPage; page: number; base: string }) {
  const done = s.tests.rows.filter((test) => test.state === 'results');
  const folded = done.length > 4 ? done.slice(0, -3) : [];
  const shown = s.tests.rows.filter((test) => !folded.includes(test));
  if (s.tests.total === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {s.view === 'manage' ? 'No tests yet. Add the tests you run with Add tests.' : 'No test is published yet.'}
      </p>
    );
  }
  const first = folded[0];
  const last = folded.at(-1);
  const took = folded.filter((test) => test.mark !== null).length;
  return (
    <div className="grid">
      <ol className="grid">
        {first && last && (
          <li className="border-t first:border-t-0">
            <details className="group/early">
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
                <DateTile date={first.opensAt} tone="past" withMonth />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate font-medium">
                    {first.title} to {last.title}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {count(folded.length, 'test')} · results out
                    {s.view === 'take' && ` · you took ${took} of ${folded.length}`}
                  </span>
                </span>
                <CaretDownIcon
                  aria-hidden="true"
                  className="text-muted-foreground size-4 shrink-0 transition-transform group-open/early:rotate-180"
                />
              </summary>
              <ol className="grid border-t">
                {folded.map((test) => (
                  <TestRow key={test.id} s={s} test={test} />
                ))}
              </ol>
            </details>
          </li>
        )}
        {shown.map((test) => (
          <TestRow key={test.id} s={s} test={test} />
        ))}
      </ol>
      {s.tests.total > SERIES_LIMITS.page && (
        <PageNav
          shown={s.tests.rows.length}
          total={s.tests.total}
          page={page}
          pageSize={SERIES_LIMITS.page}
          query={{}}
          path={base}
          className="border-t px-1 pt-3"
        />
      )}
    </div>
  );
}

function TestRow({ s, test }: { s: SeriesPage; test: SeriesTest }) {
  const manage = s.view === 'manage';
  const tone =
    test.state === 'open' || test.state === 'late'
      ? 'live'
      : test.state === 'results' || test.state === 'closed'
        ? 'past'
        : 'plan';
  return (
    <li className={cn(row, 'flex-wrap gap-y-2')}>
      <DateTile date={test.opensAt} tone={tone} withMonth />
      <span className="grid min-w-40 flex-1">
        <Link
          href={manage ? `/tests/${test.id}/edit` : `/tests/${test.id}`}
          className="truncate font-medium hover:underline"
        >
          {test.title}
        </Link>
        <span className="text-muted-foreground text-sm">
          {formatWindow(test.opensAt, test.closesAt)} · {test.maxMarks} marks
          {!test.counts && ' · practice, not counted'}
        </span>
      </span>
      {manage ? (
        <span className="flex items-center gap-3.5">
          <Badge variant={statusTone(test.state)}>{STATE_LABEL[test.state]}</Badge>
          <RowMenu
            label={test.title}
            items={[
              {
                kind: 'action',
                label: 'Take out of the series',
                icon: <TrashIcon />,
                action: takeFromSeries,
                fields: { seriesId: s.id, testId: test.id },
                confirm: {
                  title: `Take “${test.title}” out of the series?`,
                  message: 'The test stays, with what its students did. The places are worked out again without it.',
                  confirmLabel: 'Take it out',
                },
              },
            ]}
          />
        </span>
      ) : test.state === 'results' ? (
        <span className="font-semibold whitespace-nowrap tabular-nums">
          {test.mark === null ? (
            <span className="text-muted-foreground font-normal">Not taken</span>
          ) : (
            `${test.mark} / ${test.maxMarks}`
          )}
        </span>
      ) : test.state === 'open' ? (
        <Button asChild size="sm">
          <Link href={`/tests/${test.id}`}>Open</Link>
        </Button>
      ) : (
        <Badge variant={statusTone(test.state)}>{STATE_LABEL[test.state]}</Badge>
      )}
    </li>
  );
}

type Place = SeriesResults['rows'][number];

// Whoever runs it: everyone's places, those who took none last; a row opens the student's tests beside it.
function Places({
  s,
  places,
  page,
  q,
  current,
  base,
}: {
  s: SeriesPage;
  places: SeriesResults;
  page: number;
  q: string | undefined;
  current: string | undefined;
  base: string;
}) {
  const query = { tab: 'results', ...(q && { q }) };
  const open = (id: string) =>
    `${base}?${new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), student: id })}`;
  return (
    <Section
      icon={<PageIcon name="results" className="size-8" />}
      title="Places"
      description={
        s.figures
          ? `Worked out after ${s.figures.after}, ${formatDateTime(s.figures.computedAt)}`
          : 'Places show once the series is published and a test’s results are out.'
      }
    >
      <FilterForm
        action={base}
        submitLabel="Search"
        search={{ name: 'q', label: 'Find a student', placeholder: 'Name, e-mail or ID', defaultValue: q }}
      >
        <input type="hidden" name="tab" value="results" />
      </FilterForm>
      <DataTable
        bare
        current={current}
        columns={[
          {
            header: 'Place',
            className: 'w-16',
            cell: (r: Place) => <span className="font-semibold tabular-nums">{r.rank ?? '—'}</span>,
          },
          {
            header: 'Student',
            cell: (r: Place) => (
              <Link href={open(r.studentId)} scroll={false} className="group grid min-w-40 gap-0.5">
                <span className="font-medium group-hover:underline">{r.name}</span>
                <span className="text-muted-foreground text-xs">{r.contact}</span>
              </Link>
            ),
          },
          {
            header: 'Overall',
            cell: (r: Place) => <span className="font-semibold tabular-nums">{formatPct(r.overallPct)}</span>,
          },
          {
            header: 'Taken',
            className: 'max-md:hidden',
            cell: (r: Place) => (
              <span className="tabular-nums">
                {r.taken} of {r.released}
              </span>
            ),
          },
          {
            header: 'Best',
            className: 'max-md:hidden',
            cell: (r: Place) => <span className="tabular-nums">{r.bestPct === null ? '—' : formatPct(r.bestPct)}</span>,
          },
          {
            header: 'Last five',
            cell: (r: Place) =>
              r.recent.length > 1 ? (
                <Sparkline values={r.recent} label={`${r.name}: last tests ${r.recent.map(formatPct).join(', ')}`} />
              ) : (
                <span className="text-muted-foreground">—</span>
              ),
          },
        ]}
        rows={places.rows}
        rowKey={(r) => r.studentId}
        total={places.total}
        page={page}
        pageSize={pageSize}
        query={query}
        path={base}
        empty={q ? 'Nobody matches. Clear the search.' : 'Nobody has a place yet.'}
      />
    </Section>
  );
}
