import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { listSeries, type SeriesList } from '@/lib/data/series';
import { formatPct, formatWindow } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import { saveSeries } from './actions';
import { SeriesFields } from './fields';
import { TestsTabs } from '../tabs';

export const metadata: Metadata = { title: 'Test series' };

const Search = z.object({
  page: pageParam.catch(1),
  view: z.enum(['own', 'take']).optional().catch(undefined),
  new: z.enum(['series']).optional().catch(undefined),
});

export default function SeriesListPage({ searchParams }: PageProps<'/tests/series'>) {
  return <SeriesListBody searchParams={searchParams} />;
}

type Row = SeriesList['rows'][number];

const nextLine = (row: Row) =>
  row.next ? (
    <span className="grid gap-0.5">
      <span className="font-medium">{row.next.title}</span>
      <span className="text-muted-foreground text-xs">{formatWindow(row.next.opensAt, row.next.closesAt)}</span>
    </span>
  ) : (
    <span className="text-muted-foreground">Nothing planned</span>
  );

const titleCell = (row: Row) => (
  <span className="grid min-w-48 gap-0.5">
    <Link href={`/tests/series/${row.id}`} className="inline-flex min-h-6 items-center font-medium hover:underline">
      {row.title}
    </Link>
    {row.line && <span className="text-muted-foreground text-xs">{row.line}</span>}
  </span>
);

// M20b (TST-07, J6): test series. Whoever makes tests sees the series they run; everyone else, the series given to them
// with their own place in each.
async function SeriesListBody({ searchParams }: { searchParams: PageProps<'/tests/series'>['searchParams'] }) {
  await connection();
  const { page, view } = Search.parse(await searchParams);
  const list = await listSeries(view ?? 'own', page);
  const query: Record<string, string> = view ? { view } : {};
  const picker = list.canCreate && (
    <FilterForm action="/tests/series" submitLabel="Show">
      <FilterChoice
        name="view"
        label="Show"
        options={[
          { value: 'own', label: 'Series you run' },
          { value: 'take', label: 'Series to take' },
        ]}
        defaultValue={list.view}
      />
    </FilterForm>
  );
  return (
    <>
      <TestsTabs />
      <Section
        icon={<PageIcon name="trophy" className="size-8" />}
        title="Test series"
        description={
          list.view === 'own'
            ? 'Tests on a timetable, given together, with one table of places.'
            : 'The series given to you: their timetables, and your place in each.'
        }
        action={
          list.canCreate &&
          list.view === 'own' && (
            <Button asChild size="sm">
              <NewLink href="/tests/series?new=series">
                <PlusIcon /> New series
              </NewLink>
            </Button>
          )
        }
      >
        {picker}
        {list.view === 'own' ? (
          <DataTable
            bare
            columns={[
              { header: 'Series', cell: titleCell },
              {
                header: 'Tests',
                cell: (row: Row) => <span className="tabular-nums">{row.tests}</span>,
              },
              { header: 'Next test', cell: nextLine },
              {
                header: 'Status',
                cell: (row: Row) => (
                  <Badge variant={row.status === 'published' ? 'success' : 'secondary'}>
                    {row.status === 'published' ? 'Published' : 'Draft'}
                  </Badge>
                ),
              },
            ]}
            rows={list.rows}
            rowKey={(row) => row.id}
            total={list.total}
            page={page}
            pageSize={pageSize}
            query={query}
            path="/tests/series"
            empty="No series yet. Make one with New series, then add the tests you run."
          />
        ) : (
          <DataTable
            bare
            columns={[
              { header: 'Series', cell: titleCell },
              { header: 'Next test', cell: nextLine },
              {
                header: 'Your place',
                cell: (row: Extract<SeriesList, { view: 'take' }>['rows'][number]) =>
                  row.mine?.rank ? (
                    <span className="grid gap-0.5 tabular-nums">
                      <span className="font-semibold">
                        {row.mine.rank} of {row.mine.of.toLocaleString('en-IN')}
                      </span>
                      <span className="text-muted-foreground text-xs">{formatPct(row.mine.overallPct)} overall</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Once a result is out</span>
                  ),
              },
            ]}
            rows={list.view === 'take' ? list.rows : []}
            rowKey={(row) => row.id}
            total={list.total}
            page={page}
            pageSize={pageSize}
            query={query}
            path="/tests/series"
            empty="No series yet. Those your teacher gives you appear here."
          />
        )}
      </Section>
      {list.canCreate && list.view === 'own' && (
        <FormDialog
          openParam="series"
          icon={<PageIcon name="trophy" className="size-8" />}
          title="New series"
          description="Its name first. Its page opens next, to add tests and choose who takes it."
          action={saveSeries}
          submitLabel="Create series"
          successMessage="Series created."
        >
          <SeriesFields />
        </FormDialog>
      )}
    </>
  );
}
