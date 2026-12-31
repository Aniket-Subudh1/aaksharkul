import { Suspense } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { Export } from '@/components/export-window';
import { PageSkeleton } from '@/components/page-skeleton';
import { FilterForm } from '@/components/filter-form';
import { LevelBar, LevelBox, levelText, OutcomeValues, ReachTiles } from '@/components/outcome-values';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SidePanel } from '@/components/side-panel';
import { TabNav } from '@/components/tab-nav';
import { Button } from '@/components/ui/button';
import {
  getAttainmentFilters,
  getProgramAttainment,
  type AttainmentFilters,
  type ProgramAttainment,
} from '@/lib/data/attainment-views';
import { requireModule } from '@/lib/auth/modules';
import { formatMarks } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { OUTCOME_CODE } from '@/lib/schemas/outcomes';

export const metadata: Metadata = { title: 'Attainment' };

const Search = z.object({
  program: objectId.optional().catch(undefined),
  batch: objectId.optional().catch(undefined),
  term: objectId.optional().catch(undefined),
  page: pageParam.catch(1),
  outcome: z.string().regex(OUTCOME_CODE).optional().catch(undefined),
  course: objectId.optional().catch(undefined),
  view: z.literal('courses').optional().catch(undefined),
});

export default function AttainmentReportPage({ searchParams }: PageProps<'/reports/attainment'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AttainmentReport searchParams={searchParams} />
    </Suspense>
  );
}

// M09 T4 (CPP-09, mock-up A5): a programme's batch, from its courses' latest attainment, worked out when opened
// (M09 decision 4).
async function AttainmentReport({ searchParams }: { searchParams: PageProps<'/reports/attainment'>['searchParams'] }) {
  await connection();
  await requireModule('outcomes');
  const { program, batch, term, page, outcome, course, view } = Search.parse(await searchParams);
  const filters = await getAttainmentFilters({ programId: program, intakeId: batch, termId: term });
  const report =
    filters.programId && filters.intakeId
      ? await getProgramAttainment({
          programId: filters.programId,
          intakeId: filters.intakeId,
          termId: filters.termId ?? undefined,
        })
      : null;
  const path = '/reports/attainment';
  const { programId, intakeId, termId } = filters;
  const query = {
    ...(programId && { program: programId }),
    ...(intakeId && { batch: intakeId }),
    ...(termId && { term: termId }),
  };
  const part = view && { view, ...(page > 1 && { page: String(page) }) };
  return (
    <PageHeader
      icon={<PageIcon name="attainment" />}
      title="Programme attainment"
      description="How far a batch reaches each outcome of its programme."
      actions={
        programId &&
        intakeId && (
          <Export
            kinds={['attainmentProgramme', 'attainmentCourses', 'attainmentCos']}
            of={{ intakeId, termId: termId ?? undefined }}
            terms={filters.terms.map((one) => ({ value: one.id, label: one.label }))}
            path={`${path}?${new URLSearchParams({ ...query, ...part })}`}
          />
        )
      }
    >
      {filters.programmes.length > 0 && <Filters filters={filters} view={view} />}
      {report?.tooMany ? (
        <Message text="This batch has more than 200 classes. Choose one term." />
      ) : report && report.courses.length > 0 ? (
        <Report report={report} path={path} query={query} page={page} view={view} outcome={outcome} course={course} />
      ) : (
        <Message
          text={
            report
              ? termId
                ? 'This batch has no course with credits in this term.'
                : 'This batch has no course with credits yet.'
              : filters.programmes.length > 0
                ? 'This programme has no batches yet.'
                : 'There is no programme to show here yet.'
          }
        />
      )}
    </PageHeader>
  );
}

function Filters({ filters, view }: { filters: AttainmentFilters; view: 'courses' | undefined }) {
  return (
    <FilterForm action="/reports/attainment">
      {view && <input type="hidden" name="view" value={view} />}
      <FilterChoice
        name="program"
        label="Programme"
        options={filters.programmes.map((p) => ({ value: p.id, label: p.label }))}
        defaultValue={filters.programId ?? undefined}
      />
      {filters.intakes.length > 0 && (
        <FilterChoice
          name="batch"
          label="Batch"
          options={filters.intakes.map((b) => ({ value: b.id, label: b.label }))}
          defaultValue={filters.intakeId ?? undefined}
        />
      )}
      <FilterChoice
        name="term"
        label="Term"
        all="All terms"
        options={filters.terms.map((t) => ({ value: t.id, label: t.label }))}
        defaultValue={filters.termId ?? undefined}
      />
    </FilterForm>
  );
}

const Message = ({ text }: { text: string }) => (
  <p className="text-muted-foreground rounded-md border border-dashed px-4 py-10 text-center text-sm">{text}</p>
);

function Report({
  report,
  path,
  query,
  page,
  view,
  outcome,
  course,
}: {
  report: ProgramAttainment;
  path: string;
  // The filters, as the address has them.
  query: Record<string, string>;
  page: number;
  view: 'courses' | undefined;
  // What is open in the side panel.
  outcome: string | undefined;
  course: string | undefined;
}) {
  const { target, directPct, courses } = report;
  const at = (over: Record<string, string>) => `${path}?${new URLSearchParams({ ...query, ...over })}`;
  const listed = at({ view: 'courses' });
  const back = view ? at({ view, ...(page > 1 && { page: String(page) }) }) : at({});
  const valued = report.outcomes.filter((one) => one.overall !== null);
  const reached = (values: { overall: number | null }[]) =>
    values.filter((one) => (one.overall ?? -1) >= target).length;
  const worked = courses.filter((one) => one.outcomes);
  const asked = worked.filter((one) => one.outcomes?.some((each) => each.indirect !== null)).length;
  const tiles = [
    {
      label: 'Outcomes reached',
      value: reached(report.outcomes),
      of: valued.length,
      line: `At level ${formatMarks(target)} or above`,
    },
    { label: 'Courses worked out', value: worked.length, of: courses.length, line: 'By the marks of their classes' },
    { label: 'Courses with a survey', value: asked, of: courses.length, line: 'Counted beside the marks' },
  ];
  const nameOf = new Map(report.outcomes.map(({ code, name }) => [code, name]));
  const programme = `/structure/programmes/${report.program.id}?tab=outcomes`;
  const openOutcome = report.outcomes.find((one) => one.code === outcome);
  const openCourse = courses.find((one) => one.courseId === course);
  return (
    <>
      <ReachTiles tiles={tiles} />
      <TabNav
        inCard
        open={view ? listed : at({})}
        tabs={[
          { href: at({}), label: 'Outcomes', count: report.outcomes.length },
          { href: listed, label: 'Courses', count: courses.length },
        ]}
      />
      {view ? (
        <DataTable
          bare
          cards
          current={course}
          columns={[
            {
              header: 'Course',
              cell: (one) => (
                <Link
                  href={at({ view: 'courses', ...(page > 1 && { page: String(page) }), course: one.courseId })}
                  scroll={false}
                  className="group grid min-w-0 content-center outline-none pointer-coarse:min-h-11"
                >
                  <span className="text-sm font-medium group-hover:underline group-focus-visible:underline">
                    {one.title}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {[one.code, one.terms, `${one.sections} ${one.sections === 1 ? 'class' : 'classes'}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </Link>
              ),
            },
            {
              header: 'Supports',
              className: 'max-sm:hidden',
              cell: (one) =>
                one.supports.length > 0 ? one.supports.join(', ') : <span className="text-muted-foreground">—</span>,
            },
            {
              header: 'Outcomes reached',
              className: 'max-sm:max-w-20 max-sm:text-right',
              cell: (one) => {
                if (!one.outcomes) return <span className="text-muted-foreground">Not worked out yet</span>;
                if (one.supports.length === 0) return <span className="text-muted-foreground">—</span>;
                return (
                  <span className="tabular-nums">
                    {reached(supported(one))}{' '}
                    <span className="text-muted-foreground">
                      of {one.supports.length} <span className="sm:hidden">reached</span>
                    </span>
                  </span>
                );
              },
            },
          ]}
          rows={courses.slice((page - 1) * pageSize, page * pageSize)}
          rowKey={(one) => one.courseId}
          empty="No courses here."
          total={courses.length}
          page={page}
          pageSize={pageSize}
          query={{ ...query, view: 'courses' }}
          path={path}
        />
      ) : (
        <>
          {report.outcomes.length > 0 ? (
            <OutcomeValues
              rows={report.outcomes}
              target={target}
              directPct={directPct}
              current={outcome}
              href={(code) => at({ outcome: code })}
            />
          ) : (
            <div className="grid justify-items-center gap-2 rounded-md border border-dashed px-4 py-10 text-center text-sm">
              <p className="text-muted-foreground">This programme has no outcomes yet.</p>
              <Link href={programme} className="more-link">
                Open the programme
              </Link>
            </div>
          )}
          {report.warnings.length > 0 && (
            <ul className="bg-warning/10 grid gap-1 rounded-2xl px-4 py-3 text-[0.8125rem]">
              {report.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {openOutcome && (
        <SidePanel key={openOutcome.code} title={openOutcome.name} description={openOutcome.code} closeHref={back}>
          <div>
            <Button asChild variant="outline">
              <Link href={`${programme}&outcome=${openOutcome.code}`}>See it in the programme</Link>
            </Button>
          </div>
          <LevelBox value={openOutcome.overall} target={target} parts={openOutcome} />
          {openOutcome.statement && <p className="text-sm leading-relaxed">{openOutcome.statement}</p>}
          <List
            title="The courses that support it"
            target={target}
            rows={courses
              .filter((one) => one.supports.includes(openOutcome.code))
              .map((one) => ({
                key: one.courseId,
                name: one.title,
                note: one.code,
                value: supported(one).find((each) => each.code === openOutcome.code)?.overall ?? null,
              }))
              // The weakest first, and those without a level last.
              .sort((a, b) => (a.value ?? 4) - (b.value ?? 4))}
          />
        </SidePanel>
      )}
      {openCourse && (
        <SidePanel
          key={openCourse.courseId}
          title={openCourse.title}
          description={[openCourse.code, openCourse.terms].filter(Boolean).join(' · ')}
          closeHref={back}
        >
          {report.opensClasses && (
            <div>
              <Button asChild>
                <Link href={`/courses/${openCourse.offeringId}/outcomes`}>See its outcomes</Link>
              </Button>
            </div>
          )}
          {openCourse.outcomes ? (
            <List
              title="What it supports"
              target={target}
              rows={supported(openCourse).map((one) => ({
                key: one.code,
                name: nameOf.get(one.code) ?? '',
                note: one.code,
                value: one.overall,
              }))}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              Not worked out yet. It is, by itself, once the results of a test are published.
            </p>
          )}
        </SidePanel>
      )}
    </>
  );
}

// What a course's map links to, each with its level; none where no test asks what supports it yet.
const supported = ({ supports, outcomes }: ProgramAttainment['courses'][number]) =>
  supports.map((code) => ({ code, overall: outcomes?.find((each) => each.code === code)?.overall ?? null }));

function List({
  title,
  rows,
  target,
}: {
  title: string;
  rows: { key: string; name: string; note: string | null; value: number | null }[];
  target: number;
}) {
  return (
    <section className="grid gap-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length === 0 && <p className="text-muted-foreground text-sm">None yet.</p>}
      <ul className="grid gap-3.5">
        {rows.map(({ key, name, note, value }) => (
          <li key={key} className="grid gap-1.5 text-sm">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                {name} <span className="text-muted-foreground text-xs">{note}</span>
              </span>
              <b className="font-semibold tabular-nums">{levelText(value)}</b>
            </span>
            <LevelBar value={value} target={target} />
          </li>
        ))}
      </ul>
    </section>
  );
}
