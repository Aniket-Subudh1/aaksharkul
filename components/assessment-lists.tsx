import Link from 'next/link';
import { CheckSquareIcon, PaperPlaneTiltIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react/ssr';
import { deleteAssessment, publishResults } from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { MODE_ICON } from '@/components/new-assessment-dialog';
import { PageIcon } from '@/components/page-icon';
import { DataTable } from '@/components/data-table';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { AssessmentSummary, DisplayState, MyAttempts } from '@/lib/data/assessments';
import { assessmentPath } from '@/lib/domain/test-links';
import { formatDateTime, formatDue, formatDuration, MODE_LABEL, statusTone } from '@/lib/format';
import { pageSize } from '@/lib/schemas/common';

type Row = AssessmentSummary & { mine: MyAttempts; own?: boolean };

export const STATE_LABEL: Record<DisplayState, string> = {
  draft: 'Draft',
  upcoming: 'Not open yet',
  open: 'Open',
  late: 'Late hand-ins',
  closed: 'Closed',
  results: 'Results published',
};

export function ModeChip({ mode }: { mode: AssessmentSummary['mode'] }) {
  return (
    <span className="bg-muted inline-flex w-fit items-center gap-1 rounded-sm px-1.5 py-px text-[0.6875rem] font-medium">
      <PageIcon name={MODE_ICON[mode]} className="size-3.5" /> {MODE_LABEL[mode]}
    </span>
  );
}

const YOU: Record<MyAttempts['status'], string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Handed in',
  graded: 'Graded',
};

// When it is due, in the words a student needs (the mock-ups' Due column).
export function Due({ row, now }: { row: AssessmentSummary; now: Date }) {
  const end = row.lateUntil ?? row.closesAt;
  const [first, second] =
    row.state === 'upcoming'
      ? [`Opens ${formatDateTime(row.opensAt)}`, `Closes ${formatDateTime(row.closesAt)}`]
      : row.state === 'open'
        ? [formatDue(row.closesAt, now), formatDateTime(row.closesAt)]
        : row.state === 'late'
          ? ['Late hand-ins only', `Until ${formatDateTime(end)}`]
          : ['Closed', formatDateTime(end)];
  return (
    <span className="grid gap-0.5">
      <span className={row.state === 'open' || row.state === 'late' ? 'text-warning font-medium' : undefined}>
        {first}
      </span>
      <span className="text-muted-foreground text-xs max-sm:hidden">{second}</span>
    </span>
  );
}

// T5, T7: a student's assessments (or records, or the standalone tests they may take) with their own status, and marks once results are published.
export function StudentList({
  offeringId,
  rows,
  total,
  page,
  query,
  path,
  empty,
}: {
  // The course whose Assessments tab this is; null for Tests (M04b), where every test is on its own.
  offeringId: string | null;
  rows: Row[];
  total: number;
  page: number;
  query: Record<string, string>;
  path: string;
  empty: string;
}) {
  const now = new Date();
  const pageOf = (row: Row) => assessmentPath(row.own ? null : offeringId, row.id);
  // On a phone each row is a card of two lines: the test and its button, then when it is due and how you stand, with
  // your marks once they are out. Its kind, time and marks are on its own page.
  return (
    <DataTable
      bare
      cards
      columns={[
        {
          header: 'Assessment',
          cell: (row: Row) => (
            <span className="grid min-w-48 gap-1">
              <Link href={pageOf(row)} className="inline-flex min-h-6 items-center font-medium hover:underline">
                {row.title}
              </Link>
              <span className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs max-sm:hidden">
                <ModeChip mode={row.mode} />
                {row.durationMin ? `${formatDuration(row.durationMin * 60)} · ` : ''}
                {row.maxMarks} marks
              </span>
            </span>
          ),
        },
        { header: 'Due', cell: (row: Row) => <Due row={row} now={now} /> },
        {
          header: 'You',
          className: 'max-sm:col-start-2 max-sm:row-start-2 max-sm:justify-self-end',
          cell: (row: Row) =>
            row.state === 'upcoming' ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <span className="flex items-center gap-2">
                <Badge variant={statusTone(row.mine.status)}>{YOU[row.mine.status]}</Badge>
                {row.mine.counted !== null && (
                  <b className="font-semibold whitespace-nowrap tabular-nums sm:hidden">
                    {row.mine.counted} / {row.maxMarks}
                  </b>
                )}
              </span>
            ),
        },
        {
          header: 'Marks',
          className: 'max-sm:hidden',
          cell: (row: Row) =>
            row.mine.counted === null ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <b className="font-semibold whitespace-nowrap tabular-nums">
                {row.mine.counted} / {row.maxMarks}
              </b>
            ),
        },
        {
          header: '',
          className: 'w-24 max-sm:col-start-2 max-sm:row-start-1 max-sm:justify-self-end',
          cell: (row: Row) => (
            <Button asChild variant="outline" size="sm">
              <Link href={pageOf(row)}>
                {row.mine.counted !== null ? 'See marks' : row.mine.status === 'in_progress' ? 'Continue' : 'Open'}
              </Link>
            </Button>
          ),
        },
      ]}
      rows={rows}
      rowKey={(row) => row.id}
      total={total}
      page={page}
      pageSize={pageSize}
      query={query}
      path={path}
      empty={empty}
    />
  );
}

// A row's actions on the Assessments tab and the Tests page; `base` is the assessment's own path.
export function AssessmentMenu({
  row,
  base,
}: {
  row: Pick<AssessmentSummary, 'id' | 'title' | 'state'>;
  base: string;
}) {
  const fields = { assessmentId: row.id };
  const items: RowMenuItem[] = [
    { kind: 'link', label: 'Edit questions and settings', href: `${base}/edit`, icon: <PencilSimpleIcon /> },
    ...(row.state === 'draft'
      ? []
      : [{ kind: 'link' as const, label: 'Grade hand-ins', href: `${base}/grade`, icon: <CheckSquareIcon /> }]),
    ...(row.state === 'closed'
      ? [
          {
            kind: 'action' as const,
            label: 'Publish results',
            icon: <PaperPlaneTiltIcon />,
            action: publishResults,
            fields,
            confirm: {
              title: `Publish the results of “${row.title}”?`,
              message: 'Students who handed in see their marks and your comments, and are told.',
              confirmLabel: 'Publish results',
            },
          },
        ]
      : []),
    { kind: 'separator' },
    row.state === 'draft'
      ? {
          kind: 'action',
          label: 'Delete',
          icon: <TrashIcon />,
          destructive: true,
          action: deleteAssessment,
          fields,
          confirm: {
            title: `Delete “${row.title}”?`,
            message: 'Its questions go with it. Nobody has seen it yet.',
            confirmLabel: 'Delete',
            destructive: true,
          },
        }
      : { kind: 'disabled', label: 'Delete', icon: <TrashIcon />, reason: 'Only a draft can be deleted.' },
  ];
  return <RowMenu label={row.title} items={items} />;
}
