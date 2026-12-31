import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon, LockSimpleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveReviewMarks } from '../../../actions';
import { DataTable } from '@/components/data-table';
import { MarkBox, MarksForm } from '@/components/marks-form';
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

// M07 T8 (P4): one review's marks for each member, saved together. A member's project marks are the average of their
// reviews, part by part.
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
        description={`${formatDateTime(sheet.review.heldOn)} · ${
          sheet.parts.length === 0
            ? 'This class’s project marks are typed on the Marks tab.'
            : `out of ${formatMarks(sheet.max)}. Each student’s project marks are the average of their reviews.`
        }`}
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
          <MarksForm
            action={saveReviewMarks}
            submitLabel="Save changes"
            successMessage="Saved. The project internals follow within a minute."
            parts={sheet.parts.map((part) => part.key)}
            back={{ href: here, label: 'Done' }}
          >
            <input type="hidden" name="reviewId" value={sheet.review.id} />
            <p className="text-muted-foreground -mb-2 text-xs">
              A blank box leaves that part unmarked. Marks take up to two decimals. The figure under each name is from
              the team’s {sheet.project.mode === 'github' ? 'commits' : 'board'}, to help you weigh it.
            </p>
            {table}
          </MarksForm>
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
        ...sheet.parts.map((part) => ({
          key: part.key,
          header: `${part.name} · ${formatMarks(part.max)}`,
          className: 'min-w-24 whitespace-normal',
          cell: (row: ReviewSheet['rows'][number]) => {
            const value = row.marks[part.key];
            return editing ? (
              <MarkBox student={{ id: row.id, name: row.name }} part={part} mark={value} />
            ) : (
              <span className="tabular-nums">
                {value === undefined ? <span className="text-muted-foreground">—</span> : formatMarks(value)}
              </span>
            );
          },
        })),
        ...(sheet.parts.length > 0
          ? [
              {
                header: `Total · ${formatMarks(sheet.max)}`,
                cell: (row: ReviewSheet['rows'][number]) => {
                  const total = addedUp(sheet.parts.map((part) => row.marks[part.key]));
                  return <b className="tabular-nums">{total === null ? '—' : formatMarks(total)}</b>;
                },
              },
            ]
          : []),
      ]}
      rows={sheet.rows}
      rowKey={(row) => row.id}
      empty="The project has no members."
    />
  );
}
