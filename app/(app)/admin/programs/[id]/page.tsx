import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PencilSimpleIcon, PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import {
  addProgrammeCourse,
  removeProgrammeCourse,
  saveBaskets,
  saveIntake,
  saveProgram,
  saveProgramOutcomes,
} from '../../../structure/actions';
import { Field, FieldErrors } from '@/components/action-form';
import { Choice, FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { DialogStep, FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { RowMenu } from '@/components/row-menu';
import { Fact, Section } from '@/components/section';
import { TabNav } from '@/components/tab-nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  getProgram,
  listIntakes,
  listCurriculum,
  listDepartmentsForSelect,
  type IntakeRow,
  type CurriculumRow,
  type ProgramDetail,
} from '@/lib/data/structure';
import { requireModule } from '@/lib/auth/modules';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import { statusTone, wordLabel } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Programme' };

const TABS = ['courses', 'baskets', 'outcomes', 'batches'] as const;
type Tab = (typeof TABS)[number];

// `basket=-` lists the courses in no basket.
const Search = z.object({
  tab: z.enum(TABS).catch('courses'),
  page: pageParam.catch(1),
  basket: z.string().max(60).optional().catch(undefined),
});

export default function ProgramPage({ params, searchParams }: PageProps<'/admin/programs/[id]'>) {
  return (
    <Preload>
      <Program params={params} searchParams={searchParams} />
    </Preload>
  );
}

async function Program({
  params,
  searchParams,
}: {
  params: PageProps<'/admin/programs/[id]'>['params'];
  searchParams: PageProps<'/admin/programs/[id]'>['searchParams'];
}) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { id } = await params;
  const { tab, page, basket } = Search.parse(await searchParams);
  const program = await getProgram(id);
  const departments = await listDepartmentsForSelect();
  const department = departments.find((d) => d.id === program.departmentId)?.label ?? null;
  const path = `/admin/programs/${program.id}`;
  const href = (to: Tab) => `${path}?tab=${to}`;
  return (
    <>
      <PageHeader
        icon={<PageIcon name="programmes" />}
        title={`${program.code} · ${program.name}`}
        description={department ?? 'No department yet: set one before creating offerings.'}
        actions={
          <FormDialog
            trigger={
              <Button variant="outline">
                <PencilSimpleIcon weight="duotone" /> Edit details
              </Button>
            }
            icon={<PageIcon name="programmes" className="size-8" />}
            title={`Edit ${program.code}`}
            description="Offerings copy the programme's department, so a programme with offerings keeps its department."
            action={saveProgram}
            submitLabel="Save changes"
            successMessage="Programme updated."
          >
            <input type="hidden" name="id" value={program.id} />
            <Field name="name" label="Name">
              <Input name="name" required maxLength={160} defaultValue={program.name} />
            </Field>
            <Field name="code" label="Code">
              <Input name="code" required maxLength={20} defaultValue={program.code} className="sm:w-56" />
            </Field>
            <Choice
              name="departmentId"
              label="Department"
              options={departments.map((d) => ({ value: d.id, label: d.label }))}
              defaultValue={program.departmentId ?? undefined}
              placeholder="Choose a department"
            />
            <Field name="durationSemesters" label="How long it takes">
              <NumberInput
                name="durationSemesters"
                required
                min={1}
                max={12}
                unit="semesters"
                defaultValue={program.durationSemesters ?? 8}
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
        }
      />
      <div className="grid gap-6">
        <dl className="surface grid grid-cols-2 gap-x-6 gap-y-4 p-5 md:grid-cols-4">
          <Fact label="Department">{department ?? <Badge variant="warning">Not set</Badge>}</Fact>
          <Fact label="Duration">
            {program.durationSemesters ? `${program.durationSemesters} semesters` : 'Not set'}
          </Fact>
          <Fact label="Courses">{program.baskets.reduce((n, b) => n + b.courses, program.unbasketed.courses)}</Fact>
          <Fact label="Status">
            <Badge variant={statusTone(program.status)}>{wordLabel(program.status)}</Badge>
          </Fact>
        </dl>
        <div>
          <TabNav
            open={href(tab)}
            tabs={[
              { href: href('courses'), label: 'Courses' },
              { href: href('baskets'), label: 'Baskets', count: program.baskets.length },
              { href: href('outcomes'), label: 'Outcomes' },
              { href: href('batches'), label: 'Batches' },
            ]}
          />
          {tab === 'courses' && <Curriculum program={program} page={page} basket={basket} path={path} />}
          {tab === 'baskets' && <Baskets program={program} />}
          {tab === 'outcomes' && <Outcomes program={program} />}
          {tab === 'batches' && <Batches programId={program.id} page={page} path={path} />}
        </div>
      </div>
    </>
  );
}

async function Batches({ programId, page, path }: { programId: string; page: number; path: string }) {
  const batches = await listIntakes(programId, page);
  return (
    <Section
      icon={<PageIcon name="batches" className="size-8" />}
      title="Batches"
      description="An intake year of students. Sections split a batch for offerings and enrolment."
      action={<IntakeDialog programId={programId} />}
    >
      <DataTable
        bare
        columns={[
          { header: 'Name', cell: (b) => <span className="font-medium">{b.name}</span> },
          { header: 'Starts', cell: (b) => b.startYear, className: 'tabular-nums' },
          { header: 'Sections', cell: (b) => (b.sections.length > 0 ? b.sections.join(', ') : 'None') },
          {
            header: 'Status',
            cell: (b) => <Badge variant={statusTone(b.status)}>{wordLabel(b.status)}</Badge>,
          },
          {
            header: 'Edit',
            className: 'w-0 text-right',
            cell: (b) => <IntakeDialog programId={programId} batch={b} />,
          },
        ]}
        rows={batches.rows}
        rowKey={(b) => b.id}
        total={batches.total}
        page={page}
        pageSize={pageSize}
        query={{ tab: 'batches' }}
        path={path}
        empty="Add the first batch with Add batch."
      />
    </Section>
  );
}

type Basket = ProgramDetail['baskets'][number];
const KIND = { core: 'Core: students take every course', choice: 'Choice: students pick from it' } as const;

// The action takes every basket of the programme at once, so the ones not being changed go along as they are.
const basketFields = (b: Basket, i: number) => ({
  [`basketId_${i}`]: b.id,
  [`name_${i}`]: b.name,
  [`title_${i}`]: b.title ?? '',
  [`scope_${i}`]: b.scope ?? '',
  [`minCredits_${i}`]: String(b.minCredits ?? ''),
});
const allBaskets = (program: ProgramDetail): Record<string, string> => ({
  programId: program.id,
  rows: String(program.baskets.length),
  ...Object.assign({}, ...program.baskets.map(basketFields)),
});

function BasketDialog({ program, basket }: { program: ProgramDetail; basket?: Basket }) {
  const at = basket ? program.baskets.indexOf(basket) : program.baskets.length;
  const others: Record<string, string> = Object.assign(
    { programId: program.id, rows: String(Math.max(at + 1, program.baskets.length)) },
    ...program.baskets.filter((b) => b !== basket).map((b) => basketFields(b, program.baskets.indexOf(b))),
  );
  return (
    <FormDialog
      trigger={
        basket ? (
          <Button variant="outline" size="sm">
            Edit
          </Button>
        ) : (
          <Button variant="outline" size="sm">
            <PlusIcon weight="bold" /> Add basket
          </Button>
        )
      }
      icon={<PageIcon name="baskets" className="size-8" />}
      title={basket ? `Edit ${basket.name}` : 'Add a basket'}
      description={basket ? 'Renaming a basket keeps its courses.' : 'A group of courses in the programme structure.'}
      action={saveBaskets}
      submitLabel={basket ? 'Save changes' : 'Add basket'}
      successMessage={basket ? 'Saved.' : 'Basket added.'}
    >
      {Object.entries(others).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {basket && <input type="hidden" name={`basketId_${at}`} value={basket.id} />}
      <Field name={`name_${at}`} label="Name">
        <Input name={`name_${at}`} required maxLength={60} defaultValue={basket?.name} placeholder="Basket I" />
      </Field>
      <Field name={`title_${at}`} label="Title">
        <Input
          name={`title_${at}`}
          maxLength={120}
          defaultValue={basket?.title ?? ''}
          placeholder="Foundation courses"
        />
      </Field>
      <Choice
        name={`scope_${at}`}
        label="Kind"
        none="Not set"
        options={[
          { value: 'core', label: KIND.core },
          { value: 'choice', label: KIND.choice },
        ]}
        defaultValue={basket?.scope ?? ''}
      />
      <Field name={`minCredits_${at}`} label="Credits a student needs from it">
        <NumberInput
          name={`minCredits_${at}`}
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

function Baskets({ program }: { program: ProgramDetail }) {
  const all = allBaskets(program);
  const rows = [...program.baskets, null];
  return (
    <Section
      icon={<PageIcon name="baskets" className="size-8" />}
      title="Baskets"
      description="The groups of the programme structure, such as Basket I (core) or Basket IV (choice), with the credits a student takes from each."
      action={program.baskets.length < 12 && <BasketDialog program={program} />}
    >
      <DataTable
        bare
        columns={[
          {
            header: 'Basket',
            cell: (b: Basket | null) => (
              <span className="grid">
                <span className="font-medium">{b?.name ?? 'No basket'}</span>
                {b?.title && <span className="text-muted-foreground text-xs">{b.title}</span>}
              </span>
            ),
          },
          { header: 'Kind', cell: (b) => (b?.scope ? wordLabel(b.scope) : 'Not set') },
          {
            header: 'Courses',
            className: 'text-right tabular-nums',
            cell: (b) => (b ?? program.unbasketed).courses,
          },
          {
            header: 'Credits',
            className: 'text-right tabular-nums',
            cell: (b) => (
              <>
                {(b ?? program.unbasketed).credits}
                {b && b.minCredits !== null && (
                  <span className="text-muted-foreground"> · at least {b.minCredits}</span>
                )}
              </>
            ),
          },
          {
            header: 'Edit',
            className: 'w-0 text-right',
            cell: (b) =>
              b && (
                <span className="flex items-center justify-end gap-1">
                  <BasketDialog program={program} basket={b} />
                  <RowMenu
                    label={b.name}
                    items={[
                      b.courses > 0
                        ? { kind: 'disabled', label: 'Remove', reason: 'Move its courses to another basket first.' }
                        : {
                            kind: 'action',
                            label: 'Remove',
                            destructive: true,
                            action: saveBaskets,
                            fields: { ...all, [`remove_${program.baskets.indexOf(b)}`]: 'true' },
                            undo: {
                              message: `${b.name} removed.`,
                              action: saveBaskets,
                              fields: { ...all, [`basketId_${program.baskets.indexOf(b)}`]: '' },
                            },
                          },
                    ]}
                  />
                </span>
              ),
          },
        ]}
        rows={rows}
        rowKey={(b) => b?.id ?? 'none'}
        empty="No baskets yet."
      />
    </Section>
  );
}

async function Curriculum({
  program,
  page,
  basket,
  path,
}: {
  program: ProgramDetail;
  page: number;
  basket?: string;
  path: string;
}) {
  const { rows, total } = await listCurriculum(program.id, page, basket === '-' ? '' : basket || undefined);
  const baskets = program.baskets.map((b) => ({ value: b.name, label: b.name }));
  return (
    <Section
      icon={<PageIcon name="curriculum" className="size-8" />}
      title="Courses"
      description="The catalogue courses this programme lists. Offerings for its batches can only be of these courses."
      action={
        <FormDialog
          trigger={
            <Button variant="outline" size="sm">
              <PlusIcon weight="bold" /> Add course
            </Button>
          }
          icon={<PageIcon name="curriculum" className="size-8" />}
          title="Add a course to the programme"
          description="The course must be in the catalogue. Most courses arrive with the course list upload."
          action={addProgrammeCourse}
          submitLabel="Add course"
          successMessage="Course added."
        >
          <input type="hidden" name="programId" value={program.id} />
          <Field name="code" label="Course code">
            <Input name="code" required maxLength={20} placeholder="CSE2101" className="sm:w-56" />
          </Field>
          <Choice name="basket" label="Basket" none="No basket" options={baskets} />
        </FormDialog>
      }
    >
      {program.baskets.length > 0 && (
        <FilterForm action={path} submitLabel="Show">
          <input type="hidden" name="tab" value="courses" />
          <FilterChoice
            name="basket"
            label="Basket"
            all="All baskets"
            options={[...baskets, { value: '-', label: 'No basket' }]}
            defaultValue={basket}
          />
        </FilterForm>
      )}
      <DataTable
        bare
        columns={[
          {
            header: 'Course',
            cell: (c: CurriculumRow) => (
              <Link href={`/catalog/${c.courseId}`} className="grid gap-0.5 hover:underline">
                <span className="font-medium">{c.code}</span>
                <span className="text-muted-foreground text-sm">{c.title}</span>
              </Link>
            ),
          },
          {
            header: 'Credits',
            cell: (c) => (
              <span className="tabular-nums" title={`${creditTotal(c.credits)} credits`}>
                {formatCredits(c.credits)}
              </span>
            ),
          },
          { header: 'Basket', cell: (c) => c.basket ?? 'None' },
          {
            header: 'Actions',
            className: 'w-0 text-right',
            cell: (c) => (
              <RowMenu
                label={c.code ?? c.title}
                items={[
                  {
                    kind: 'action',
                    label: 'Remove from the programme',
                    destructive: true,
                    action: removeProgrammeCourse,
                    fields: { programId: program.id, courseId: c.courseId },
                    undo: {
                      message: `${c.code ?? c.title} removed. Its running offerings are not affected.`,
                      action: addProgrammeCourse,
                      fields: {
                        programId: program.id,
                        code: c.code ?? '',
                        semester: String(c.semester ?? ''),
                        basket: c.basket ?? '',
                      },
                    },
                  },
                ]}
              />
            ),
          },
        ]}
        rows={rows}
        rowKey={(c) => c.courseId}
        total={total}
        page={page}
        pageSize={pageSize}
        query={{ tab: 'courses', ...(basket && { basket }) }}
        path={path}
        empty="No courses yet. Add them with Add course, or upload the course list on Imports."
      />
    </Section>
  );
}

function IntakeDialog({ programId, batch }: { programId: string; batch?: IntakeRow }) {
  return (
    <FormDialog
      trigger={
        batch ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${batch.name}`}>
            Edit
          </Button>
        ) : (
          <Button variant="outline" size="sm">
            <PlusIcon weight="bold" /> Add batch
          </Button>
        )
      }
      icon={<PageIcon name="batches" className="size-8" />}
      title={batch ? `Edit ${batch.name}` : 'Add a batch'}
      description="It is named after the programme and its years. Offerings enrol a whole batch or one section."
      action={saveIntake}
      submitLabel={batch ? 'Save changes' : 'Add batch'}
      successMessage={batch ? 'Batch updated.' : 'Batch added.'}
    >
      <input type="hidden" name="programId" value={programId} />
      {batch && <input type="hidden" name="id" value={batch.id} />}
      <Field name="startYear" label="Year it started">
        <NumberInput
          name="startYear"
          required
          min={1990}
          max={2100}
          defaultValue={batch?.startYear}
          placeholder="2026"
        />
      </Field>
      <Field name="sections" label="Sections" hint="Separated by commas. Leave it empty when the batch has none.">
        <Input
          name="sections"
          maxLength={220}
          autoComplete="off"
          defaultValue={batch?.sections.join(', ')}
          placeholder="A, B, C"
        />
      </Field>
      <Choice
        name="status"
        label="Status"
        options={[
          { value: 'active', label: 'Active' },
          { value: 'graduated', label: 'Graduated' },
        ]}
        defaultValue={batch?.status ?? 'active'}
      />
    </FormDialog>
  );
}

function Outcomes({ program }: { program: ProgramDetail }) {
  const titled = program.outcomes.filter((o) => o.title).length;
  return (
    <Section
      icon={<PageIcon name="outcomes" className="size-8" />}
      title="Programme outcomes"
      description={`The codes PO1–PO12 and PSO1–PSO3 are the same in every programme; ${titled} of 15 have this programme's titles.`}
      action={
        <FormDialog
          trigger={
            <Button variant="outline" size="sm">
              <PencilSimpleIcon weight="duotone" /> Edit titles
            </Button>
          }
          steps={2}
          icon={<PageIcon name="outcomes" className="size-8" />}
          title="Programme outcome titles"
          description="Leave a box empty if the programme does not use that code; course mappings and reports then show the code alone."
          action={saveProgramOutcomes}
          submitLabel="Save titles"
          successMessage="Titles saved."
        >
          <input type="hidden" name="programId" value={program.id} />
          {[program.outcomes.slice(0, 8), program.outcomes.slice(8)].map((outcomes, i) => (
            <DialogStep key={i} n={i + 1}>
              <div className="grid gap-2">
                {outcomes.map((o) => (
                  <label key={o.code} className="grid grid-cols-[4rem_1fr] items-center gap-2">
                    <span className="text-sm font-semibold">{o.code}</span>
                    <Input name={`title_${o.code}`} maxLength={200} defaultValue={o.title} />
                  </label>
                ))}
              </div>
            </DialogStep>
          ))}
          <FieldErrors name="outcomeTitles" />
        </FormDialog>
      }
    >
      <ul className="surface grid gap-2.5 p-5 lg:grid-cols-2">
        {program.outcomes.map((o) => (
          <li key={o.code} className="flex gap-3 text-sm">
            <span className="bg-primary/10 text-primary h-fit min-w-12 rounded-md px-1.5 py-0.5 text-center text-xs font-semibold">
              {o.code}
            </span>
            <span className={o.title ? 'font-medium' : 'text-muted-foreground'}>{o.title || 'Not used'}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
