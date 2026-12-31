import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  createOfferings,
  deleteOffering,
  removeTermClasses,
  setOfferingStatus,
  setTeachers,
  setTermStatus,
  updateOfferingFaculty,
} from './actions';
import { CourseAndStudents } from './course-and-students';
import { ForBatch } from './for-batch';
import { MakeClasses } from './make-classes';
import { TeacherGrid } from './teacher-grid';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { FilterChoice } from '@/components/choice';
import { CourseCover } from '@/components/course-cover';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog, KeepForm } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { PeoplePicker } from '@/components/people-picker';
import { RowMenu, type RowMenuItem } from '@/components/row-menu';
import { RunLine, RunRows, runSays } from '@/components/class-run';
import { SchoolArt } from '@/components/school-art';
import { FactRow } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';
import {
  getClassRun,
  getOfferingFacts,
  getTeacherGrid,
  getTermPlan,
  getTermStanding,
  listClassTerms,
  listCurriculumForSelect,
  listDepartmentFaculty,
  listIntakesForSelect,
  listOfferings,
  type ClassFacts,
  type ClassRun,
  type ClassTerm,
  type IntakeOption,
  type TermPlan,
  type TermStanding,
} from '@/lib/data/offerings';
import { can } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { runDates, runStands } from '@/lib/domain/run-words';
import { contactOf } from '@/lib/domain/student-id';
import { istDayKey } from '@/lib/domain/time';
import { CLASS_STATE, initials, someOf } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { CLASS_STATES, type ClassState } from '@/lib/schemas/structure';

export const metadata: Metadata = { title: 'Classes' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  term: objectId.optional().catch(undefined),
  department: objectId.optional().catch(undefined),
  batch: objectId.optional().catch(undefined),
  // Home's bars open the classes that stand so.
  state: z.enum(CLASS_STATES).optional().catch(undefined),
  // The class open in the side panel.
  class: objectId.optional().catch(undefined),
  // The batch a window here is about: the one a class is made for, or whose teachers are chosen.
  for: objectId.optional().catch(undefined),
});

const TONE: Record<ClassState, 'danger' | 'secondary' | 'warning' | 'success' | 'outline'> = {
  no_teacher: 'danger',
  draft: 'secondary',
  no_students: 'warning',
  no_plan: 'warning',
  ready: 'success',
  closed: 'outline',
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const n = (count: number) => count.toLocaleString('en-IN');
const many = (count: number, one: string, more: string) => `${n(count)} ${count === 1 ? one : more}`;
const classes = (count: number) => many(count, 'class', 'classes');

const State = ({ state }: { state: ClassState }) => (
  <Badge variant={TONE[state]} className="normal-case">
    {CLASS_STATE[state]}
  </Badge>
);

// What there is to do with a term's classes, for whoever runs them. While the worker is at them only how far it is: the
// page is read again every few seconds then.
async function workOf(termId: string, batchId?: string) {
  const run = await getClassRun(termId);
  if (run?.status === 'running') return { run, plan: null, grid: null };
  const [plan, grid] = await Promise.all([getTermPlan(termId), getTeacherGrid(termId, batchId)]);
  return { run, plan, grid };
}

// M24 (UNI-10; J1, §7): a university's classes, a term at a time: made, given their teachers and opened together, then
// each one looked after here. The worker makes them, so this is live. A dean sees their school's and changes none.
export default async function ClassesPage({ searchParams }: PageProps<'/classes'>) {
  await connection();
  const viewer = await requireViewer('member');
  const search = Search.parse(await searchParams);
  const { page, q, department, batch, state } = search;
  const [{ options: terms, term }, batches] = await Promise.all([listClassTerms(search.term), listIntakesForSelect()]);
  const runs = viewer.permissions.has('courses.manage');
  // Terms and marking policies are the whole university's: someone who keeps a department adds none.
  const adds = can(viewer, 'structure.manage', {});
  const marks = can(viewer, 'evaluation.manage', {});
  const header = (rest: { actions?: ReactNode; children?: ReactNode }) => (
    <PageHeader
      icon={<PageIcon name="offerings" />}
      title="Classes"
      description={
        term
          ? `${runDates(term)} · ${runStands(term, istDayKey(new Date())).line}`
          : 'One course taught to one section in one term.'
      }
      {...rest}
    />
  );
  if (!term) {
    return header({
      children: (
        <p className="text-muted-foreground py-6 text-center text-sm">
          No terms yet.{' '}
          {adds ? (
            <Link href="/structure/terms?new=terms" className="text-brand-ink font-medium underline underline-offset-4">
              Add the terms first
            </Link>
          ) : (
            'Classes are made for a term, once there is one.'
          )}
        </p>
      ),
    });
  }
  // Where there is one batch, a window here is about that one.
  const about = search.for ?? batch ?? (batches.length === 1 ? batches[0].id : undefined);
  const [{ rows, total }, standing, facts, work] = await Promise.all([
    listOfferings(term.id, page, { q, departmentId: department, intakeId: batch, state }),
    getTermStanding(term.id),
    search.class ? getOfferingFacts(search.class) : null,
    runs ? workOf(term.id, about) : null,
  ]);
  const { run, plan, grid } = work ?? { run: null, plan: null, grid: null };
  // `for` stays in the address, so that a window opened again is about the batch it shows.
  const query = Object.fromEntries(
    Object.entries({ term: search.term, q, department, batch, state, for: search.for }).filter(
      (entry): entry is [string, string] => Boolean(entry[1]),
    ),
  );
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/classes?${params}` : '/classes';
  };
  const over = istDayKey(new Date()) > term.endsOn;
  const busy = run?.status === 'running';
  const making = busy && run.kind === 'classes_make';
  const toMake = making
    ? Math.max(0, (run.rows ?? 0) - run.applied - run.failed)
    : (plan?.batches.reduce((sum, one) => sum + (one.semester ? one.classes[one.semester - 1] : 0), 0) ?? 0);
  // What the last run could not do is said while there is some of it left, or for a day.
  const left = run?.kind === 'classes_make' ? toMake > 0 : standing.drafts > 0;
  const trouble =
    run && !busy && (run.failed > 0 || ['stopped', 'failed'].includes(run.status)) && (left || run.age < DAY)
      ? run
      : null;
  const menu: RowMenuItem[] = [
    ...(standing.open > 0 && !over
      ? [
          {
            kind: 'action' as const,
            label: `Close ${classes(standing.open)}`,
            action: setTermStatus,
            fields: { termId: term.id, status: 'completed' },
            confirm: { ...closing(standing.open), confirmLabel: 'Close them' },
          },
        ]
      : []),
    ...(standing.drafts > 0 && standing.whole
      ? [
          {
            kind: 'action' as const,
            label: `Take away the ${n(standing.drafts)} not open yet`,
            destructive: true,
            action: removeTermClasses,
            fields: { termId: term.id },
            confirm: {
              title: `Take away ${classes(standing.drafts)}?`,
              message:
                'These were never opened, so no student has seen them. One that has lessons, tests or marks in it is kept, and so is one with students someone added.',
              confirmLabel: 'Take them away',
              destructive: true,
            },
          },
        ]
      : []),
  ];
  const windows = (
    <>
      {plan && (toMake > 0 || standing.classes === 0) && (
        <MakeClasses key={`${term.id}:${toMake}`} termId={term.id} term={term.label} plan={plan} />
      )}
      {grid && (
        <FormDialog
          openParam="teachers"
          size="full"
          icon={<PageIcon name="faculty" className="size-8" />}
          title={`Teachers of ${term.label}`}
          description="Choose who teaches each class. It can be opened to its students once it has a teacher."
          preface={
            <ForBatch
              batches={grid.batches.map(({ id, label, waiting }) => ({
                value: id,
                label: `${label} · ${waiting > 0 ? `${n(waiting)} without a teacher` : 'all have one'}`,
              }))}
              batchId={grid.batchId}
            />
          }
          action={setTeachers}
          submitLabel="Save the teachers"
          successMessage="Saved."
        >
          <input type="hidden" name="termId" value={term.id} />
          <TeacherGrid grid={grid} />
        </FormDialog>
      )}
      {runs && (
        <KeepForm at={{ new: 'class', for: search.for ?? null }}>
          <NewClass term={term} batches={batches} batchId={about} />
        </KeepForm>
      )}
    </>
  );
  return (
    <>
      {header({
        actions: (
          <>
            <FilterForm action="/classes">
              <FilterChoice
                name="term"
                label="Term"
                options={terms.map((one) => ({ value: one.id, label: one.label }))}
                defaultValue={term.id}
              />
            </FilterForm>
            {runs && (
              <Button asChild variant="outline">
                <NewLink href={at({ new: 'class' })}>
                  <PlusIcon /> New class
                </NewLink>
              </Button>
            )}
            {runs && menu.length > 0 && !busy && <RowMenu label={`all classes of ${term.label}`} items={menu} />}
          </>
        ),
        children: (
          <>
            {standing.classes > 0 ? (
              // While a run is on, its own line says how far it is; a phone has no room for both.
              <div className={cn(busy && 'max-md:hidden')}>
                <Standing
                  standing={standing}
                  term={term}
                  toMake={toMake}
                  plan={plan}
                  run={busy ? run : null}
                  runs={runs && !busy}
                  marks={marks}
                  at={at}
                />
              </div>
            ) : (
              !busy && (
                <NoClasses
                  term={term}
                  plan={plan}
                  toMake={toMake}
                  make={at({ new: 'make' })}
                  keeps={{ 'academic structure': viewer.permissions.has('structure.manage'), marks }}
                  over={over}
                  // The newest term comes first: after an older one there is a next one already.
                  adds={adds && terms.at(0)?.id === term.id}
                />
              )
            )}
            {/* Always here, so that what it comes to say is read out. */}
            {runs && (
              <p role="status" className="sr-only">
                {run && (busy || run.age < HOUR) && runSays(run)}
              </p>
            )}
            {busy && <RunLine run={run} />}
            {trouble && (
              <RunLine run={trouble}>
                <FormDialog
                  trigger={
                    <Button variant="outline" size="sm">
                      See which
                    </Button>
                  }
                  icon={<PageIcon name="offerings" className="size-8" />}
                  title={trouble.kind === 'classes_make' ? 'Classes that were not made' : 'Classes that were kept'}
                  submitLabel="Done"
                  successMessage=""
                >
                  <RunRows run={trouble} />
                </FormDialog>
              </RunLine>
            )}
            {standing.classes > 0 && (
              <>
                <FilterForm
                  action="/classes"
                  submitLabel="Search"
                  search={{
                    name: 'q',
                    label: 'Search classes',
                    placeholder: 'Search course or batch',
                    defaultValue: q,
                  }}
                >
                  {search.term && <input type="hidden" name="term" value={search.term} />}
                  {standing.departments.length > 1 && (
                    <FilterChoice
                      name="department"
                      label="Department"
                      all="All departments"
                      options={standing.departments.map((one) => ({ value: one.id, label: one.label }))}
                      defaultValue={department}
                    />
                  )}
                  <FilterChoice
                    name="batch"
                    label="Batch"
                    all="All batches"
                    options={standing.batches.map((one) => ({ value: one.id, label: one.label }))}
                    defaultValue={batch}
                  />
                  <FilterChoice
                    name="state"
                    label="Status"
                    all="Any status"
                    options={CLASS_STATES.map((value) => ({ value, label: CLASS_STATE[value] }))}
                    defaultValue={state}
                  />
                </FilterForm>
                <DataTable
                  bare
                  cards
                  current={search.class}
                  columns={[
                    {
                      header: 'Class',
                      cell: (one) => (
                        <Link
                          href={at({ class: one.id })}
                          scroll={false}
                          className="group flex min-w-0 items-center gap-3 outline-none pointer-coarse:min-h-11"
                        >
                          <CourseCover
                            code={one.course.code}
                            title={one.course.title}
                            coverKey={null}
                            className="size-10 shrink-0 items-center justify-center rounded-xl max-sm:hidden"
                          >
                            <b aria-hidden="true" className="relative text-sm font-semibold">
                              {initials(one.course.title)}
                            </b>
                          </CourseCover>
                          <span className="grid min-w-0 leading-snug">
                            <span className="text-sm font-semibold text-pretty group-hover:underline group-focus-visible:underline">
                              {one.course.title}
                            </span>
                            {/* One line on a phone too, where the section comes first: it tells two classes apart. */}
                            <span className="text-muted-foreground truncate text-xs">
                              <span className="sm:hidden">{[one.batch, one.section].filter(Boolean).join(' ')} · </span>
                              {one.course.code}
                            </span>
                          </span>
                        </Link>
                      ),
                    },
                    {
                      header: 'Batch',
                      className: 'max-sm:hidden',
                      cell: (one) => (
                        <span className="grid leading-snug">
                          <span className="whitespace-nowrap">{one.batch}</span>
                          <span className="text-muted-foreground text-xs">
                            {one.section
                              ? `Section ${one.section}`
                              : one.elective
                                ? 'Those who choose it'
                                : 'The whole batch'}
                          </span>
                        </span>
                      ),
                    },
                    {
                      header: 'Teachers',
                      className: 'max-md:hidden',
                      cell: (one) =>
                        one.faculty.length > 0 ? (
                          one.faculty.map((person) => person.name).join(', ')
                        ) : (
                          <span className="text-muted-foreground">No teacher yet</span>
                        ),
                    },
                    {
                      header: 'Students',
                      className: 'max-sm:hidden',
                      cell: (one) => <span className="tabular-nums">{one.students}</span>,
                    },
                    {
                      header: 'Status',
                      className: 'max-sm:text-right',
                      cell: (one) => <State state={one.state} />,
                    },
                  ]}
                  rows={rows}
                  rowKey={(one) => one.id}
                  total={total}
                  page={page}
                  pageSize={pageSize}
                  query={query}
                  path="/classes"
                  empty="No class matches. Try another word, or clear the filters."
                />
              </>
            )}
          </>
        ),
      })}
      {windows}
      {facts && (
        <SidePanel
          key={facts.id}
          title={facts.course.title}
          description={[facts.course.code, facts.batch, facts.section && `Section ${facts.section}`]
            .filter(Boolean)
            .join(' · ')}
          closeHref={at({})}
        >
          <ClassPanel one={facts} />
        </SidePanel>
      )}
    </>
  );
}

const closing = (count: number) => ({
  title: `Close ${classes(count)}?`,
  message: 'Their students keep everything in them. A closed class cannot be opened again.',
});

// The batches that study in the term and whose semester has no courses, and those no marking policy counts for.
const withoutCourses = ({ batches }: TermPlan) =>
  batches.filter((one) => one.semester !== null && one.courses[one.semester - 1] === 0);
const withoutPolicy = ({ batches }: TermPlan) =>
  batches.filter((one) => one.semester !== null && one.noPolicy[one.semester - 1]);
// A new policy that counts from the year the first of these batches began.
const newPolicy = (batches: TermPlan['batches']) =>
  `/settings/marking-policy?new=policy&year=${Math.min(...batches.map((one) => one.startYear))}`;

// Why there is nothing to make, and the page where whoever keeps the academic structure, or the marks, puts it right.
function lacking(
  plan: TermPlan,
  term: string,
): { why: string; go?: { href: string; label: string; by: 'academic structure' | 'marks' } } {
  const by = 'academic structure';
  if (plan.batches.length === 0) {
    const go = { href: '/structure/programmes?new=batches', label: 'Add batches', by } as const;
    return { why: 'Classes are made for the batches that study now, and there are none yet.', go };
  }
  const unmarked = withoutPolicy(plan);
  if (unmarked.length > 0) {
    const names = someOf(unmarked.map((one) => one.name));
    return {
      why: `No marking policy counts for ${names} yet, so ${unmarked.length === 1 ? 'its' : 'their'} classes would have no marks.`,
      go: { href: newPolicy(unmarked), label: 'Set up the marking policy', by: 'marks' },
    };
  }
  const bare = withoutCourses(plan);
  if (bare.length === 0) {
    return {
      why: plan.batches.some((one) => one.semester !== null)
        ? 'The batches have their classes in another term of the same days.'
        : `No batch studies in ${term}, going by the year each one began.`,
    };
  }
  const names = someOf(bare.map((one) => `${one.name} (semester ${one.semester})`));
  const none = bare.length === 1 ? 'has no courses in that semester yet' : 'have no courses in those semesters yet';
  const unsaid = plan.noSemester;
  return {
    why: `${names} ${none}.${unsaid > 0 ? ` ${many(unsaid, 'course has', 'courses have')} no semester.` : ''}`,
    go:
      unsaid > 0
        ? { href: '/structure/programmes', label: 'Go to the programmes', by }
        : { href: '/structure/programmes?new=courses', label: 'Add courses', by },
  };
}

// A term without classes: what making them would bring, or what they still wait for. There is no plan for someone who
// only looks at them, nor for a term that is over.
function NoClasses({
  term,
  plan,
  toMake,
  make,
  keeps,
  over,
  adds,
}: {
  term: ClassTerm;
  plan: TermPlan | null;
  toMake: number;
  make: string;
  keeps: Record<'academic structure' | 'marks', boolean>;
  over: boolean;
  adds: boolean;
}) {
  if (!plan) {
    return (
      <p className="text-muted-foreground py-6 text-center text-sm">
        There are no classes in {term.label}
        {over && ', which is over'}.{' '}
        {over && adds && (
          <Link href="/structure/terms?new=terms" className="text-brand-ink font-medium underline underline-offset-4">
            Add the next term
          </Link>
        )}
      </p>
    );
  }
  const { why, go } = lacking(plan, term.label);
  const first = go && keeps[go.by] ? go : undefined;
  return (
    <section className="grid items-center gap-x-10 gap-y-4 sm:grid-cols-[minmax(0,1fr)_16rem] sm:px-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid justify-items-start gap-2">
        <h2 className="text-xl font-semibold tracking-tight">
          {toMake > 0 ? `${classes(toMake)} to make` : 'No classes to make yet'}
        </h2>
        <p className="text-muted-foreground max-w-lg text-sm leading-relaxed">
          {toMake > 0
            ? 'Each section gets a class for every course of its semester, with its students in it. You see the whole list before anything is made.'
            : `${why}${go && !first ? ` Whoever keeps the ${go.by} can put this right.` : ''}`}
        </p>
        <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
          {toMake === 0 && first && (
            <Button asChild>
              <Link href={first.href}>{first.label}</Link>
            </Button>
          )}
          {plan.batches.length > 0 && (
            <Button asChild variant={toMake === 0 && first ? 'outline' : 'default'}>
              <NewLink href={make}>{toMake > 0 ? 'Make the classes' : 'Choose other semesters'}</NewLink>
            </Button>
          )}
        </div>
      </div>
      <SchoolArt scene="walls" sizes="20rem" className="w-full max-sm:hidden" />
    </section>
  );
}

// How far the term's classes are, and the one thing to do next: make them, say who teaches them, open them to their
// students and, once the term is over, close them.
function Standing({
  standing: { classes: all, staffed, open, closed, drafts, toOpen, batches },
  term,
  toMake,
  plan,
  run,
  runs,
  marks,
  at,
}: {
  standing: TermStanding;
  term: ClassTerm;
  toMake: number;
  plan: TermPlan | null;
  // The run that is on.
  run: ClassRun | null;
  runs: boolean;
  // They may add a marking policy.
  marks: boolean;
  at: (over: Record<string, string>) => string;
}) {
  const over = istDayKey(new Date()) > term.endsOn;
  const next = toMake > 0 ? 'make' : over && open > 0 ? 'close' : staffed < all ? 'teach' : toOpen > 0 ? 'open' : null;
  const lead = (step: typeof next) => (step === next ? 'default' : 'outline');
  const shut = closed > 0 && open === 0;
  const bare = plan ? withoutCourses(plan) : [];
  const unmarked = plan ? withoutPolicy(plan) : [];
  const lack = (batches: TermPlan['batches'], what: string) =>
    `${batches.length === 1 ? `${batches[0].name} has` : `${n(batches.length)} batches have`} no ${what}`;
  const steps = [
    {
      label: 'Classes made',
      value: all,
      of: all + toMake,
      line: run
        ? run.kind === 'classes_make'
          ? 'Being made now'
          : 'Being taken away now'
        : toMake > 0
          ? `${n(toMake)} to make`
          : !plan
            ? `For ${many(batches.length, 'batch', 'batches')}`
            : unmarked.length > 0
              ? lack(unmarked, 'marking policy')
              : bare.length > 0
                ? lack(bare, 'courses')
                : plan.noSemester > 0
                  ? `${many(plan.noSemester, 'course has', 'courses have')} no semester`
                  : 'Every batch has its classes',
      action:
        toMake > 0 ? (
          <Button asChild size="sm" variant={lead('make')}>
            <NewLink href={at({ new: 'make' })}>Make the classes</NewLink>
          </Button>
        ) : (
          unmarked.length > 0 &&
          marks && (
            <Button asChild size="sm" variant="outline">
              <Link href={newPolicy(unmarked)}>Add a policy</Link>
            </Button>
          )
        ),
    },
    {
      label: 'Have a teacher',
      value: staffed,
      of: all,
      line: staffed < all ? `${n(all - staffed)} ${all - staffed === 1 ? 'has' : 'have'} none` : 'All of them',
      action: staffed < all && !over && (
        <Button asChild size="sm" variant={lead('teach')}>
          <NewLink href={at({ new: 'teachers' })}>Add the teachers</NewLink>
        </Button>
      ),
    },
    {
      label: shut ? 'Closed' : 'Open to students',
      value: shut ? closed : open,
      of: all,
      line:
        toOpen > 0
          ? `${n(toOpen)} ready to open`
          : open === all || closed === all
            ? 'All of them'
            : shut
              ? `${n(drafts)} never opened`
              : closed > 0
                ? `${n(closed)} closed`
                : 'None is ready to open',
      action:
        over && open > 0 ? (
          <ActionForm
            action={setTermStatus}
            submitLabel="Close them"
            submitSize="sm"
            submitVariant={lead('close')}
            confirm={closing(open)}
          >
            <input type="hidden" name="termId" value={term.id} />
            <input type="hidden" name="status" value="completed" />
          </ActionForm>
        ) : (
          toOpen > 0 && (
            <ActionForm
              action={setTermStatus}
              submitLabel={`Open ${n(toOpen)}`}
              submitSize="sm"
              submitVariant={lead('open')}
              confirm={{
                title: `Open ${classes(toOpen)}?`,
                message: 'Their students see them at once, and their teachers are asked for the course plans.',
              }}
            >
              <input type="hidden" name="termId" value={term.id} />
              <input type="hidden" name="status" value="active" />
            </ActionForm>
          )
        ),
    },
  ];
  return (
    // A line each on a phone; on a tablet the button stands below, where three of them fit side by side.
    <ol className="grid gap-2 md:grid-cols-3 md:gap-3">
      {steps.map((step) => (
        <li
          key={step.label}
          className="bg-muted/60 flex min-w-0 items-center justify-between gap-3 rounded-2xl px-4 py-2.5 md:py-3.5 md:max-xl:flex-col md:max-xl:items-stretch"
        >
          <div className="grid min-w-0 flex-1 content-start md:gap-1.5">
            <span className="eyebrow">{step.label}</span>
            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 overflow-hidden">
              <span className="text-muted-foreground text-[0.8125rem] whitespace-nowrap md:text-sm">
                <b className="text-foreground text-base font-semibold md:mr-0.5 md:text-[1.625rem] md:leading-none md:tracking-[-0.045em]">
                  {n(step.value)}
                </b>{' '}
                of {n(step.of)}
              </span>
              <Progress
                value={(100 * step.value) / step.of}
                aria-hidden="true"
                className="bg-border h-1 basis-full max-md:hidden"
              />
              {/* On a phone a dot parts it from the count; on a line of its own the dot falls outside. */}
              <span className="text-muted-foreground text-[0.8125rem] max-md:relative max-md:-ml-3 max-md:pl-3 max-md:before:absolute max-md:before:left-1 max-md:before:content-['·'] md:basis-full">
                {step.line}
              </span>
            </span>
          </div>
          {runs && step.action && <div className="shrink-0">{step.action}</div>}
        </li>
      ))}
    </ol>
  );
}

// One class at a time, for what a term's list does not cover: a course students choose, or one for a single section.
async function NewClass({ term, batches, batchId }: { term: ClassTerm; batches: IntakeOption[]; batchId?: string }) {
  const batch = batches.find((one) => one.id === batchId);
  const [courses, faculty] = batch
    ? await Promise.all([listCurriculumForSelect(batch.programId), listDepartmentFaculty(batch.department?.id ?? null)])
    : [[], []];
  // The batch's own department, to tick, while it is a short list; a longer one is searched.
  const near = faculty.length <= 8 ? faculty : [];
  return (
    <FormDialog
      openParam="class"
      size="wide"
      icon={<PageIcon name="offerings" className="size-8" />}
      title="New class"
      description={
        batch?.sections.length === 0
          ? `One course in ${term.label}, for the whole batch.`
          : `One course in ${term.label}, with a class for each section you tick.`
      }
      preface={
        batches.length > 0 && (
          <ForBatch batches={batches.map((one) => ({ value: one.id, label: one.label }))} batchId={batch?.id} />
        )
      }
      // Without a course there is nothing to make, only the reason.
      action={courses.length > 0 ? createOfferings : undefined}
      submitLabel="Make the class"
      successMessage="Class made."
    >
      {!batch || courses.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {batches.length === 0
            ? 'A class is made for a batch, and there are none yet.'
            : batch
              ? `${batch.programme} has no courses yet.`
              : 'Choose the batch first: its programme says which courses and teachers there are.'}
        </p>
      ) : (
        <div className="grid gap-5">
          <input type="hidden" name="intakeId" value={batch.id} />
          <input type="hidden" name="termId" value={term.id} />
          <CourseAndStudents key={batch.id} courses={courses} sectioned={batch.sections.length > 0}>
            {batch.sections.length === 0 ? (
              <input type="hidden" name="sections[]" value="*" />
            ) : (
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">Sections</legend>
                <div className="flex flex-wrap gap-x-6 gap-y-2.5">
                  {batch.sections.map((section) => (
                    <label
                      key={section}
                      className="flex items-center gap-2.5 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5"
                    >
                      <input
                        type="checkbox"
                        name="sections[]"
                        value={section}
                        defaultChecked
                        className="accent-foreground size-4"
                      />
                      Section {section}
                    </label>
                  ))}
                </div>
                <FieldErrors name="sections[]" />
              </fieldset>
            )}
          </CourseAndStudents>
          {near.length > 0 && (
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">Who teaches it</legend>
              <div className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                {near.map((f) => (
                  <label
                    key={f.id}
                    className="flex items-center gap-2.5 text-sm pointer-fine:-my-0.5 pointer-fine:py-0.5"
                  >
                    <input type="checkbox" name="faculty[]" value={f.id} className="accent-foreground size-4" />
                    {f.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <PeoplePicker
            name="faculty[]"
            label={near.length > 0 ? 'Someone from another department' : 'Who teaches it'}
            hint="One to five teachers in all."
            initial={[]}
            max={5}
            scope="faculty"
            placeholder="Search by name or e-mail"
          />
          <FieldErrors name="otherFaculty" />
        </div>
      )}
    </FormDialog>
  );
}

// What each state means. Two ask for something, which only whoever runs the class can do.
const NEXT: Record<ClassState, string> = {
  no_teacher: 'Say who teaches it. Then it can be opened.',
  draft: 'Its students do not see it yet.',
  no_students: 'It has no students. Add them on its People page.',
  no_plan: 'Its teacher has not published the course plan yet.',
  ready: 'It has a teacher, students and a course plan.',
  closed: 'It is over. Its students keep everything in it.',
};

function ClassPanel({ one }: { one: ClassFacts }) {
  const id = <input type="hidden" name="offeringId" value={one.id} />;
  const name = `${one.course.title}, ${[one.batch, one.section].filter(Boolean).join(' ')}`;
  const opens = one.runs && one.status === 'draft' && one.faculty.length > 0;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href={`/courses/${one.id}`}>Go to the class</Link>
        </Button>
        {one.runs && one.status !== 'completed' && (
          <FormDialog
            trigger={<Button variant="outline">{one.faculty.length > 0 ? 'Change teachers' : 'Add a teacher'}</Button>}
            icon={<PageIcon name="faculty" className="size-8" />}
            title="Who teaches this class"
            description={one.title}
            action={updateOfferingFaculty}
            submitLabel="Save the teachers"
            successMessage="Saved."
          >
            {id}
            <PeoplePicker
              name="faculty[]"
              label="Teachers"
              hint="One to five, from any department."
              initial={one.faculty.map((f) => ({ id: f.id, name: f.name, detail: contactOf(f), staff: true }))}
              max={5}
              scope="faculty"
              placeholder="Search by name or e-mail"
            />
            <FieldErrors name="otherFaculty" />
          </FormDialog>
        )}
      </div>
      <div className="bg-brand-soft/70 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
          <b className="font-semibold">{CLASS_STATE[one.state]}</b>
          {/* The first two ask for something. */}
          {(one.runs || !['no_teacher', 'no_students'].includes(one.state)) && (
            <p className="text-sm">{NEXT[one.state]}</p>
          )}
        </div>
        {opens && (
          <ActionForm
            action={setOfferingStatus}
            submitLabel="Open to students"
            submitVariant="outline"
            submitSize="sm"
            confirm={{
              title: `Open ${name}?`,
              message: 'Its students see it at once, and its teachers are asked for the course plan.',
            }}
          >
            {id}
            <input type="hidden" name="status" value="active" />
          </ActionForm>
        )}
      </div>
      <dl className="grid text-sm">
        <FactRow label="Teachers">{one.faculty.map((f) => f.name).join(', ') || 'None yet'}</FactRow>
        <FactRow label="Students">
          {one.elective && one.students > 0 ? `${one.students} · each chose it` : one.students}
        </FactRow>
        <FactRow label="Course plan">{one.planPublished ? 'Published' : 'Not published yet'}</FactRow>
        <FactRow label="Credits">{one.credits}</FactRow>
        <FactRow label="Term">{one.term}</FactRow>
      </dl>
      {one.runs && (
        <div className="flex flex-wrap gap-2 border-t pt-5 empty:hidden">
          {one.status === 'active' && (
            <ActionForm
              action={setOfferingStatus}
              submitLabel="Close this class"
              submitVariant="outline"
              submitSize="sm"
              confirm={{
                title: `Close ${name}?`,
                message: 'Its students keep everything in it. A closed class cannot be opened again.',
              }}
            >
              {id}
              <input type="hidden" name="status" value="completed" />
            </ActionForm>
          )}
          {one.status === 'draft' && (
            <ActionForm
              action={deleteOffering}
              submitLabel="Delete this class"
              submitVariant="destructive"
              submitSize="sm"
              confirm={{
                title: `Delete ${name}?`,
                message: `It is removed for good${one.students > 0 ? `, and its ${many(one.students, 'student leaves', 'students leave')} it` : ''}. One that has lessons, tests or marks in it is kept.`,
              }}
            >
              {id}
            </ActionForm>
          )}
        </div>
      )}
    </>
  );
}
