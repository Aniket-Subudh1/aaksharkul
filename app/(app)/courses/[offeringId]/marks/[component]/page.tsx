import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveEnteredMarks } from '../actions';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { NumberInput } from '@/components/number-input';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { getMarksSheet, type MarkedIn, type MarksSheet } from '@/lib/data/marks';
import { addedUp } from '@/lib/domain/evaluation';
import { COMPONENT_LABEL, formatMarks, formatPct } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import { COMPONENTS } from '@/lib/schemas/exams';

export const metadata: Metadata = { title: 'Marks' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  // The marks are text until Edit marks is pressed.
  edit: z.literal('1').optional().catch(undefined),
});

export default function EnterMarksPage({ params, searchParams }: PageProps<'/courses/[offeringId]/marks/[component]'>) {
  return <EnterMarks params={params} searchParams={searchParams} />;
}

// M06 T4 (Q-41, mock-up M2 A): the parts of a component that people fill in, for ten students a page, saved together. A
// head of department, or anyone once marks are locked, reads them.
async function EnterMarks({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/marks/[component]'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/marks/[component]'>['searchParams'];
}) {
  await connection();
  await requireModule('evaluation');
  const { offeringId, component: raw } = await params;
  const component = z.enum(COMPONENTS).safeParse(raw);
  if (!component.success) notFound();
  const { page, q, edit } = Search.parse(await searchParams);
  const sheet = await getMarksSheet(offeringId, { q, enter: component.data }, page);
  const kind = sheet?.components.find(({ key }) => key === component.data);
  const parts = kind?.parts.filter(({ source }) => source === 'entered' || source === 'reviews') ?? [];
  if (!sheet || parts.length === 0) notFound();
  const typed = parts.filter(({ source }) => source === 'entered');
  const base = `/courses/${offeringId}/marks/${component.data}`;
  const canEdit = sheet.canTeach && !sheet.locked && typed.length > 0 && sheet.rows.length > 0;
  const editing = edit === '1' && canEdit;
  const query = { ...(q && { q }), ...(editing && { edit: '1' }) };
  const here = (more: Record<string, string>) => `${base}?${new URLSearchParams({ ...more, page: String(page) })}`;
  const table = <Grid sheet={sheet} parts={parts} base={base} page={page} query={query} editing={editing} />;
  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2">
        <Link href={`/courses/${offeringId}/marks`}>
          <ArrowLeftIcon /> Internal marks
        </Link>
      </Button>
      <Section
        icon={<PageIcon name={component.data === 'practice' ? 'lab' : 'projects'} className="size-8" />}
        title={`${COMPONENT_LABEL[component.data]} marks`}
        description={`Out of ${formatMarks(outOf(parts))}, by the class’s marking policy.`}
        action={
          canEdit &&
          !editing && (
            <Button asChild>
              <Link href={here({ ...query, edit: '1' })} scroll={false}>
                Edit marks
              </Link>
            </Button>
          )
        }
      >
        <FilterForm
          action={base}
          submitLabel="Search"
          search={{ name: 'q', label: 'Search students', placeholder: 'Search roll number or name', defaultValue: q }}
        />
        {parts.length > typed.length && (
          <p className="text-muted-foreground text-[0.8125rem]">
            {typed.length > 0
              ? `${parts
                  .filter(({ source }) => source === 'reviews')
                  .map(({ name }) => name)
                  .join(', ')}: the average`
              : 'Each part is the average'}{' '}
            of the student’s project reviews. Mark a review on the{' '}
            <Link href={`/courses/${offeringId}/projects`} className="text-primary font-medium hover:underline">
              Projects
            </Link>{' '}
            tab.
          </p>
        )}
        {sheet.locked && (
          <p className="text-muted-foreground flex items-center gap-1.5 text-[0.8125rem]">
            <PageIcon name="locked" className="size-4" /> The marks of this class are locked, so nothing here can
            change.
          </p>
        )}
        {editing ? (
          <ActionForm
            stickyFooter
            action={saveEnteredMarks}
            submitLabel="Save changes"
            successMessage="Saved. The internal marks follow within a minute."
            secondary={
              <Button asChild variant="outline">
                <Link href={here(q ? { q } : {})} scroll={false}>
                  Done
                </Link>
              </Button>
            }
          >
            <input type="hidden" name="offeringId" value={offeringId} />
            <input type="hidden" name="component" value={component.data} />
            {typed.map((part) => (
              <input key={part.key} type="hidden" name="part[]" value={part.key} />
            ))}
            <p className="text-muted-foreground -mb-2 text-xs">
              A blank box keeps that student’s mark open. Marks take up to two decimals.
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

const outOf = (parts: MarkedIn['parts']) => parts.reduce((sum, part) => sum + part.max, 0);

function Grid({
  sheet,
  parts,
  base,
  page,
  query,
  editing,
}: {
  sheet: MarksSheet;
  parts: MarkedIn['parts'];
  base: string;
  page: number;
  query: Record<string, string>;
  editing: boolean;
}) {
  return (
    <DataTable
      bare
      columns={[
        {
          header: 'Student',
          cell: (row) => (
            <span className="grid min-w-36">
              <span className="font-semibold">{row.name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {row.rollNo}
                {row.labRecordPct !== null && ` · Lab records ${formatPct(Math.round(row.labRecordPct))}`}
              </span>
              {editing && <input type="hidden" name="student[]" value={row.id} />}
            </span>
          ),
        },
        ...parts.map((part) => ({
          header: `${part.name} · ${formatMarks(part.max)}`,
          // Long names wrap onto two lines, so the whole grid fits a laptop screen.
          className: 'min-w-24 whitespace-normal',
          cell: (row: MarksSheet['rows'][number]) => {
            const value = row.parts[part.key] ?? null;
            const box = `mark-${row.id}-${part.key}`;
            return (
              <span data-field={box} className="grid gap-1">
                {editing && part.source === 'entered' ? (
                  <>
                    <NumberInput
                      name="mark[]"
                      min={0}
                      max={part.max}
                      step={0.01}
                      defaultValue={value ?? ''}
                      aria-label={`${row.name}, ${part.name}, out of ${formatMarks(part.max)}`}
                      className="w-18 text-right"
                    />
                    <FieldErrors name={box} />
                  </>
                ) : (
                  <span className="tabular-nums">
                    {value === null ? <span className="text-muted-foreground">—</span> : formatMarks(value)}
                  </span>
                )}
              </span>
            );
          },
        })),
        {
          header: `Total · ${formatMarks(outOf(parts))}`,
          cell: (row) => {
            const total = addedUp(parts.map((part) => row.parts[part.key]));
            return <b className="tabular-nums">{total === null ? '—' : formatMarks(total)}</b>;
          },
        },
      ]}
      rows={sheet.rows}
      rowKey={(row) => row.id}
      total={sheet.total}
      page={page}
      pageSize={pageSize}
      query={query}
      path={base}
      empty={query.q ? 'No student matches. Clear the search.' : 'Nobody is enrolled in this class yet.'}
    />
  );
}
