import { type ReactNode } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowsClockwiseIcon, WarningIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { requestRecompute, saveEnteredMarks } from './actions';
import { ActionForm } from '@/components/action-form';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { Export } from '@/components/export-window';
import { FilterForm } from '@/components/filter-form';
import { CardLabel, MarkBox, MarksForm } from '@/components/marks-form';
import { PageIcon } from '@/components/page-icon';
import { Fold, Section } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { TrendChart } from '@/components/trend-chart';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { requireModule } from '@/lib/auth/modules';
import {
  getMarksSheet,
  getMyMarks,
  getStudentMarks,
  type MarkedIn,
  type MarksSheet,
  type MyMarks,
  type StudentMarks,
} from '@/lib/data/marks';
import { getClassroom } from '@/lib/data/classroom';
import { cn } from '@/lib/cn';
import { addedUp } from '@/lib/domain/evaluation';
import { COMPONENT_LABEL, formatDate, formatDateTime, formatMarks, formatPct, TREND_LABEL } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { COMPONENT_WORD, COMPONENTS, type Component } from '@/lib/schemas/exams';
import type { PartSource } from '@/lib/schemas/marking';
import type { Trend } from '@/lib/schemas/marks';

export const metadata: Metadata = { title: 'Marks' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  show: z.enum(['dropping', 'incomplete']).optional().catch(undefined),
  // The kind of teaching whose marks are being typed; else they are text.
  enter: z.enum(COMPONENTS).optional().catch(undefined),
  // The one whose marks are open in the side panel.
  student: objectId.optional().catch(undefined),
});
const n = (count: number) => count.toLocaleString('en-IN');
// More parts than these fit neither side by side nor above the table: what counts is folded then, and each kind's total
// stands for its parts, which the student's side panel has. A student's own start folded on a phone.
const MOST_PARTS = 6;
const hasMany = (kinds: { parts: unknown[] }[]) => kinds.flatMap((kind) => kind.parts).length > MOST_PARTS;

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
  const { page, q, show, enter, student } = Search.parse(await searchParams);
  const [sheet, one] = await Promise.all([
    getMarksSheet(offeringId, { q, show, enter }, page),
    student && !enter ? getStudentMarks(offeringId, student) : null,
  ]);
  if (!sheet) return <NoPolicy />;
  return <ClassMarks offeringId={offeringId} sheet={sheet} one={one} page={page} q={q} show={show} enter={enter} />;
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

// What a teacher types, or a review gives, against what is worked out from tests and classes.
const byHand = ({ source }: { source: PartSource }) => source === 'entered' || source === 'reviews';
const workedOut = (sheet: MarksSheet) =>
  sheet.components.flatMap((component) => component.parts.filter((part) => !byHand(part)));

const marksOrDash = (value: number | null | undefined) =>
  value === null || value === undefined ? <span className="text-muted-foreground">—</span> : formatMarks(value);
type SheetRow = MarksSheet['rows'][number];

function ClassMarks({
  offeringId,
  sheet,
  one,
  page,
  q,
  show,
  enter,
}: {
  offeringId: string;
  sheet: MarksSheet;
  // The student open in the side panel.
  one: StudentMarks | null;
  page: number;
  q: string | undefined;
  show: 'dropping' | 'incomplete' | undefined;
  enter: Component | undefined;
}) {
  const base = `/courses/${offeringId}/marks`;
  const query = { ...(q && { q }), ...(show && { show }) };
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `${base}?${params}` : base;
  };
  const { counts, policy, locked } = sheet;
  const many = hasMany(sheet.components);
  const canType = sheet.canTeach && !locked;
  const typed = canType ? sheet.components.filter((one) => one.parts.some((part) => part.source === 'entered')) : [];
  const entering = typed.find((one) => one.key === enter);
  const search = (rest: Record<string, string>, children?: ReactNode) => (
    <FilterForm
      action={base}
      submitLabel="Search"
      search={{ name: 'q', label: 'Search students', placeholder: 'Search roll number or name', defaultValue: q }}
    >
      {Object.entries(rest).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
    </FilterForm>
  );
  if (entering) {
    return (
      <Section
        icon={<PageIcon name={COMPONENT_ICON[entering.key]} className="size-8" />}
        title={`${COMPONENT_LABEL[entering.key]} marks`}
        description="A box left empty keeps that student’s mark open. Marks take up to two decimals."
      >
        {search({ enter: entering.key })}
        <EnterMarks offeringId={offeringId} sheet={sheet} kind={entering} base={base} page={page} q={q} />
      </Section>
    );
  }
  const tiles = [
    {
      label: 'Complete',
      value: n(counts.complete),
      of: `of ${n(counts.students)}`,
      pct: counts.students > 0 ? (100 * counts.complete) / counts.students : 0,
      line:
        counts.complete < counts.students
          ? `${n(counts.students - counts.complete)} with marks missing`
          : 'All marks are in',
    },
    {
      label: 'Average',
      value: counts.averagePct === null ? '—' : formatPct(counts.averagePct),
      pct: counts.averagePct ?? 0,
      line: 'Of the internal marks',
    },
    {
      label: 'Dropping',
      value: n(counts.dropping),
      of: counts.dropping === 1 ? 'student' : 'students',
      line: 'Their last results fall',
    },
  ];
  return (
    <Section
      icon={<PageIcon name="marks" className="size-8" />}
      title="Internal marks"
      description={
        sheet.computedAt
          ? `Worked out ${formatDateTime(sheet.computedAt)}.`
          : 'They appear within a minute of the first published result, class or mark typed.'
      }
      action={
        <>
          <Export kinds={['internalMarks', 'markParts', 'attendance']} of={{ offeringId }} path={at({})} />
          {canType && (
            <ActionForm
              action={requestRecompute}
              submitLabel="Work it out again"
              submitVariant="outline"
              submitIcon={<ArrowsClockwiseIcon />}
            >
              <input type="hidden" name="offeringId" value={offeringId} />
            </ActionForm>
          )}
          {typed.map((one) => (
            <Button key={one.key} asChild>
              <Link href={`${base}?enter=${one.key}`} scroll={false}>
                {typed.length > 1 ? `Enter ${COMPONENT_WORD[one.key]} marks` : 'Enter marks'}
              </Link>
            </Button>
          ))}
        </>
      }
    >
      {locked && (
        <p className="bg-brand-soft/70 flex items-center gap-2.5 rounded-2xl px-4 py-3 text-sm">
          <PageIcon name="locked" className="size-5 shrink-0" />
          <span>
            <b className="font-semibold">Locked {formatDate(locked.at)}</b> by {locked.by}.
            <span className="max-sm:hidden"> Nothing here changes until the exam section unlocks it.</span>
          </span>
        </p>
      )}
      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="bg-muted/60 grid min-w-0 content-start gap-1 rounded-2xl px-3 py-2.5 sm:gap-1.5 sm:px-4 sm:py-3.5"
          >
            <dt className="eyebrow truncate">{tile.label}</dt>
            <dd className="grid gap-1.5">
              <span className="text-muted-foreground text-sm whitespace-nowrap">
                <b className="text-foreground mr-0.5 text-lg leading-none font-semibold tracking-[-0.045em] tabular-nums sm:text-[1.625rem]">
                  {tile.value}
                </b>{' '}
                <span className="max-sm:hidden">{tile.of}</span>
              </span>
              {tile.pct !== undefined && (
                <Progress value={tile.pct} aria-hidden="true" className="bg-border h-1 max-sm:hidden" />
              )}
              <span className="text-muted-foreground truncate text-[0.8125rem] max-sm:hidden">{tile.line}</span>
            </dd>
          </div>
        ))}
      </dl>
      <WhatCounts sheet={sheet} policy={policy} folded={many} />
      {search(
        {},
        <FilterChoice
          name="show"
          label="Show"
          all="All students"
          options={[
            { value: 'dropping', label: 'Dropping' },
            { value: 'incomplete', label: 'Not complete' },
          ]}
          defaultValue={show}
        />,
      )}
      <DataTable
        bare
        cards
        columns={[
          studentColumn(sheet, (id) => at({ student: id })),
          ...sheet.components.flatMap((kind) => {
            // One part alone is its own total.
            const total = many || kind.parts.length > 1;
            return [
              ...(many ? [] : kind.parts).map((part) => ({
                key: part.key,
                header: part.name,
                note: `of ${formatMarks(part.max)}`,
                className: cn('whitespace-normal', total ? 'max-xl:hidden' : 'max-sm:hidden'),
                cell: (row: SheetRow) => <span className="tabular-nums">{marksOrDash(row.parts[part.key])}</span>,
              })),
              ...(total
                ? [
                    {
                      key: `total-${kind.key}`,
                      header: COMPONENT_LABEL[kind.key],
                      note: `of ${formatMarks(kind.max)}`,
                      className: 'max-sm:hidden',
                      cell: (row: SheetRow) => (
                        <b className="font-semibold tabular-nums">{marksOrDash(row.components[kind.key])}</b>
                      ),
                    },
                  ]
                : []),
            ];
          }),
          {
            header: 'Internal',
            className: 'max-sm:col-start-2 max-sm:row-start-1 max-sm:self-start max-sm:text-right',
            cell: (row) => (
              <span className="grid">
                <b className="font-semibold tabular-nums">
                  {row.internalPct === null ? '—' : formatPct(row.internalPct)}
                </b>
                {!row.complete && <span className="text-warning text-xs whitespace-nowrap">Not complete</span>}
              </span>
            ),
          },
          {
            header: 'Trend',
            className: 'max-md:hidden',
            cell: (row) =>
              row.trend ? (
                <span className="flex items-center gap-2">
                  <TrendChart points={row.points} trend={row.trend} />
                  <TrendBadge trend={row.trend} />
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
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
      {one && (
        <SidePanel title={one.name} description={one.rollNo} closeHref={at({})}>
          <StudentPanel marks={one} />
        </SidePanel>
      )}
    </Section>
  );
}

// One student's marks: each part with what stands behind it, as the student sees them too.
function StudentPanel({ marks }: { marks: StudentMarks }) {
  const missing = marks.components.flatMap((kind) => kind.parts.filter((part) => part.marks === null));
  return (
    <>
      <div className="bg-muted/60 grid gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <SoFar marks={marks} />
          {marks.trend && <TrendBadge trend={marks.trend} />}
        </div>
        {marks.trend && <TrendChart points={marks.points} trend={marks.trend} wide />}
      </div>
      {missing.length > 0 && (
        <p className="text-warning flex gap-2 text-sm">
          <WarningIcon className="mt-0.5 size-4 shrink-0" /> Still open: {missing.map((part) => part.name).join(', ')}
        </p>
      )}
      {marks.components.map((kind) => (
        <section key={kind.key} className="grid gap-3.5">
          <h3 className="flex items-baseline justify-between gap-3 text-sm font-semibold">
            {COMPONENT_LABEL[kind.key]}
            <span className="tabular-nums">
              {marksOrDash(kind.marks)}{' '}
              <span className="text-muted-foreground font-normal">of {formatMarks(kind.max)}</span>
            </span>
          </h3>
          {kind.parts.map((part) => (
            <Bar
              key={part.key}
              label={part.name}
              marks={part.marks}
              max={part.max}
              note={behind(part, marks.attendance, false)}
            />
          ))}
        </section>
      ))}
    </>
  );
}

function SoFar({ marks }: { marks: MyMarks }) {
  const total = marks.components.reduce((sum, kind) => sum + (kind.marks ?? 0), 0);
  const max = marks.components.reduce((sum, kind) => sum + kind.max, 0);
  return (
    <div className="grid gap-1">
      <p className="eyebrow">Internal so far</p>
      <p className="text-[1.625rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
        {formatMarks(total)}{' '}
        <span className="text-muted-foreground text-sm font-normal tracking-normal">
          of {formatMarks(max)}
          {marks.internalPct !== null && ` · ${formatPct(marks.internalPct)}`}
        </span>
      </p>
    </div>
  );
}

// On a phone, where the marks have no columns, a line under the name says what each kind of teaching comes to. It runs on
// under the percentage, which stands beside the name.
const studentColumn = (sheet: MarksSheet, href: (id: string) => string) => ({
  header: 'Student',
  className: 'max-sm:col-span-2 max-sm:col-start-1 max-sm:row-start-1',
  cell: (row: SheetRow) => (
    <Link
      href={href(row.id)}
      scroll={false}
      className="group grid min-w-0 leading-snug outline-none sm:min-w-32 pointer-coarse:min-h-11 pointer-coarse:content-center"
    >
      <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline max-sm:pr-20">
        {row.name}
      </span>
      <span className="text-muted-foreground text-xs tabular-nums max-sm:pr-20">{row.rollNo}</span>
      <span className="text-muted-foreground text-xs tabular-nums sm:hidden">
        {sheet.components
          .map((kind) => {
            const marks = row.components[kind.key];
            const of = sheet.components.length > 2 ? '' : ` of ${formatMarks(kind.max)}`;
            return `${COMPONENT_LABEL[kind.key]} ${marks === null || marks === undefined ? '—' : formatMarks(marks)}${of}`;
          })
          .join(' · ')}
      </span>
    </Link>
  ),
});

// M24 (S13): the parts of one kind of teaching that a teacher types, for ten students at a time, saved together. What a
// project's reviews give is beside them to read.
function EnterMarks({
  offeringId,
  sheet,
  kind,
  base,
  page,
  q,
}: {
  offeringId: string;
  sheet: MarksSheet;
  kind: MarkedIn;
  base: string;
  page: number;
  q: string | undefined;
}) {
  const parts = kind.parts.filter(byHand);
  const reviewed = parts.filter((part) => part.source === 'reviews');
  const outOf = parts.reduce((sum, part) => sum + part.max, 0);
  // On a phone it stays a list with its boxes beside the names, where there is room for them.
  const cards = parts.length > 2;
  return (
    <MarksForm
      action={saveEnteredMarks}
      submitLabel="Save marks"
      successMessage="Saved. The internal marks follow within a minute."
      parts={parts.filter((part) => part.source === 'entered').map((part) => part.key)}
      back={{ href: `${base}${q ? `?q=${encodeURIComponent(q)}` : ''}`, label: 'Cancel' }}
    >
      <input type="hidden" name="offeringId" value={offeringId} />
      <input type="hidden" name="component" value={kind.key} />
      {reviewed.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {reviewed.map((part) => part.name).join(', ')}: the average of the student’s project reviews, marked on the{' '}
          <Link href={`/courses/${offeringId}/projects`} className="text-brand-ink underline underline-offset-4">
            Projects
          </Link>{' '}
          tab.
        </p>
      )}
      <DataTable
        bare
        cards={cards}
        columns={[
          {
            header: 'Student',
            className: cards ? 'max-sm:col-span-2' : 'max-sm:px-1!',
            cell: (row) => (
              <span className="grid min-w-0 leading-snug sm:min-w-36">
                <span className="text-sm font-semibold">{row.name}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {row.rollNo}
                  {row.labRecordPct !== null && ` · Lab records ${formatPct(Math.round(row.labRecordPct))}`}
                </span>
                <input type="hidden" name="student[]" value={row.id} />
              </span>
            ),
          },
          ...parts.map((part) => ({
            key: part.key,
            header: part.name,
            note: `of ${formatMarks(part.max)}`,
            className: cards ? 'max-sm:order-1' : 'max-sm:px-1!',
            cell: (row: SheetRow) =>
              part.source === 'entered' ? (
                <MarkBox
                  student={{ id: row.id, name: row.name }}
                  part={{ key: part.key, name: part.name, max: part.max }}
                  mark={row.parts[part.key]}
                  cards={cards}
                />
              ) : (
                <span className="grid gap-1">
                  {cards && <CardLabel name={part.name} max={part.max} />}
                  <span className={cn('tabular-nums', cards && 'max-sm:grid max-sm:h-11 max-sm:content-center')}>
                    {marksOrDash(row.parts[part.key] ?? null)}
                  </span>
                </span>
              ),
          })),
          ...(parts.length > 1
            ? [
                {
                  header: 'Together',
                  note: `of ${formatMarks(outOf)}`,
                  className: cards ? 'max-sm:text-right' : 'max-sm:hidden',
                  cell: (row: SheetRow) => (
                    <span className="tabular-nums">
                      <b className="font-semibold">{marksOrDash(addedUp(parts.map((part) => row.parts[part.key])))}</b>
                      {cards && (
                        <span aria-hidden="true" className="text-muted-foreground text-xs sm:hidden">
                          {' '}
                          of {formatMarks(outOf)}
                        </span>
                      )}
                    </span>
                  ),
                },
              ]
            : []),
        ]}
        rows={sheet.rows}
        rowKey={(row) => row.id}
        total={sheet.total}
        page={page}
        pageSize={pageSize}
        query={{ enter: kind.key, ...(q && { q }) }}
        path={base}
        empty={q ? 'No student matches. Clear the search.' : 'Nobody is enrolled in this class yet.'}
      />
    </MarksForm>
  );
}

// What the class's marks are made of, by its policy (Q-41): what each part is out of, and what feeds it now. On a phone, and
// `folded` everywhere, it opens on a press.
function WhatCounts({ sheet, policy, folded }: { sheet: MarksSheet; policy: MarksSheet['policy']; folded: boolean }) {
  const empty = workedOut(sheet).filter(
    (part) => part.source === 'assessments' && !sheet.counting[part.key]?.length,
  ).length;
  const several = sheet.components.length > 1;
  return (
    <Fold
      always={folded}
      label={
        <>
          What counts
          {empty > 0 && (
            <span className="text-warning font-normal">
              {' '}
              · {empty} {empty === 1 ? 'part has' : 'parts have'} nothing yet
            </span>
          )}
        </>
      }
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          {!folded && <h3 className="text-sm font-semibold max-sm:hidden">What counts</h3>}
          <p className="text-muted-foreground text-sm">
            Marked by{' '}
            {policy.opens && policy.id ? (
              <Link
                href={`/settings/marking-policy?policy=${policy.id}`}
                className="text-brand-ink underline underline-offset-4"
              >
                {policy.name}
              </Link>
            ) : (
              policy.name
            )}
          </p>
        </div>
        <ul className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
          {sheet.components.flatMap((kind) =>
            kind.parts.map((part) => (
              <li key={part.key} className="grid content-start gap-0.5 border-t py-2.5 text-sm">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">
                    {part.name}
                    {several && (
                      <span className="text-muted-foreground font-normal"> · {COMPONENT_LABEL[kind.key]}</span>
                    )}
                  </span>
                  <span className="text-muted-foreground whitespace-nowrap tabular-nums">
                    of {formatMarks(part.max)}
                  </span>
                </p>
                <Behind part={part} sheet={sheet} />
              </li>
            )),
          )}
        </ul>
        {sheet.notCounted > 0 && (
          <p className="text-muted-foreground text-[0.8125rem]">
            {n(sheet.notCounted)} {sheet.notCounted === 1 ? 'test with results counts' : 'tests with results count'}{' '}
            toward none of these. Choose a part for it in its settings.
          </p>
        )}
      </div>
    </Fold>
  );
}

function Behind({ part, sheet }: { part: MarkedIn['parts'][number]; sheet: MarksSheet }) {
  const counting = sheet.counting[part.key] ?? [];
  const small = 'text-muted-foreground text-[0.8125rem]';
  if (part.source === 'entered') return <p className={small}>Typed by the teacher</p>;
  if (part.source === 'reviews') return <p className={small}>The average of the project reviews</p>;
  if (part.source === 'attendance') {
    return (
      <p className={small}>
        {sheet.classesHeld === 0
          ? 'No live class held yet'
          : `${n(sheet.classesHeld)} live ${sheet.classesHeld === 1 ? 'class' : 'classes'} held`}
        : {part.bands.map((band) => `${band.minPct} % gives ${formatMarks(band.marks)}`).join(', ')}
      </p>
    );
  }
  if (counting.length === 0) {
    return (
      <p className="text-warning flex gap-1.5 text-[0.8125rem]">
        <WarningIcon className="mt-0.5 size-3.5 shrink-0" /> Nothing counts yet. Choose it in a test’s settings.
      </p>
    );
  }
  return (
    <p className={small}>
      {counting
        .map(
          (one) =>
            `${one.title}${one.state === 'results' ? '' : one.state === 'draft' ? ' (draft)' : ' (no results yet)'}`,
        )
        .join(', ')}
      {part.best !== null && `. The best ${part.best === 1 ? 'one counts' : `${part.best} count`}.`}
    </p>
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
          {marks === null ? <span className="text-muted-foreground font-normal">—</span> : formatMarks(marks)} of{' '}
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
function behind({ source, assessments, best }: MyPart, attendance: MyMarks['attendance'], mine = true): string {
  if (source === 'entered') return mine ? 'marked by your teacher' : 'typed by the teacher';
  if (source === 'reviews') return mine ? 'the average of your project reviews' : 'the average of the project reviews';
  if (source === 'attendance') {
    const { attended, held, pct } = attendance;
    return held === 0
      ? 'no live class held yet'
      : `${attended} of ${held} classes${pct === null ? '' : ` · ${formatPct(pct)}`}`;
  }
  if (assessments.length === 0) return 'nothing published counts toward it yet';
  return [
    ...assessments.map(
      (a) => `${a.title}: ${a.counted === null ? 'missed' : `${formatMarks(a.counted)} of ${formatMarks(a.maxMarks)}`}`,
    ),
    ...(best !== null && best < assessments.length ? [`the best ${best === 1 ? 'one counts' : `${best} count`}`] : []),
  ].join(' · ');
}

// M3: a student's own marks: each part with what stands behind it, the total so far and their trend. Nothing about
// classmates.
function MyMarksView({ marks }: { marks: MyMarks }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid gap-4">
        {marks.components.map((component) => (
          <Section
            key={component.key}
            fold={hasMany(marks.components)}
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
          <SoFar marks={marks} />
          <p className="text-muted-foreground text-[0.8125rem]">
            {marks.complete
              ? 'Every part has its marks.'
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
