import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowsClockwiseIcon, CaretDownIcon, WarningIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { requestRecompute } from './actions';
import { ActionForm } from '@/components/action-form';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { PageIcon } from '@/components/page-icon';
import { Section } from '@/components/section';
import { TrendChart } from '@/components/trend-chart';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { requireModule } from '@/lib/auth/modules';
import { getMarksSheet, getMyMarks, type MarksSheet, type MyMarks } from '@/lib/data/marks';
import { getClassroom } from '@/lib/data/classroom';
import { cn } from '@/lib/cn';
import { COMPONENT_LABEL, formatDateTime, formatMarks, formatPct, MODE_LABEL, TREND_LABEL } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';
import type { PartSource } from '@/lib/schemas/marking';
import type { Trend } from '@/lib/schemas/marks';

export const metadata: Metadata = { title: 'Marks' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  show: z.enum(['dropping', 'incomplete']).optional().catch(undefined),
});

export default function MarksPage({ params, searchParams }: PageProps<'/courses/[offeringId]/marks'>) {
  return <Marks params={params} searchParams={searchParams} />;
}

// M06 T4 (CE-09, DSH-02): the class's internal marks for its teachers and the head of department (mock-up M1 A), or a
// student's own (M3).
async function Marks({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/marks'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/marks'>['searchParams'];
}) {
  await connection();
  await requireModule('evaluation');
  const { offeringId } = await params;
  const classroom = await getClassroom(offeringId);
  if (classroom.access === 'learn') {
    const mine = await getMyMarks(offeringId);
    return mine ? <MyMarksView marks={mine} /> : <NoPolicy />;
  }
  const { page, q, show } = Search.parse(await searchParams);
  const sheet = await getMarksSheet(offeringId, { q, show }, page);
  if (!sheet) return <NoPolicy />;
  return <ClassMarks offeringId={offeringId} sheet={sheet} page={page} q={q} show={show} />;
}

const NoPolicy = () => (
  <Section
    icon={<PageIcon name="marks" className="size-8" />}
    title="Internal marks"
    description="By the class’s marking policy, which says what its marks are made of."
  >
    <p className="text-muted-foreground text-sm">
      This class has no marking policy yet, so its marks are not worked out.
    </p>
  </Section>
);

const TONE: Record<Trend, string> = {
  rising: 'text-success',
  dropping: 'text-destructive',
  steady: 'text-muted-foreground',
  insufficient: 'text-muted-foreground',
};

function TrendBadge({ trend }: { trend: Trend }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-[0.6875rem] font-medium whitespace-nowrap before:size-1.5 before:rounded-full before:bg-current',
        TONE[trend],
      )}
    >
      {TREND_LABEL[trend]}
    </span>
  );
}

// What a teacher or a review fills in by hand stands on a page of its own; the rest is worked out.
const byHand = ({ source }: { source: PartSource }) => source === 'entered' || source === 'reviews';
const workedOut = (sheet: MarksSheet) =>
  sheet.components.flatMap((component) => component.parts.filter((part) => !byHand(part)));

const marksOrDash = (value: number | null | undefined) =>
  value === null || value === undefined ? <span className="text-muted-foreground">—</span> : formatMarks(value);

function ClassMarks({
  offeringId,
  sheet,
  page,
  q,
  show,
}: {
  offeringId: string;
  sheet: MarksSheet;
  page: number;
  q: string | undefined;
  show: 'dropping' | 'incomplete' | undefined;
}) {
  const base = `/courses/${offeringId}/marks`;
  const query = { ...(q ? { q } : {}), ...(show ? { show } : {}) };
  const { counts } = sheet;
  const tiles: { icon: ReactNode; value: string; label: string; tone?: string }[] = [
    { icon: <PageIcon name="students" className="size-7" />, value: String(counts.students), label: 'Students' },
    {
      icon: <PageIcon name="complete" className="size-7" />,
      value: `${counts.complete} of ${counts.students}`,
      label: 'Complete',
    },
    {
      icon: <PageIcon name="dropping" className="size-7" />,
      value: String(counts.dropping),
      label: 'Dropping',
      tone: counts.dropping > 0 ? 'text-destructive' : undefined,
    },
    {
      icon: <PageIcon name="chart" className="size-7" />,
      value: counts.averagePct === null ? '—' : formatPct(counts.averagePct),
      label: 'Average internal',
    },
  ];
  const filledIn = sheet.components.filter((component) => component.parts.some(byHand));
  const parts = workedOut(sheet);
  return (
    <Section
      icon={<PageIcon name="marks" className="size-8" />}
      title="Internal marks"
      description="By the class’s marking policy: from published results and live classes, and what teachers fill in."
      action={
        <>
          {filledIn.map((c) => (
            <Button key={c.key} asChild variant="outline" size="sm">
              <Link href={`${base}/${c.key}`}>{COMPONENT_LABEL[c.key]} marks</Link>
            </Button>
          ))}
          {sheet.canTeach && !sheet.locked && (
            <ActionForm
              action={requestRecompute}
              submitLabel="Work them out again"
              submitVariant="outline"
              submitSize="sm"
              submitIcon={<ArrowsClockwiseIcon />}
            >
              <input type="hidden" name="offeringId" value={offeringId} />
            </ActionForm>
          )}
        </>
      }
    >
      <p className="text-muted-foreground -mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {sheet.computedAt
          ? `Worked out ${formatDateTime(sheet.computedAt)}. They follow every published result, class and mark filled in within a minute.`
          : 'Not worked out yet. They appear within a minute of the first published result, class or mark filled in.'}
        {sheet.locked && (
          <span className="text-foreground inline-flex items-center gap-1 font-medium">
            <PageIcon name="locked" className="size-3.5" /> Locked: nothing here changes.
          </span>
        )}
      </p>
      <dl className="grid grid-cols-4 gap-1.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="ring-border/70 flex items-center gap-3 rounded-md px-3.5 py-3 ring-1 max-sm:px-2 max-sm:py-2 max-sm:text-center"
          >
            <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md max-sm:hidden">
              {tile.icon}
            </span>
            <div className="grid min-w-0 max-sm:w-full">
              <dd className={cn('text-lg leading-tight font-semibold tabular-nums max-sm:text-sm', tile.tone)}>
                {tile.value}
              </dd>
              <dt className="text-muted-foreground order-first truncate text-xs">{tile.label}</dt>
            </div>
          </div>
        ))}
      </dl>
      {parts.length > 0 && <WhatCounts sheet={sheet} />}
      <FilterForm
        action={base}
        submitLabel="Search"
        search={{ name: 'q', label: 'Search students', placeholder: 'Search roll number or name', defaultValue: q }}
      >
        <FilterChoice
          name="show"
          label="Show"
          all="All students"
          options={[
            { value: 'dropping', label: 'Dropping' },
            { value: 'incomplete', label: 'Not complete' },
          ]}
          defaultValue={show}
        />
      </FilterForm>
      <DataTable
        bare
        columns={[
          {
            header: 'Student',
            cell: (row) => (
              <span className="grid min-w-36">
                <span className="font-semibold">{row.name}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{row.rollNo}</span>
              </span>
            ),
          },
          ...parts.map((part) => ({
            header: `${part.name} · ${formatMarks(part.max)}`,
            cell: (row: MarksSheet['rows'][number]) => (
              <span className="tabular-nums">{marksOrDash(row.parts[part.key])}</span>
            ),
          })),
          ...sheet.components.map((c) => ({
            header: `${COMPONENT_LABEL[c.key]} · ${formatMarks(c.max)}`,
            cell: (row: MarksSheet['rows'][number]) => (
              <b className="tabular-nums">{marksOrDash(row.components[c.key])}</b>
            ),
          })),
          {
            header: 'Trend',
            cell: (row) =>
              row.trend ? (
                <span className="flex items-center gap-2">
                  <TrendChart points={row.points} trend={row.trend} />
                  <TrendBadge trend={row.trend} />
                </span>
              ) : (
                <span className="text-muted-foreground whitespace-nowrap">Not worked out yet</span>
              ),
          },
        ]}
        rows={sheet.rows}
        rowKey={(row) => row.id}
        total={sheet.total}
        page={page}
        pageSize={pageSize}
        query={query}
        path={base}
        empty={
          q || show ? 'No student matches. Clear the search or the filter.' : 'Nobody is enrolled in this class yet.'
        }
      />
    </Section>
  );
}

// What feeds each part that is worked out (Q-41): the assessments set to count toward it, or the classes behind
// attendance.
function WhatCounts({ sheet }: { sheet: MarksSheet }) {
  const notCounted = sheet.notCounted;
  const parts = workedOut(sheet).map((part) => ({ ...part, counting: sheet.counting[part.key] ?? [] }));
  const empty = parts.filter((part) => part.source === 'assessments' && part.counting.length === 0).length;
  return (
    <details data-slot="fold" className="group/fold">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-[0.8125rem] font-medium sm:hidden [&::-webkit-details-marker]:hidden">
        <span>
          What counts
          {empty > 0 && (
            <span className="text-warning font-normal">
              {' '}
              · {empty} {empty === 1 ? 'part has' : 'parts have'} nothing yet
            </span>
          )}
        </span>
        <CaretDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180"
        />
      </summary>
      <div className="grid gap-2">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {parts.map((part) => (
            <div key={part.key} className="ring-border/70 grid content-start gap-1.5 rounded-md p-3 ring-1">
              <p className="flex items-baseline justify-between gap-2">
                <b className="text-[0.8125rem] font-semibold">{part.name}</b>
                <span className="text-muted-foreground text-xs tabular-nums">out of {formatMarks(part.max)}</span>
              </p>
              {part.source === 'attendance' ? (
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {sheet.classesHeld === 0
                    ? 'No live class held yet.'
                    : `${sheet.classesHeld} live class${sheet.classesHeld === 1 ? '' : 'es'} held.`}{' '}
                  {part.bands.map((b) => `${formatPct(b.minPct)} → ${formatMarks(b.marks)}`).join(', ')}.
                </p>
              ) : part.counting.length === 0 ? (
                <p className="text-warning flex gap-1.5 text-xs leading-relaxed">
                  <WarningIcon className="mt-0.5 size-3.5 shrink-0" />
                  Nothing counts toward it yet. Choose it in an assessment’s settings.
                </p>
              ) : (
                <ul className="text-muted-foreground grid gap-0.5 text-xs">
                  {part.counting.map((a) => (
                    <li key={a.id}>
                      {a.title} · {MODE_LABEL[a.mode].toLowerCase()} · {formatMarks(a.maxMarks)} marks
                      {a.state === 'draft' ? ' · draft' : a.state === 'published' ? ' · results not out' : ''}
                    </li>
                  ))}
                </ul>
              )}
              {part.best !== null && (
                <p className="text-muted-foreground text-xs">
                  {part.best === 1 ? 'A student’s best one counts.' : `A student’s best ${part.best} count.`}
                </p>
              )}
            </div>
          ))}
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Each assessment chooses its part in its settings. Several in one part count equally, and a missed one counts
          0.
          {notCounted > 0 &&
            ` ${notCounted} published assessment${notCounted === 1 ? ' counts' : 's count'} toward nothing; they show in the trend.`}
        </p>
      </div>
    </details>
  );
}

function Bar({ label, note, marks, max }: { label: string; note?: string; marks: number | null; max: number }) {
  return (
    <div className="grid gap-1.5">
      <p className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
        <span className="min-w-0">
          {label}
          {note && <span className="text-muted-foreground text-xs"> · {note}</span>}
        </span>
        <b className="shrink-0 tabular-nums">
          {marks === null ? <span className="text-muted-foreground font-normal">—</span> : formatMarks(marks)} /{' '}
          {formatMarks(max)}
        </b>
      </p>
      <Progress value={marks === null ? 0 : (100 * marks) / max} aria-label={`${label}: ${marks ?? 0} of ${max}`} />
    </div>
  );
}

const COMPONENT_ICON = { theory: 'evaluation', practice: 'lab', project: 'projects' } as const;
type MyPart = MyMarks['components'][number]['parts'][number];

// What stands behind a part of a student's marks.
function behind({ source, assessments, best }: MyPart, attendance: MyMarks['attendance']): string {
  if (source === 'entered') return 'marked by your teacher';
  if (source === 'reviews') return 'the average of your project reviews';
  if (source === 'attendance') {
    const { attended, held, pct } = attendance;
    return held === 0
      ? 'no live class held yet'
      : `${attended} of ${held} classes${pct === null ? '' : ` · ${formatPct(pct)}`}`;
  }
  if (assessments.length === 0) return 'nothing published counts toward it yet';
  return [
    ...assessments.map(
      (a) => `${a.title} ${a.counted === null ? 'missed' : `${formatMarks(a.counted)} / ${formatMarks(a.maxMarks)}`}`,
    ),
    ...(best !== null && best < assessments.length ? [`the best ${best === 1 ? 'one counts' : `${best} count`}`] : []),
  ].join(' · ');
}

// M3: a student's own marks: each part with what stands behind it, the total so far and their trend. Nothing about
// classmates.
function MyMarksView({ marks }: { marks: MyMarks }) {
  const total = marks.components.reduce((sum, c) => sum + (c.marks ?? 0), 0);
  const max = marks.components.reduce((sum, c) => sum + c.max, 0);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-4">
        {marks.components.map((component) => (
          <Section
            key={component.key}
            icon={<PageIcon name={COMPONENT_ICON[component.key]} className="size-8" />}
            title={`${COMPONENT_LABEL[component.key]} · ${
              component.marks === null
                ? 'not complete yet'
                : `${formatMarks(component.marks)} of ${formatMarks(component.max)}`
            }`}
            description={
              component.externalMax === 0
                ? 'There is no exam in it.'
                : `The exam adds the other ${formatMarks(component.externalMax)}, from the exam section.`
            }
          >
            <div className="grid gap-4">
              {component.parts.map((part) => (
                <Bar
                  key={part.key}
                  label={part.name}
                  marks={part.marks}
                  max={part.max}
                  note={behind(part, marks.attendance)}
                />
              ))}
            </div>
          </Section>
        ))}
      </div>
      <div className="grid gap-4">
        <section className="surface grid gap-2 p-4 sm:p-5">
          <p className="eyebrow">Internal so far</p>
          <p className="text-3xl font-semibold tabular-nums">
            {formatMarks(total)}{' '}
            <span className="text-muted-foreground text-base font-normal">of {formatMarks(max)}</span>
          </p>
          <p className="text-muted-foreground text-[0.8125rem]">
            {marks.complete
              ? `Complete: ${marks.internalPct === null ? '' : formatPct(marks.internalPct)} of the internal marks.`
              : 'Some parts are still open; they fill in as results are published and your teacher marks them.'}
          </p>
          {marks.computedAt && (
            <p className="text-muted-foreground text-xs">Worked out {formatDateTime(marks.computedAt)}.</p>
          )}
        </section>
        <section className="surface grid gap-2 p-4 sm:p-5">
          <p className="flex items-center justify-between gap-2">
            <b className="text-[0.9375rem] font-semibold">Your trend</b>
            {marks.trend && <TrendBadge trend={marks.trend} />}
          </p>
          {marks.trend ? (
            <TrendChart points={marks.points} trend={marks.trend} wide />
          ) : (
            <p className="text-muted-foreground text-[0.8125rem]">Not worked out yet.</p>
          )}
          <p className="text-muted-foreground text-xs">
            Your latest published results, oldest first. Results that count toward no part show here too.
          </p>
        </section>
      </div>
    </div>
  );
}
