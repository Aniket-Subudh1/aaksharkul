import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { AssessmentMenu, ModeChip, STATE_LABEL, StudentList } from '@/components/assessment-lists';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { NewAssessmentDialog } from '@/components/new-assessment-dialog';
import { NewLink } from '@/components/new-link';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listTests, type TestList } from '@/lib/data/assessments';
import { modeOn } from '@/lib/domain/modules';
import { wordsFor, type Words } from '@/lib/domain/words';
import { formatDateTime, formatDuration, MODE_LABEL, statusTone } from '@/lib/format';
import { ASSESSMENT_MODES, ASSESSMENT_STATES } from '@/lib/schemas/assessment';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import { TestsTabs } from './tabs';

export const metadata: Metadata = { title: 'Tests' };

const Search = z.object({
  page: pageParam.catch(1),
  view: z.enum(['own', 'take']).optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
  mode: z.enum(ASSESSMENT_MODES).optional().catch(undefined),
  state: z.enum(ASSESSMENT_STATES).optional().catch(undefined),
  new: z.enum(ASSESSMENT_MODES).optional().catch(undefined),
  // M20b (TST-03): whoever holds tests.manage sees everyone's tests, or only their own.
  whose: z.enum(['mine']).optional().catch(undefined),
});

export default function TestsPage({ searchParams }: PageProps<'/tests'>) {
  return <Tests searchParams={searchParams} />;
}

// TP-02: tests outside any course. Staff make and run their own; everyone sees the tests a share link let them into.
async function Tests({ searchParams }: { searchParams: PageProps<'/tests'>['searchParams'] }) {
  await connection();
  await requireModule('tests');
  const { workspace } = await requireViewer('member');
  const modules = workspace?.modules ?? [];
  const { page, view, q, mode, state, new: open, whose } = Search.parse(await searchParams);
  const list = await listTests(view ?? 'own', { q, mode, state, whose }, page);
  // The kind the New test dialog starts on: the address's, or the first this workspace has.
  const kind = [open, ...ASSESSMENT_MODES].find((m) => m !== undefined && modeOn(m, modules));
  const query = {
    ...(view ? { view } : {}),
    ...(q ? { q } : {}),
    ...(mode ? { mode } : {}),
    ...(state ? { state } : {}),
    ...(whose ? { whose } : {}),
  };
  const filtered = Boolean(q || mode || state || whose);
  const showPicker = list.canCreate && (
    <FilterChoice
      name="view"
      label="Show"
      options={[
        { value: 'own', label: 'Tests you run' },
        { value: 'take', label: 'Tests to take' },
      ]}
      defaultValue={list.view}
    />
  );
  if (list.view === 'take') {
    return (
      <>
        <TestsTabs />
        <Section
          icon={<PageIcon name="tests" className="size-8" />}
          title="My tests"
          description="The tests given to you. Open one to check your device and start when it opens."
        >
          {showPicker && (
            <FilterForm action="/tests" submitLabel="Show">
              {showPicker}
            </FilterForm>
          )}
          <StudentList
            offeringId={null}
            rows={list.rows}
            total={list.total}
            page={page}
            query={query}
            path="/tests"
            empty="No tests yet. Those your teacher gives you appear here."
          />
        </Section>
      </>
    );
  }
  return (
    <>
      <TestsTabs />
      <Section
        icon={<PageIcon name="tests" className="size-8" />}
        title="Tests"
        description="Tests you give to everyone, to groups or to chosen people, or share by a link."
        action={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/tests/bank">
                <PageIcon name="bank" className="size-4" /> Your question bank
              </Link>
            </Button>
            <Button asChild size="sm">
              <NewLink href={`/tests?${new URLSearchParams({ ...query, new: kind ?? 'quiz' })}`}>
                <PlusIcon /> New test
              </NewLink>
            </Button>
          </>
        }
      >
        <FilterForm
          action="/tests"
          submitLabel="Search"
          search={{ name: 'q', label: 'Search tests', placeholder: 'Search tests', defaultValue: q }}
        >
          {showPicker}
          {list.canManageAll && (
            <FilterChoice
              name="whose"
              label="Whose"
              all="Everyone’s"
              options={[{ value: 'mine', label: 'Mine' }]}
              defaultValue={whose}
            />
          )}
          <FilterChoice
            name="mode"
            label="Type"
            all="All types"
            options={ASSESSMENT_MODES.filter((m) => modeOn(m, modules)).map((m) => ({
              value: m,
              label: MODE_LABEL[m],
            }))}
            defaultValue={mode}
          />
          <FilterChoice
            name="state"
            label="Status"
            all="Any status"
            options={[
              { value: 'draft', label: 'Draft' },
              { value: 'upcoming', label: 'Not open yet' },
              { value: 'open', label: 'Open' },
              { value: 'closed', label: 'Closed' },
              { value: 'results', label: 'Results published' },
            ]}
            defaultValue={state}
          />
        </FilterForm>
        <OwnTable
          list={list}
          words={wordsFor(workspace?.kind ?? 'institute')}
          page={page}
          query={query}
          filtered={filtered}
        />
      </Section>
      {kind && <NewAssessmentDialog key={kind} offeringId={null} mode={kind} modules={modules} />}
    </>
  );
}

type OwnList = Extract<TestList, { view: 'own' }>;
type OwnRow = OwnList['rows'][number];

function OwnTable({
  list,
  words,
  page,
  query,
  filtered,
}: {
  list: OwnList;
  words: Words;
  page: number;
  query: Record<string, string>;
  filtered: boolean;
}) {
  return (
    <DataTable
      bare
      columns={[
        {
          header: 'Test',
          cell: (row: OwnRow) => (
            <span className="grid min-w-48 gap-1">
              <Link
                href={`/tests/${row.id}/edit`}
                className="inline-flex min-h-6 items-center font-medium hover:underline"
              >
                {row.title}
              </Link>
              <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                <ModeChip mode={row.mode} />
                {row.questions} question{row.questions === 1 ? '' : 's'} · {row.maxMarks} marks
                {!row.yours && row.by && ` · by ${row.by}`}
                {row.helping && ' · you help'}
              </span>
            </span>
          ),
        },
        // M20b (TST-02): who it is given to without a link.
        {
          header: 'Who takes it',
          cell: (row: OwnRow) => (
            <span className="whitespace-nowrap">
              {row.everyone
                ? 'Everyone'
                : [
                    row.batches > 0 && `${row.batches} ${row.batches === 1 ? words.run : words.runs}`,
                    row.groups > 0 && `${row.groups} group${row.groups === 1 ? '' : 's'}`,
                  ]
                    .filter(Boolean)
                    .join(', ') || (row.joined > 0 ? 'By name or link' : 'By link')}
            </span>
          ),
        },
        {
          header: 'Window',
          cell: (row: OwnRow) => (
            <span className="grid gap-0.5">
              <span className="whitespace-nowrap">
                {formatDateTime(row.opensAt)} – {formatDateTime(row.closesAt)}
              </span>
              <span className="text-muted-foreground text-xs">
                {row.durationMin ? formatDuration(row.durationMin * 60) : 'No time limit'}
              </span>
            </span>
          ),
        },
        {
          header: 'Status',
          cell: (row: OwnRow) => <Badge variant={statusTone(row.state)}>{STATE_LABEL[row.state]}</Badge>,
        },
        {
          header: 'People',
          cell: (row: OwnRow) =>
            row.state === 'draft' ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <span className="grid gap-0.5">
                <span className="tabular-nums">
                  {row.handedIn.toLocaleString('en-IN')} handed in
                  {row.joined > 0 && ` · ${row.joined.toLocaleString('en-IN')} joined`}
                </span>
                {row.toGrade > 0 && (
                  <Link
                    href={`/tests/${row.id}/grade`}
                    className="text-warning inline-flex min-h-6 items-center text-xs font-medium hover:underline"
                  >
                    {row.toGrade} to grade
                  </Link>
                )}
              </span>
            ),
        },
        {
          header: '',
          className: 'w-10',
          cell: (row: OwnRow) => <AssessmentMenu row={row} base={`/tests/${row.id}`} />,
        },
      ]}
      rows={list.rows}
      rowKey={(row) => row.id}
      total={list.total}
      page={page}
      pageSize={pageSize}
      query={query}
      path="/tests"
      empty={
        filtered
          ? 'Nothing matches. Clear the search or the filters.'
          : 'No tests yet. Make the first one with New test, then share its link.'
      }
    />
  );
}
