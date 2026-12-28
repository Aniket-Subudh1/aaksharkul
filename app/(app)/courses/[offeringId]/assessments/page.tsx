import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { NewAssessmentDialog } from '@/components/new-assessment-dialog';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { AssessmentMenu, ModeChip, STATE_LABEL, StudentList } from '@/components/assessment-lists';
import { NewLink } from '@/components/new-link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { modeOn } from '@/lib/domain/modules';
import { listOfferingAssessments, type AssessmentList } from '@/lib/data/assessments';
import { getClassroom } from '@/lib/data/classroom';
import { assessmentPath } from '@/lib/domain/test-links';
import { formatDateTime, formatDuration, MODE_LABEL, statusTone } from '@/lib/format';
import { ASSESSMENT_MODES, ASSESSMENT_STATES } from '@/lib/schemas/assessment';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Assessments' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  mode: z.enum(ASSESSMENT_MODES).optional().catch(undefined),
  state: z.enum(ASSESSMENT_STATES).optional().catch(undefined),
  // The New assessment dialog with its type chosen (M04 decision 2).
  new: z.enum(ASSESSMENT_MODES).optional().catch(undefined),
});

export default function AssessmentsPage({ params, searchParams }: PageProps<'/courses/[offeringId]/assessments'>) {
  return <Assessments params={params} searchParams={searchParams} />;
}

async function Assessments({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/assessments'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/assessments'>['searchParams'];
}) {
  await connection();
  await requireModule('assessments');
  const modules = (await requireViewer('member')).workspace?.modules ?? [];
  const { offeringId } = await params;
  const { page, q, mode, state, new: open } = Search.parse(await searchParams);
  const [list, classroom] = await Promise.all([
    listOfferingAssessments(offeringId, { q, mode, state }, page),
    getClassroom(offeringId),
  ]);
  const base = `/courses/${offeringId}/assessments`;
  const query = { ...(q ? { q } : {}), ...(mode ? { mode } : {}), ...(state ? { state } : {}) };
  // The kind the New assessment dialog starts on: the address's, or the first this workspace has.
  const kind = [open, ...ASSESSMENT_MODES].find((m) => m !== undefined && modeOn(m, modules));
  const filtered = Boolean(q || mode || state);
  const toolbar = (
    <FilterForm
      action={base}
      submitLabel="Search"
      search={{ name: 'q', label: 'Search assessments', placeholder: 'Search assessments', defaultValue: q }}
    >
      <FilterChoice
        name="mode"
        label="Type"
        all="All types"
        options={ASSESSMENT_MODES.filter((m) => modeOn(m, modules)).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
        defaultValue={mode}
      />
      <FilterChoice
        name="state"
        label="Status"
        all="Any status"
        options={[
          ...(list.view === 'teacher' ? [{ value: 'draft', label: 'Draft' }] : []),
          { value: 'upcoming', label: 'Not open yet' },
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Closed' },
          { value: 'results', label: 'Results published' },
        ]}
        defaultValue={state}
      />
    </FilterForm>
  );
  if (list.view === 'student') {
    return (
      <Section
        icon={<PageIcon name="evaluation" className="size-8" />}
        title="Assessments"
        description="Your quizzes, tests and assignments. Marks appear when your teacher publishes them."
      >
        {toolbar}
        <SeriesLine series={list.series} />
        <StudentList
          offeringId={offeringId}
          rows={list.rows}
          total={list.total}
          page={page}
          query={query}
          path={base}
          empty={filtered ? 'Nothing matches. Clear the search or the filters.' : 'Nothing has been published yet.'}
        />
      </Section>
    );
  }
  return (
    <>
      <Section
        icon={<PageIcon name="evaluation" className="size-8" />}
        title="Assessments"
        description="Quizzes, tests, assignments and records. Students are told when you publish one."
        action={
          list.canTeach && (
            <Button asChild size="sm">
              <NewLink href={`${base}?${new URLSearchParams({ ...query, new: kind ?? 'quiz' })}`}>
                <PlusIcon /> New assessment
              </NewLink>
            </Button>
          )
        }
      >
        {toolbar}
        <SeriesLine series={list.series} />
        <TeacherTable list={list} offeringId={offeringId} page={page} query={query} filtered={filtered} />
      </Section>
      {list.canTeach && kind && (
        <NewAssessmentDialog
          key={kind}
          offeringId={offeringId}
          mode={kind}
          modules={modules}
          theory={modules.includes('evaluation') && classroom.category === 'ugc' && classroom.credits.theory > 0}
        />
      )}
    </>
  );
}

// M23 (J8): the test series given to this class, each with a page of its own: its timetable and the places across it.
function SeriesLine({ series }: { series: AssessmentList['series'] }) {
  if (series.length === 0) return null;
  return (
    <p className="bg-brand-soft/60 flex flex-wrap items-center gap-x-4 rounded-xl px-4 py-1.5 text-sm">
      <span className="text-muted-foreground">Test series</span>
      {series.map((one) => (
        <Link
          key={one.id}
          href={`/tests/series/${one.id}`}
          className="text-brand-ink inline-flex min-h-7 items-center font-medium hover:underline pointer-coarse:min-h-11"
        >
          {one.title}
        </Link>
      ))}
    </p>
  );
}

type TeacherList = Extract<AssessmentList, { view: 'teacher' }>;
type TeacherRow = TeacherList['rows'][number];

function TeacherTable({
  list,
  offeringId,
  page,
  query,
  filtered,
}: {
  list: TeacherList;
  offeringId: string;
  page: number;
  query: Record<string, string>;
  filtered: boolean;
}) {
  const base = `/courses/${offeringId}/assessments`;
  const pageOf = (row: TeacherRow) => assessmentPath(row.own ? null : offeringId, row.id);
  return (
    <DataTable
      bare
      columns={[
        {
          header: 'Assessment',
          cell: (row: TeacherRow) => (
            <span className="grid min-w-48 gap-1">
              {row.counts ? (
                <Link
                  href={`${pageOf(row)}/edit`}
                  className="inline-flex min-h-6 items-center font-medium hover:underline"
                >
                  {row.title}
                </Link>
              ) : (
                <span className="inline-flex min-h-6 items-center font-medium">{row.title}</span>
              )}
              <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                <ModeChip mode={row.mode} />
                {row.questions} question{row.questions === 1 ? '' : 's'} · {row.maxMarks} marks
              </span>
            </span>
          ),
        },
        {
          header: 'Window',
          cell: (row: TeacherRow) => (
            <span className="grid gap-0.5">
              <span className="whitespace-nowrap">
                {formatDateTime(row.opensAt)} – {formatDateTime(row.closesAt)}
              </span>
              <span className="text-muted-foreground text-xs">
                {row.durationMin ? formatDuration(row.durationMin * 60) : 'No time limit'} · {row.attemptsAllowed}{' '}
                attempt{row.attemptsAllowed === 1 ? '' : 's'}
                {row.attemptsAllowed > 1 ? `, ${row.attemptPolicy} counts` : ''}
                {row.lateUntil ? ` · late until ${formatDateTime(row.lateUntil)}` : ''}
              </span>
            </span>
          ),
        },
        {
          header: 'Status',
          cell: (row: TeacherRow) => <Badge variant={statusTone(row.state)}>{STATE_LABEL[row.state]}</Badge>,
        },
        {
          header: 'Handed in',
          cell: (row: TeacherRow) =>
            row.state === 'draft' || row.state === 'upcoming' || !row.counts ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <span className="grid gap-0.5">
                <span className="tabular-nums">
                  {row.own
                    ? row.counts.handedIn.toLocaleString('en-IN')
                    : `${row.counts.handedIn.toLocaleString('en-IN')} of ${list.enrolled.toLocaleString('en-IN')}`}
                </span>
                {row.counts.toGrade > 0 ? (
                  <Link
                    href={`${pageOf(row)}/grade`}
                    className="text-warning inline-flex min-h-6 items-center text-xs font-medium hover:underline"
                  >
                    {row.counts.toGrade} to grade
                  </Link>
                ) : (
                  row.counts.handedIn > 0 && <span className="text-muted-foreground text-xs">All graded</span>
                )}
              </span>
            ),
        },
        ...(list.rows.some((row) => row.edits)
          ? [
              {
                header: '',
                className: 'w-10',
                cell: (row: TeacherRow) => row.edits && <AssessmentMenu row={row} base={pageOf(row)} />,
              },
            ]
          : []),
      ]}
      rows={list.rows}
      rowKey={(row) => row.id}
      total={list.total}
      page={page}
      pageSize={pageSize}
      query={query}
      path={base}
      empty={
        filtered
          ? 'Nothing matches. Clear the search or the filters.'
          : 'No assessments yet. Create the first quiz or assignment with New assessment.'
      }
    />
  );
}
