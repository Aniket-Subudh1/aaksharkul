import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon, LockSimpleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveReviewMarks } from '../../../actions';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { getReviewSheet, type ReviewSheet } from '@/lib/data/projects';
import { addedUp } from '@/lib/domain/evaluation';
import { formatDateTime, formatMarks } from '@/lib/format';

export const metadata: Metadata = { title: 'Review' };

// The marks are text until Edit marks is pressed.
const Search = z.object({ edit: z.literal('1').optional().catch(undefined) });

export default function ReviewPage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/projects/[projectId]/reviews/[reviewId]'>) {
  return <Review params={params} searchParams={searchParams} />;
}

// M07 T8 (P4): one review's marks — the policy's project rubric per member, saved together. Each member's project
// internal is the criterion-by-criterion average of their reviews.
async function Review({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/projects/[projectId]/reviews/[reviewId]'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/projects/[projectId]/reviews/[reviewId]'>['searchParams'];
}) {
  await connection();
  await requireModule('projects');
  const { offeringId, projectId, reviewId } = await params;
  const sheet = await getReviewSheet(offeringId, projectId, reviewId);
  const { edit } = Search.parse(await searchParams);
  const editing = edit === '1' && sheet.canEdit;
  const here = `/courses/${offeringId}/projects/${projectId}/reviews/${reviewId}`;
  const table = <Grid sheet={sheet} editing={editing} />;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={`/courses/${offeringId}/projects/${projectId}`}>
          <ArrowLeftIcon /> {sheet.project.title}
        </Link>
      </Button>
      <Section
        icon={<PageIcon name="evaluation" className="size-8" />}
        title={sheet.review.title}
        description={`${formatDateTime(sheet.review.heldOn)} · out of ${formatMarks(sheet.max)}, by the marking policy’s project rubric. The external relevance, report and defence marks come from the exam section.`}
        action={
          <>
            {sheet.review.session && (
              <Button asChild variant="outline">
                <Link href={`/courses/${offeringId}/live/${sheet.review.session.id}`}>Live class</Link>
              </Button>
            )}
            {sheet.canEdit && !editing && (
              <Button asChild>
                <Link href={`${here}?edit=1`} scroll={false}>
                  Edit marks
                </Link>
              </Button>
            )}
          </>
        }
      >
        {sheet.locked && (
          <p className="text-muted-foreground flex items-center gap-1.5 text-[0.8125rem]">
            <LockSimpleIcon className="size-4" /> The marks of this class are locked, so the review cannot change.
          </p>
        )}
        {editing ? (
          <ActionForm
            stickyFooter
            action={saveReviewMarks}
            submitLabel="Save changes"
            successMessage="Saved. The project internals follow within a minute."
            secondary={
              <Button asChild variant="outline">
                <Link href={here} scroll={false}>
                  Done
                </Link>
              </Button>
            }
          >
            <input type="hidden" name="reviewId" value={sheet.review.id} />
            <p className="text-muted-foreground -mb-2 text-xs">
              A blank box leaves that criterion unmarked. Marks take up to two decimals. The figure under each name is
              from the team’s {sheet.project.mode === 'github' ? 'commits' : 'board'}, to help you weigh it.
            </p>
            {table}
          </ActionForm>
        ) : (
          table
        )}
      </Section>
    </>
  );
}

function Grid({ sheet, editing }: { sheet: ReviewSheet; editing: boolean }) {
  return (
    <DataTable
      bare
      columns={[
        {
          header: 'Member',
          cell: (row) => (
            <span className="grid min-w-36">
              <span className="font-semibold">{row.name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {row.rollNo}
                {row.figure && ` · ${row.figure}`}
              </span>
              {editing && <input type="hidden" name="student[]" value={row.id} />}
            </span>
          ),
        },
        ...sheet.criteria.map((criterion) => ({
          header: `${criterion.label} · ${formatMarks(criterion.max)}`,
          className: 'min-w-24 whitespace-normal',
          cell: (row: ReviewSheet['rows'][number]) => {
            const value = row.marks[criterion.key];
            const box = `mark-${row.id}-${criterion.key}`;
            return editing ? (
              <span data-field={box} className="grid gap-1">
                <NumberInput
                  name="mark[]"
                  min={0}
                  max={criterion.max}
                  step={0.01}
                  defaultValue={value ?? ''}
                  aria-label={`${row.name}, ${criterion.label}, out of ${formatMarks(criterion.max)}`}
                  className="w-18 text-right"
                />
                <FieldErrors name={box} />
              </span>
            ) : (
              <span className="tabular-nums">
                {value === undefined ? <span className="text-muted-foreground">—</span> : formatMarks(value)}
              </span>
            );
          },
        })),
        {
          header: `Total · ${formatMarks(sheet.max)}`,
          cell: (row) => {
            const total = addedUp(sheet.criteria.map((c) => row.marks[c.key]));
            return <b className="tabular-nums">{total === null ? '—' : formatMarks(total)}</b>;
          },
        },
      ]}
      rows={sheet.rows}
      rowKey={(row) => row.id}
      empty="The project has no members."
    />
  );
}
