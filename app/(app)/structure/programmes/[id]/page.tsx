import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';
import Link from 'next/link';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  addOutcome,
  addProgrammeCourse,
  editOutcome,
  removeBasket,
  removeOutcome,
  removeProgrammeCourse,
  saveBasket,
  saveIntake,
  saveProgram,
  saveProgrammeCourse,
  startOutcomes,
} from '../../actions';
import { AddBatches, AddCourses } from '../../lists';
import { ActionForm, Field } from '@/components/action-form';
import { Choice, FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { Export } from '@/components/export-window';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { ListEditor } from '@/components/list-editor';
import { NewLink } from '@/components/new-link';
import { NumberInput } from '@/components/number-input';
import { OutcomeCode } from '@/components/outcome-values';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Preload } from '@/components/preload';
import { FactRow } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { TabNav } from '@/components/tab-nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { can } from '@/lib/auth/access';
import { hasModule, requireModule, requireOneOf } from '@/lib/auth/modules';
import { cn } from '@/lib/cn';
import {
  getProgram,
  getProgramOutcomes,
  listCurriculum,
  listDepartmentsForSelect,
  listIntakes,
  listProgramPlans,
  type CurriculumRow,
  type DepartmentOption,
  type IntakeRow,
  type ProgramDetail,
} from '@/lib/data/structure';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import { nextCode } from '@/lib/domain/outcomes';
import { istDayKey } from '@/lib/domain/time';
import { statusTone } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import { OUTCOME_CODE, OUTCOME_LIMITS } from '@/lib/schemas/outcomes';
import { MAX_SECTIONS } from '@/lib/schemas/structure';

export const metadata: Metadata = { title: 'Programme' };

const TABS = ['courses', 'batches', 'baskets', 'outcomes'] as const;
type Tab = (typeof TABS)[number];
// The courses of no semester, or in no basket.
const NONE = '-';

const Search = z.object({
  tab: z.enum(TABS).catch('courses'),
  page: pageParam.catch(1),
  semester: z
    .union([z.literal(NONE), z.coerce.number().int().min(1).max(12)])
    .optional()
    .catch(undefined),
  basket: z.string().min(1).max(60).optional().catch(undefined),
  // The one whose details are open in the side panel.
  course: objectId.optional().catch(undefined),
  batch: objectId.optional().catch(undefined),
  group: objectId.optional().catch(undefined),
  outcome: z.string().regex(OUTCOME_CODE).optional().catch(undefined),
});

export default function ProgrammePage({ params, searchParams }: PageProps<'/structure/programmes/[id]'>) {
  return (
    <Preload>
      <Programme
        params={params}
        searchParams={searchParams}
        files={
          <Suspense>
            <Files params={params} />
          </Suspense>
        }
      />
    </Preload>
  );
}

// The files somebody asked for change while the page is open, so they are never kept with it.
async function Files({ params }: Pick<PageProps<'/structure/programmes/[id]'>, 'params'>) {
  await connection();
  const { id } = await params;
  return (
    <Export
      kinds={['outcomes', 'coMap']}
      of={{ programId: id }}
      path={`/structure/programmes/${encodeURIComponent(id)}?tab=outcomes`}
    />
  );
}

async function Programme({
  params,
  searchParams,
  files,
}: PageProps<'/structure/programmes/[id]'> & { files: ReactNode }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { viewer, permission } = await requireOneOf(['structure.manage', 'outcomes.manage', 'reports.view']);
  const { id } = await params;
  const search = Search.parse(await searchParams);
  // Who does not keep the structure has the outcomes alone to see here.
  if (permission !== 'structure.manage') {
    const data = await getProgramOutcomes(id);
    return (
      <PageHeader
        icon={<PageIcon name="outcomes" />}
        title={data.program.name}
        description={[data.program.code, data.program.department, 'Outcomes'].filter(Boolean).join(' · ')}
        actions={
          <>
            {files}
            {data.canEdit && <AddOne tab="outcomes" path={`/structure/programmes/${data.program.id}`} data={data} />}
          </>
        }
      >
        <OutcomesTab data={data} open={search.outcome} path={`/structure/programmes/${data.program.id}`} />
      </PageHeader>
    );
  }
  const keepsOutcomes = await hasModule('outcomes');
  const tab = search.tab === 'outcomes' && !keepsOutcomes ? 'courses' : search.tab;
  const [program, departments, plans, outcomes] = await Promise.all([
    getProgram(id),
    listDepartmentsForSelect(),
    listProgramPlans(),
    tab === 'outcomes' ? getProgramOutcomes(id) : null,
  ]);
  const path = `/structure/programmes/${program.id}`;
  const href = (to: Tab) => `${path}?tab=${to}`;
  const courses = program.baskets.reduce((sum, b) => sum + b.courses, program.unbasketed.courses);
  const { durationSemesters: length } = program;
  // A programme from an older course list may have neither; without them no class is made for its batches.
  const missing = [!program.department && 'No department', !length && 'No number of semesters'].filter(Boolean);
  const grows = program.status === 'active' && length !== null;
  return (
    <>
      <PageHeader
        icon={<PageIcon name="programmes" />}
        title={program.name}
        description={[
          program.code,
          program.department,
          length && `${length} ${length === 1 ? 'semester' : 'semesters'}`,
          program.status === 'archived' && 'Archived',
          missing.length > 0 && `${missing.join(' and ').replace(' and No', ' and no')} yet: set it with Edit`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <ProgrammeWindow program={program} departments={departments} />
            {outcomes && files}
            {(outcomes ? outcomes.canEdit : grows || tab === 'baskets') && (
              <AddOne tab={tab} path={path} data={outcomes} />
            )}
          </>
        }
      >
        <TabNav
          inCard
          open={href(tab)}
          tabs={[
            { href: href('courses'), label: 'Courses', count: courses },
            { href: href('batches'), label: 'Batches', count: program.intakes },
            { href: href('baskets'), label: 'Baskets', count: program.baskets.length },
            ...(keepsOutcomes ? [{ href: href('outcomes'), label: 'Outcomes' }] : []),
          ]}
        />
        {tab === 'courses' && (
          <Courses
            program={program}
            search={search}
            path={path}
            catalogue={(['courses.create', 'courses.manage', 'courses.view'] as const).some((p) =>
              viewer.permissions.has(p),
            )}
          />
        )}
        {tab === 'batches' && (
          <Batches program={program} search={search} path={path} people={can(viewer, 'members.view', {})} />
        )}
        {tab === 'baskets' && <Baskets program={program} open={search.group} path={path} />}
        {outcomes && <OutcomesTab data={outcomes} open={search.outcome} path={path} />}
      </PageHeader>
      {grows && (
        <>
          <AddCourses
            plans={plans}
            programId={program.id}
            semester={typeof search.semester === 'number' ? search.semester : undefined}
          />
          <AddBatches plans={plans.filter((plan) => plan.id === program.id)} today={istDayKey(new Date())} />
        </>
      )}
      <BasketWindow program={program} />
    </>
  );
}

const ONE = {
  courses: { key: 'courses', label: 'Add courses' },
  batches: { key: 'batches', label: 'Add batches' },
  baskets: { key: 'basket', label: 'New basket' },
  outcomes: { key: 'outcome', label: 'Add outcome' },
} as const;

// The one main button of a tab. While a programme has no outcomes, starting from a ready list is.
const AddOne = ({ tab, path, data }: { tab: Tab; path: string; data: Outcomes | null }) => (
  <Button asChild variant={data?.outcomes.length === 0 ? 'outline' : 'default'}>
    <NewLink href={`${path}?tab=${tab}&new=${ONE[tab].key}`}>
      <PlusIcon /> {ONE[tab].label}
    </NewLink>
  </Button>
);

function ProgrammeWindow({ program, departments }: { program: ProgramDetail; departments: DepartmentOption[] }) {
  const { departmentId, department } = program;
  const options = departments.map((d) => ({ value: d.id, label: d.label }));
  // Its own stays a choice when it is archived: saving another box must not move the programme.
  if (departmentId && !options.some((one) => one.value === departmentId)) {
    options.unshift({ value: departmentId, label: `${department} (archived)` });
  }
  return (
    <FormDialog
      trigger={<Button variant="outline">Edit</Button>}
      icon={<PageIcon name="programmes" className="size-8" />}
      title={`Edit ${program.code}`}
      description="A programme that has classes stays in its department."
      action={saveProgram}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="id" value={program.id} />
      <Field name="name" label="Name">
        <Input name="name" required maxLength={160} autoComplete="off" defaultValue={program.name} />
      </Field>
      <Field name="code" label="Short code" hint="Its batches and their classes are called by it, and change with it.">
        <Input
          name="code"
          required
          maxLength={20}
          autoComplete="off"
          defaultValue={program.code}
          className="uppercase sm:w-56"
        />
      </Field>
      <Choice
        name="departmentId"
        label="Department"
        options={options}
        defaultValue={departmentId ?? undefined}
        placeholder="Choose a department"
      />
      <Field name="durationSemesters" label="How long it takes">
        <NumberInput
          name="durationSemesters"
          required
          min={1}
          max={12}
          unit="semesters"
          defaultValue={program.durationSemesters ?? undefined}
        />
      </Field>
      <Choice
        name="status"
        label="Status"
        options={[
          { value: 'active', label: 'Active' },
          { value: 'archived', label: 'Archived' },
        ]}
        defaultValue={program.status}
      />
    </FormDialog>
  );
}

// --- Courses ---

async function Courses({
  program,
  search: { page, semester, basket, course },
  path,
  catalogue,
}: {
  program: ProgramDetail;
  search: z.infer<typeof Search>;
  path: string;
  // Whether the viewer may open the catalogue.
  catalogue: boolean;
}) {
  const { rows, total } = await listCurriculum(program.id, page, {
    ...(semester && { semester: semester === NONE ? null : semester }),
    ...(basket && { basket: basket === NONE ? null : basket }),
  });
  const query = { tab: 'courses', ...(semester && { semester: String(semester) }), ...(basket && { basket }) };
  const at = (over: Record<string, string>) =>
    `${path}?${new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over })}`;
  const open = rows.find((row) => row.courseId === course);
  const none = program.noSemester;
  return (
    <>
      {program.semesters.some((one) => one.courses > 0) && (
        <Semesters program={program} shown={semester} href={(n) => `${path}?tab=courses&semester=${n}`} />
      )}
      {none > 0 && (
        <p className="bg-brand-soft flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-4 py-2.5 text-sm">
          {none} {none === 1 ? 'course has' : 'courses have'} no semester, so no class is made for{' '}
          {none === 1 ? 'it' : 'them'}.
          <Link
            href={semester === NONE ? `${path}?tab=courses` : `${path}?tab=courses&semester=${NONE}`}
            scroll={false}
            className="text-brand-ink inline-flex min-h-6 items-center font-medium underline underline-offset-4 pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
          >
            {semester === NONE ? 'Show all courses' : `Show ${none === 1 ? 'it' : 'them'}`}
          </Link>
        </p>
      )}
      <FilterForm action={path}>
        <input type="hidden" name="tab" value="courses" />
        <FilterChoice
          name="semester"
          label="Semester"
          all="All semesters"
          options={[
            ...program.semesters.map((one) => ({ value: String(one.semester), label: `Semester ${one.semester}` })),
            ...(none > 0 ? [{ value: NONE, label: 'No semester' }] : []),
          ]}
          defaultValue={semester ? String(semester) : undefined}
        />
        {program.baskets.length > 0 && (
          <FilterChoice
            name="basket"
            label="Basket"
            all="All baskets"
            options={[
              ...program.baskets.map((b) => ({ value: b.name, label: b.name })),
              { value: NONE, label: 'No basket' },
            ]}
            defaultValue={basket}
          />
        )}
      </FilterForm>
      <DataTable
        bare
        cards
        current={course}
        columns={[
          {
            header: 'Course',
            cell: (c: CurriculumRow) => (
              <Link
                href={at({ course: c.courseId })}
                scroll={false}
                className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
              >
                <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                  {c.title}
                </span>
                <span className="text-muted-foreground text-xs">{c.code}</span>
              </Link>
            ),
          },
          {
            header: 'Semester',
            className: 'max-sm:text-right',
            cell: (c) =>
              c.semester ? (
                <>
                  <span className="text-muted-foreground sm:hidden">Semester </span>
                  {c.semester}
                </>
              ) : (
                <Badge variant="warning" className="normal-case">
                  Not set
                </Badge>
              ),
          },
          {
            header: 'Credits',
            className: 'max-sm:hidden',
            cell: (c) => <span className="tabular-nums">{creditTotal(c.credits)}</span>,
          },
          {
            header: 'Theory, practical, project',
            className: 'max-md:hidden',
            cell: (c) => <span className="text-muted-foreground tabular-nums">{formatCredits(c.credits)}</span>,
          },
          {
            header: 'Basket',
            className: 'max-sm:hidden',
            cell: (c) => c.basket ?? <span className="text-muted-foreground">None</span>,
          },
        ]}
        rows={rows}
        rowKey={(c) => c.courseId}
        total={total}
        page={page}
        pageSize={pageSize}
        query={query}
        path={path}
        empty={
          semester || basket
            ? 'No course here. Choose another semester or basket.'
            : 'No courses yet. Add what each semester teaches: a term’s classes are made from it.'
        }
      />
      {open && (
        <SidePanel key={open.courseId} title={open.title} description={open.code ?? undefined} closeHref={at({})}>
          <div className="flex flex-wrap gap-2">
            {(program.semesters.length > 0 || program.baskets.length > 0) && (
              <CourseWindow program={program} course={open} />
            )}
            {catalogue && (
              <Button asChild variant="outline">
                <Link href={`/catalog/${open.courseId}`}>Open in the catalogue</Link>
              </Button>
            )}
          </div>
          <dl className="grid text-sm">
            <FactRow label="Semester">{open.semester ?? 'Not set'}</FactRow>
            <FactRow label="Credits">
              {creditTotal(open.credits)} · {formatCredits(open.credits)}
            </FactRow>
            <FactRow label="Basket">{open.basket ?? 'None'}</FactRow>
          </dl>
          <ActionForm
            action={removeProgrammeCourse}
            submitLabel="Remove from the programme"
            submitVariant="outline"
            submitSize="sm"
            undo={{
              message: `${open.code ?? open.title} removed. Its classes stay as they are.`,
              action: addProgrammeCourse,
              fields: {
                programId: program.id,
                courseId: open.courseId,
                semester: String(open.semester ?? ''),
                basket: open.basket ?? '',
              },
            }}
          >
            <input type="hidden" name="programId" value={program.id} />
            <input type="hidden" name="courseId" value={open.courseId} />
          </ActionForm>
        </SidePanel>
      )}
    </>
  );
}

// What each semester holds: a column a semester, as tall as its credits, which opens its courses. The table under it
// says the same in words.
function Semesters({
  program,
  shown,
  href,
}: {
  program: ProgramDetail;
  shown: number | typeof NONE | undefined;
  href: (semester: number) => string;
}) {
  const most = Math.max(1, ...program.semesters.map((one) => one.credits));
  const all = program.semesters.reduce((sum, one) => sum + one.credits, 0);
  return (
    <figure className="grid gap-2">
      <figcaption className="text-muted-foreground flex flex-wrap items-baseline justify-between gap-x-4 text-[0.8125rem]">
        <b className="text-foreground text-sm font-semibold">Credits by semester</b>
        <span className="tabular-nums">{all} in all</span>
      </figcaption>
      {/* On a touch screen each column is as wide as a finger needs; more of them than fit scroll. */}
      <div className="-m-0.5 overflow-x-auto p-0.5">
        <div className="grid min-w-full gap-2 pointer-coarse:w-max">
          <ol className="grid auto-cols-fr grid-flow-col border-b">
            {program.semesters.map(({ semester, courses, credits }) => (
              <li key={semester} className="min-w-0 pointer-coarse:min-w-11">
                <Link
                  href={href(semester)}
                  scroll={false}
                  aria-current={semester === shown ? 'true' : undefined}
                  aria-label={`Semester ${semester}: ${courses} ${courses === 1 ? 'course' : 'courses'}, ${credits} credits`}
                  className="hover:bg-muted/60 focus-visible:ring-ring/60 aria-[current]:bg-brand-soft/60 grid h-24 content-end justify-items-center gap-1 rounded-t-xl px-1 outline-none focus-visible:ring-2"
                >
                  <span className="text-xs font-semibold tabular-nums">{credits}</span>
                  <span
                    className={cn('bg-brand w-6 max-w-full rounded-t', credits === 0 && 'bg-border')}
                    style={{ height: `${Math.max(2, Math.round((56 * credits) / most))}px` }}
                  />
                </Link>
              </li>
            ))}
          </ol>
          <ol aria-hidden="true" className="text-muted-foreground grid auto-cols-fr grid-flow-col text-center text-xs">
            {program.semesters.map(({ semester, courses }) => (
              <li key={semester} className="grid min-w-0 leading-tight pointer-coarse:min-w-11">
                <span className="text-foreground font-medium">
                  <span className="max-md:hidden">Semester </span>
                  {semester}
                </span>
                <span className="max-sm:hidden">
                  {courses} {courses === 1 ? 'course' : 'courses'}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </figure>
  );
}

function CourseWindow({ program, course }: { program: ProgramDetail; course: CurriculumRow }) {
  return (
    <FormDialog
      trigger={<Button>Edit</Button>}
      icon={<PageIcon name="curriculum" className="size-8" />}
      title={`Edit ${course.code ?? course.title}`}
      description="When a batch takes it. Its title and credits are changed in the catalogue."
      action={saveProgrammeCourse}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="programId" value={program.id} />
      <input type="hidden" name="courseId" value={course.courseId} />
      {program.semesters.length > 0 && (
        <Choice
          name="semester"
          label="Semester"
          none="Not decided yet"
          options={program.semesters.map(({ semester }) => ({
            value: String(semester),
            label: `Semester ${semester}`,
          }))}
          defaultValue={String(course.semester ?? '')}
        />
      )}
      {program.baskets.length > 0 && (
        <Choice
          name="basket"
          label="Basket"
          none="No basket"
          options={program.baskets.map((b) => ({ value: b.name, label: b.name }))}
          defaultValue={course.basket ?? ''}
        />
      )}
    </FormDialog>
  );
}

// --- Batches ---

const BATCH = { active: 'Studying', graduated: 'Finished' } as const;

async function Batches({
  program,
  search: { page, batch },
  path,
  people,
}: {
  program: ProgramDetail;
  search: z.infer<typeof Search>;
  path: string;
  // Whether this person may open the students of a batch.
  people: boolean;
}) {
  const { rows, total } = await listIntakes(program.id, page);
  const at = (over: Record<string, string>) =>
    `${path}?${new URLSearchParams({ tab: 'batches', ...(page > 1 && { page: String(page) }), ...over })}`;
  const open = rows.find((row) => row.id === batch);
  return (
    <>
      <DataTable
        bare
        cards
        current={batch}
        columns={[
          {
            header: 'Batch',
            cell: (b: IntakeRow) => (
              <Link
                href={at({ batch: b.id })}
                scroll={false}
                className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
              >
                <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                  {b.name}
                </span>
                <span className="text-muted-foreground text-xs sm:hidden">
                  {b.semester ? `Semester ${b.semester} · ` : ''}
                  {b.students.toLocaleString('en-IN')} {b.students === 1 ? 'student' : 'students'}
                </span>
              </Link>
            ),
          },
          { header: 'Semester now', className: 'max-sm:hidden', cell: (b) => b.semester ?? '—' },
          {
            header: 'Sections',
            className: 'max-sm:hidden',
            cell: (b) =>
              b.sections.length > 0 ? b.sections.join(', ') : <span className="text-muted-foreground">None</span>,
          },
          {
            header: 'Students',
            className: 'max-sm:hidden',
            cell: (b) => <span className="tabular-nums">{b.students.toLocaleString('en-IN')}</span>,
          },
          {
            header: 'Status',
            className: 'max-sm:text-right',
            cell: (b) => <Badge variant={statusTone(b.status)}>{BATCH[b.status]}</Badge>,
          },
        ]}
        rows={rows}
        rowKey={(b) => b.id}
        total={total}
        page={page}
        pageSize={pageSize}
        query={{ tab: 'batches' }}
        path={path}
        empty="No batches yet. A batch is everyone who starts in the same year."
      />
      {open && (
        <SidePanel key={open.id} title={open.name} description={program.name} closeHref={at({})}>
          <div className="flex flex-wrap gap-2">
            {people && (
              <Button asChild>
                <Link href={`/people?batch=${open.id}`}>See its students</Link>
              </Button>
            )}
            <BatchWindow programId={program.id} batch={open} />
          </div>
          <dl className="grid text-sm">
            <FactRow label="Semester now">{open.semester ?? 'None'}</FactRow>
            <FactRow label="Started in">{open.startYear}</FactRow>
            <FactRow label="Sections">{open.sections.join(', ') || 'None'}</FactRow>
            <FactRow label="Students">{open.students.toLocaleString('en-IN')}</FactRow>
            <FactRow label="Status">{BATCH[open.status]}</FactRow>
          </dl>
        </SidePanel>
      )}
    </>
  );
}

function BatchWindow({ programId, batch }: { programId: string; batch: IntakeRow }) {
  return (
    <FormDialog
      trigger={<Button variant="outline">Edit</Button>}
      icon={<PageIcon name="batches" className="size-8" />}
      title={`Edit ${batch.name}`}
      description="It is named after the programme and its years."
      action={saveIntake}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="programId" value={programId} />
      <input type="hidden" name="id" value={batch.id} />
      <Field name="startYear" label="Year it starts">
        <NumberInput name="startYear" required min={1990} max={2100} defaultValue={batch.startYear} />
      </Field>
      <ListEditor
        name="sections"
        label="Sections"
        noun="section"
        max={MAX_SECTIONS}
        maxLength={10}
        initial={batch.sections.map((text) => ({ text }))}
        hint="Leave the box empty when the batch has none."
      />
      <Choice
        name="status"
        label="Status"
        options={[
          { value: 'active', label: BATCH.active },
          { value: 'graduated', label: BATCH.graduated },
        ]}
        defaultValue={batch.status}
      />
    </FormDialog>
  );
}

// --- Baskets ---

type Basket = ProgramDetail['baskets'][number];
const KIND = { core: 'Everyone takes every course', choice: 'Students choose from it' } as const;

function Baskets({ program, open: id, path }: { program: ProgramDetail; open?: string; path: string }) {
  const open = program.baskets.find((b) => b.id === id);
  return (
    <>
      <DataTable
        bare
        cards
        current={id}
        columns={[
          {
            header: 'Basket',
            cell: (b: Basket) => (
              <Link
                href={`${path}?tab=baskets&group=${b.id}`}
                scroll={false}
                className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
              >
                <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                  {b.name}
                </span>
                {b.title && <span className="text-muted-foreground text-xs">{b.title}</span>}
              </Link>
            ),
          },
          {
            header: 'Kind',
            className: 'max-sm:hidden',
            cell: (b) => (b.scope ? KIND[b.scope] : <span className="text-muted-foreground">Not set</span>),
          },
          {
            header: 'Courses',
            className: 'max-sm:text-right',
            cell: (b) => (
              <span className="tabular-nums">
                {b.courses}
                <span className="text-muted-foreground sm:hidden"> {b.courses === 1 ? 'course' : 'courses'}</span>
              </span>
            ),
          },
          {
            header: 'Credits',
            className: 'max-sm:hidden',
            cell: (b) => <span className="tabular-nums">{b.credits}</span>,
          },
          {
            header: 'A student needs',
            className: 'max-sm:hidden',
            cell: (b) =>
              b.minCredits === null ? (
                <span className="text-muted-foreground">Not set</span>
              ) : (
                `${b.minCredits} credits`
              ),
          },
        ]}
        rows={program.baskets}
        rowKey={(b) => b.id}
        empty="No baskets yet. A basket is a group of courses, such as the electives of a semester."
      />
      {open && (
        <SidePanel
          key={open.id}
          title={open.name}
          description={open.title ?? undefined}
          closeHref={`${path}?tab=baskets`}
        >
          <div className="flex flex-wrap gap-2">
            <BasketWindow program={program} basket={open} />
            <Button asChild variant="outline">
              <Link href={`${path}?${new URLSearchParams({ tab: 'courses', basket: open.name })}`}>
                See its courses
              </Link>
            </Button>
          </div>
          <dl className="grid text-sm">
            <FactRow label="Kind">{open.scope ? KIND[open.scope] : 'Not set'}</FactRow>
            <FactRow label="Courses">{open.courses}</FactRow>
            <FactRow label="Credits in it">{open.credits}</FactRow>
            <FactRow label="A student needs">
              {open.minCredits === null ? 'Not set' : `${open.minCredits} credits`}
            </FactRow>
          </dl>
          {open.courses > 0 ? (
            <p className="text-muted-foreground text-sm">
              To remove this basket, move its courses to another one first.
            </p>
          ) : (
            <ActionForm
              action={removeBasket}
              submitLabel="Remove this basket"
              submitVariant="outline"
              submitSize="sm"
              undo={{
                message: `${open.name} removed.`,
                action: saveBasket,
                fields: {
                  programId: program.id,
                  name: open.name,
                  title: open.title ?? '',
                  scope: open.scope ?? '',
                  minCredits: String(open.minCredits ?? ''),
                },
              }}
            >
              <input type="hidden" name="programId" value={program.id} />
              <input type="hidden" name="basketId" value={open.id} />
            </ActionForm>
          )}
        </SidePanel>
      )}
    </>
  );
}

function BasketWindow({ program, basket }: { program: ProgramDetail; basket?: Basket }) {
  return (
    <FormDialog
      {...(basket ? { trigger: <Button>Edit</Button> } : { openParam: 'basket' })}
      icon={<PageIcon name="baskets" className="size-8" />}
      title={basket ? `Edit ${basket.name}` : 'New basket'}
      description={basket ? 'Renaming a basket keeps its courses.' : 'A group of courses, such as Electives I.'}
      action={saveBasket}
      submitLabel={basket ? 'Save changes' : 'Add basket'}
      successMessage={basket ? 'Saved.' : 'Basket added.'}
    >
      <input type="hidden" name="programId" value={program.id} />
      {basket && <input type="hidden" name="basketId" value={basket.id} />}
      <Field name="name" label="Name">
        <Input
          name="name"
          required
          maxLength={60}
          autoComplete="off"
          defaultValue={basket?.name}
          placeholder="Electives I"
        />
      </Field>
      <Field name="title" label="Title">
        <Input
          name="title"
          maxLength={120}
          autoComplete="off"
          defaultValue={basket?.title ?? ''}
          placeholder="Professional electives"
        />
      </Field>
      <Choice
        name="scope"
        label="Kind"
        {...(basket && !basket.scope && { none: 'Not set' })}
        options={[
          { value: 'core', label: KIND.core },
          { value: 'choice', label: KIND.choice },
        ]}
        defaultValue={basket ? (basket.scope ?? '') : undefined}
      />
      <Field name="minCredits" label="Credits a student needs from it">
        <NumberInput
          name="minCredits"
          min={0}
          max={300}
          step={0.5}
          unit="credits"
          defaultValue={basket?.minCredits ?? ''}
        />
      </Field>
    </FormDialog>
  );
}

// --- Outcomes ---

type Outcomes = Awaited<ReturnType<typeof getProgramOutcomes>>;
type Outcome = Outcomes['outcomes'][number];

function OutcomesTab({ data, open: code, path }: { data: Outcomes; open?: string; path: string }) {
  const { program, outcomes, missing, canEdit, courses } = data;
  const open = outcomes.find((one) => one.code === code);
  const back = `${path}?tab=outcomes`;
  const share = (one: Outcome) => (courses > 0 ? (one.courses.length / courses) * 100 : 0);
  return (
    <>
      {outcomes.length > 0 && missing.length > 0 && (
        <ul className="bg-warning/10 grid gap-1 rounded-2xl px-4 py-3 text-sm">
          {missing.map(({ code, courses: linked }) => (
            <li key={code}>
              <b className="font-semibold">{linked.map((c) => c.code ?? c.title).join(', ')}</b>{' '}
              {linked.length === 1 ? 'supports' : 'support'} {code}, which this programme does not have. It counts for
              nothing here.
            </li>
          ))}
        </ul>
      )}
      {outcomes.length === 0 ? (
        <div className="grid justify-items-center gap-4 py-8 text-center">
          <div className="grid gap-1">
            <p className="font-semibold">No outcomes yet</p>
            <p className="text-muted-foreground max-w-md text-sm text-balance">
              What a student can do at the end of this programme.{' '}
              {canEdit &&
                'An engineering programme starts from the list NBA asks for; every word of it can be changed.'}
            </p>
          </div>
          {canEdit && <StartFromList programId={program.id} />}
        </div>
      ) : (
        <DataTable
          bare
          cards
          current={code}
          columns={[
            {
              header: 'Outcome',
              className: 'max-sm:col-span-2',
              cell: (o: Outcome) => (
                <Link
                  href={`${back}&outcome=${o.code}`}
                  scroll={false}
                  className="group flex min-w-0 items-center gap-3 leading-snug outline-none pointer-coarse:min-h-11 max-sm:pointer-coarse:-my-1.5"
                >
                  <OutcomeCode code={o.code} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                      {o.name}
                    </span>
                    <span className="text-muted-foreground line-clamp-1 max-w-3xl text-[0.8125rem] max-sm:hidden">
                      {o.statement || 'No statement yet'}
                    </span>
                    <span className="flex items-center gap-3 text-xs sm:hidden">
                      <Progress aria-hidden="true" value={share(o)} className="h-1.5 flex-1" />
                      <span className="text-muted-foreground w-28 text-right tabular-nums">
                        {o.courses.length} of {courses} courses
                      </span>
                    </span>
                  </span>
                </Link>
              ),
            },
            {
              header: 'Courses that support it',
              className: 'w-52 max-sm:hidden',
              cell: (o) => (
                <span className="grid gap-1.5">
                  <span className="text-[0.8125rem] tabular-nums">
                    {o.courses.length === 0 ? (
                      <span className="text-muted-foreground">None yet</span>
                    ) : (
                      <>
                        <b className="font-semibold">{o.courses.length}</b> of {courses}
                      </>
                    )}
                  </span>
                  <Progress aria-hidden="true" value={share(o)} className="h-1.5" />
                </span>
              ),
            },
          ]}
          rows={outcomes}
          rowKey={(o) => o.code}
          empty=""
        />
      )}
      {canEdit && outcomes.length > 0 && !outcomes.some((one) => one.kind === 'po') && (
        <StartFromList programId={program.id} />
      )}
      {open && (
        <SidePanel
          key={open.code}
          title={open.name}
          description={`${open.code} · ${open.kind === 'po' ? 'Programme outcome' : 'Programme-specific outcome'}`}
          closeHref={back}
        >
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <OutcomeWindow programId={program.id} outcome={open} />
            </div>
          )}
          <p className="text-sm leading-relaxed">{open.statement || 'No statement yet.'}</p>
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">Courses that support it</h3>
            {open.courses.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                None yet. A course says it on the Outcomes tab of its class.
              </p>
            ) : (
              <ul className="grid divide-y text-sm">
                {open.courses.map((course) => (
                  <li key={course.id} className="flex gap-3 py-2 first:pt-0">
                    {course.code && <span className="w-20 shrink-0 font-semibold tabular-nums">{course.code}</span>}
                    <span className="min-w-0">{course.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {canEdit && open.removable && (
            <ActionForm
              action={removeOutcome}
              submitLabel={`Remove ${open.code}`}
              submitVariant="outline"
              submitSize="sm"
              confirm={{
                title: `Remove ${open.code}?`,
                message:
                  open.courses.length === 0
                    ? 'No course links to it.'
                    : `${open.courses.length === 1 ? '1 course links' : `${open.courses.length} courses link`} to it. The links stay, but do not count for this programme.`,
              }}
            >
              <input type="hidden" name="programId" value={program.id} />
              <input type="hidden" name="code" value={open.code} />
            </ActionForm>
          )}
        </SidePanel>
      )}
      {canEdit && (
        <OutcomeWindow programId={program.id} next={{ po: nextCode(outcomes, 'po'), pso: nextCode(outcomes, 'pso') }} />
      )}
    </>
  );
}

const StartFromList = ({ programId }: { programId: string }) => (
  <ActionForm action={startOutcomes} submitLabel="Start from the 11 NBA engineering outcomes">
    <input type="hidden" name="programId" value={programId} />
  </ActionForm>
);

function OutcomeWindow({
  programId,
  outcome,
  next,
}: {
  programId: string;
  outcome?: Outcome;
  // The code a new one gets, by its kind; null where there is no room for more.
  next?: { po: string | null; pso: string | null };
}) {
  return (
    <FormDialog
      {...(outcome ? { trigger: <Button>Edit</Button> } : { openParam: 'outcome' })}
      icon={<PageIcon name="outcomes" className="size-8" />}
      title={outcome ? `Edit ${outcome.code}` : 'Add outcome'}
      description="What a student can do at the end of this programme."
      action={outcome ? editOutcome : addOutcome}
      submitLabel={outcome ? 'Save changes' : 'Add outcome'}
      successMessage={outcome ? 'Saved.' : 'Outcome added.'}
    >
      <input type="hidden" name="programId" value={programId} />
      {outcome && <input type="hidden" name="code" value={outcome.code} />}
      {next && (
        <Choice
          name="kind"
          label="Kind"
          options={[
            ...(next.po ? [{ value: 'po', label: `Programme outcome (${next.po})` }] : []),
            ...(next.pso ? [{ value: 'pso', label: `Programme-specific outcome (${next.pso})` }] : []),
          ]}
          defaultValue={next.pso ? 'pso' : 'po'}
        />
      )}
      <Field name="name" label="Name">
        <Input
          name="name"
          required
          maxLength={OUTCOME_LIMITS.name}
          autoComplete="off"
          defaultValue={outcome?.name}
          placeholder="Problem analysis"
        />
      </Field>
      <Field name="statement" label="Statement">
        <Textarea
          name="statement"
          required
          rows={4}
          maxLength={OUTCOME_LIMITS.statement}
          defaultValue={outcome?.statement}
        />
      </Field>
    </FormDialog>
  );
}
