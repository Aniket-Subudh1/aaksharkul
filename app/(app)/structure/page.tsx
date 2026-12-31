import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveDepartment, saveSchool } from './actions';
import { AddBatches, AddCourses, AddDepartments, AddProgrammes, AddSchools, AddTerms } from './lists';
import { StructureTabs } from './tabs';
import { Field } from '@/components/action-form';
import { Checklist, type ChecklistStep } from '@/components/checklist';
import { Choice, FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { NewLink } from '@/components/new-link';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Preload } from '@/components/preload';
import { SchoolArt } from '@/components/school-art';
import { FactRow, Fold } from '@/components/section';
import { SidePanel } from '@/components/side-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { can } from '@/lib/auth/access';
import { hasModule, requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import {
  getSetupDone,
  getSetupState,
  listDepartments,
  listDepartmentsForSelect,
  listProgramPlans,
  listSchools,
  type DepartmentRow,
  type SchoolRow,
  type SetupState,
} from '@/lib/data/structure';
import { SETUP_STEPS, setupDone, type SetupStep } from '@/lib/domain/setup';
import { istDayKey } from '@/lib/domain/time';
import { statusTone, wordLabel } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';
import type { Permission } from '@/lib/schemas/permissions';

export const metadata: Metadata = { title: 'Academic structure' };

const Search = z.object({
  page: pageParam.catch(1),
  school: objectId.optional().catch(undefined),
  // The department open in the side panel, or the schools.
  department: objectId.optional().catch(undefined),
  schools: z.literal('1').optional().catch(undefined),
});

export default function StructurePage({ searchParams }: PageProps<'/structure'>) {
  return (
    <Preload>
      <Structure searchParams={searchParams} />
    </Preload>
  );
}

// M24 (UNI-01; J1): a university's departments and, until it is set up, the steps that are left.
async function Structure({ searchParams }: Pick<PageProps<'/structure'>, 'searchParams'>) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const viewer = await requireViewer('structure.manage');
  const { page, school, department, schools: listing } = Search.parse(await searchParams);
  const [{ rows, total }, schools, done] = await Promise.all([
    listDepartments(page, school),
    listSchools(),
    getSetupDone(),
  ]);
  // Only whoever keeps the whole university sees how far it is set up, and adds schools, departments and terms.
  const whole = done !== null;
  const left = done && Object.values(done).includes(false) ? await getSetupState() : null;
  const none = left !== null && left.departments + left.schools + left.terms === 0;
  const query = { ...(school && { school }) };
  const at = (over: Record<string, string>) => {
    const params = new URLSearchParams({ ...query, ...(page > 1 && { page: String(page) }), ...over });
    return params.size ? `/structure?${params}` : '/structure';
  };
  const open = rows.find((row) => row.id === department);
  const list = (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {schools.length > 0 && (
          <FilterForm action="/structure">
            <FilterChoice
              name="school"
              label="School"
              all="All schools"
              options={schools.map((one) => ({ value: one.id, label: `${one.code} · ${one.name}` }))}
              defaultValue={school}
            />
          </FilterForm>
        )}
        {whole && (
          <Button asChild variant="link" size="sm" className="px-0">
            {schools.length > 0 ? (
              <Link href={at({ schools: '1' })} scroll={false}>
                Change the schools
              </Link>
            ) : (
              <NewLink href={at({ new: 'schools' })}>Add schools</NewLink>
            )}
          </Button>
        )}
      </div>
      <DataTable
        bare
        cards
        current={department}
        columns={[
          {
            header: 'Department',
            cell: (one) => (
              <Link
                href={at({ department: one.id })}
                scroll={false}
                className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
              >
                <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                  {one.name}
                </span>
                <span className="text-muted-foreground text-xs">
                  {one.code}
                  {one.schoolCode && <span className="sm:hidden"> · {one.schoolCode}</span>}
                </span>
              </Link>
            ),
          },
          {
            header: 'School',
            className: 'max-sm:hidden',
            cell: (one) => one.schoolCode ?? <span className="text-muted-foreground">None</span>,
          },
          {
            header: 'Programmes',
            className: 'max-sm:hidden',
            cell: (one) => <span className="tabular-nums">{one.programs}</span>,
          },
          {
            header: 'Status',
            className: 'max-sm:text-right',
            cell: (one) => <Badge variant={statusTone(one.status)}>{wordLabel(one.status)}</Badge>,
          },
        ]}
        rows={rows}
        rowKey={(one) => one.id}
        total={total}
        page={page}
        pageSize={pageSize}
        query={query}
        path="/structure"
        empty={school ? 'No department of this school.' : 'No departments yet. Programmes and teachers belong to one.'}
      />
    </div>
  );
  return (
    <>
      <PageHeader
        icon={<PageIcon name="structure" />}
        title="Academic structure"
        description="Departments, programmes, batches and terms that classes and marks hang from."
        actions={
          // Until the university is set up its steps are the way in.
          whole &&
          !left && (
            <Button asChild>
              <NewLink href={at({ new: 'departments' })}>
                <PlusIcon /> Add departments
              </NewLink>
            </Button>
          )
        }
      >
        {left && <Setup state={left} permissions={viewer.permissions} />}
        {!none && (
          <>
            <StructureTabs whole={whole} />
            {/* On a phone the steps that are left come first, and the list opens on a press or for what is asked of it. */}
            {left && total > 0 ? (
              <Fold label={n(total, 'department')} open={page > 1 || school !== undefined}>
                {list}
              </Fold>
            ) : (
              list
            )}
          </>
        )}
      </PageHeader>
      {whole && (
        <>
          <AddSchools />
          <AddDepartments
            schools={schools
              .filter((one) => one.status === 'active')
              .map((one) => ({ value: one.id, label: `${one.code} · ${one.name}` }))}
          />
        </>
      )}
      {left && <StepWindows state={left} />}
      {open && (
        <SidePanel key={open.id} title={open.name} description={open.code} closeHref={at({})}>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={`/structure/programmes?department=${open.id}`}>See its programmes</Link>
            </Button>
            {/* Whoever keeps a school changes its departments too. */}
            {can(viewer, 'structure.manage', { schoolId: open.schoolId }) && (
              <DepartmentWindow department={open} schools={schools} whole={whole} />
            )}
          </div>
          <dl className="grid text-sm">
            <FactRow label="School">
              {schools.find((one) => one.id === open.schoolId)?.name ?? open.schoolCode ?? 'None'}
            </FactRow>
            <FactRow label="Programmes">{open.programs}</FactRow>
            <FactRow label="Status">{wordLabel(open.status)}</FactRow>
          </dl>
        </SidePanel>
      )}
      {whole && listing && (
        <SidePanel
          title="Schools"
          description="A school groups departments. Its dean sees every class and report of them."
          closeHref={at({})}
        >
          <div>
            <AddSchools
              trigger={
                <Button variant="outline">
                  <PlusIcon /> Add schools
                </Button>
              }
            />
          </div>
          <ul className="border-t">
            {schools.map((one) => (
              <li key={one.id} className="flex items-center gap-4 border-b py-3">
                <span className="grid min-w-0 flex-1">
                  <span className="text-sm font-semibold">{one.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {one.code} · {one.departments} {one.departments === 1 ? 'department' : 'departments'}
                    {one.status === 'archived' && ' · Archived'}
                  </span>
                </span>
                <SchoolWindow school={one} />
              </li>
            ))}
          </ul>
        </SidePanel>
      )}
    </>
  );
}

const n = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;
const said = (...parts: (string | false)[]) => parts.filter(Boolean).join(' · ');

type Step = {
  title: string;
  // What it asks for, and once it is done what it brought.
  asks: string;
  brought: (state: SetupState) => string;
  action: string;
  href: string;
  also?: ChecklistStep['also'];
  // The steps it needs, and how that is said.
  after?: { steps: SetupStep[]; words: string };
  // What whoever does it may do, beyond keeping the structure.
  needs?: Permission;
};

const STEPS: Record<SetupStep, Step> = {
  departments: {
    title: 'Departments',
    asks: 'The name of each, and the school it is in if you have schools.',
    brought: (s) => said(n(s.departments, 'department'), s.schools > 0 && n(s.schools, 'school')),
    action: 'Add departments',
    href: '/structure?new=departments',
    also: { label: 'Add schools first', href: '/structure?new=schools' },
  },
  programmes: {
    title: 'Programmes',
    asks: 'Each with its department, and how many semesters it takes.',
    brought: (s) =>
      said(
        n(s.programs, 'programme'),
        s.noDepartment > 0 && `${s.noDepartment} ${s.noDepartment === 1 ? 'has' : 'have'} no department`,
      ),
    action: 'Add programmes',
    href: '/structure?new=programmes',
    after: { steps: ['departments'], words: 'After departments' },
  },
  intakes: {
    title: 'Batches and sections',
    asks: 'The students who began in a year, and how many sections they are in.',
    brought: (s) => n(s.intakes, 'batch', 'batches'),
    action: 'Add batches',
    href: '/structure?new=batches',
    after: { steps: ['programmes'], words: 'After programmes' },
  },
  terms: {
    title: 'Terms',
    asks: 'The first and the last day of each semester.',
    brought: (s) => n(s.terms, 'term'),
    action: 'Add terms',
    href: '/structure?new=terms',
  },
  courses: {
    title: 'Courses',
    asks: 'What each programme teaches in each of its semesters.',
    brought: (s) =>
      said(
        n(s.courses, 'course'),
        s.noCourses > 0 && `${n(s.noCourses, 'programme')} without any`,
        s.noSemester > 0 && `${s.noSemester} ${s.noSemester === 1 ? 'has' : 'have'} no semester`,
      ),
    action: 'Add courses',
    href: '/structure?new=courses',
    after: { steps: ['programmes'], words: 'After programmes' },
  },
  people: {
    title: 'Students and teachers',
    asks: 'Their names and roll numbers, a section at a time or all in one file.',
    brought: (s) =>
      said(
        n(s.students, 'student'),
        s.unplaced > 0 && `${s.unplaced.toLocaleString('en-IN')} in no batch`,
        !s.teachers && 'no teachers yet',
      ),
    action: 'Add people',
    href: '/people?new=people',
    after: { steps: ['intakes'], words: 'After batches' },
    needs: 'members.manage',
  },
  marking: {
    title: 'Marking policy',
    asks: 'How marks add up, what it takes to pass, and the grades.',
    brought: (s) => n(s.policies ?? 0, 'policy', 'policies'),
    action: 'Set it up',
    href: '/settings/marking-policy?new=policy',
    needs: 'evaluation.manage',
  },
  classes: {
    title: 'Classes',
    asks: 'Made for you: one for each course and each section.',
    brought: (s) => n(s.classes, 'class', 'classes'),
    action: 'Make the classes',
    href: '/classes?new=make',
    after: { steps: ['terms', 'courses', 'people', 'marking'], words: 'After the steps above' },
    needs: 'courses.manage',
  },
};

// The way from an empty university to the classes of its first term (M24 J1), until every step is done. The school
// beside it is built as the steps are.
function Setup({ state, permissions }: { state: SetupState; permissions: ReadonlySet<Permission> }) {
  const done = setupDone(state);
  const steps = SETUP_STEPS.filter((key) => key in done).map((key): ChecklistStep => {
    const { title, asks, brought, action, href, also, after, needs } = STEPS[key];
    const waits = !done[key] && after?.steps.some((step) => done[step] === false);
    const others = needs !== undefined && !permissions.has(needs);
    return {
      title,
      detail: done[key] ? brought(state) : asks,
      done: done[key] ?? false,
      action,
      again: 'Add more',
      href: waits || others ? null : href,
      here: href.startsWith('/structure?'),
      waiting: waits ? after?.words : 'Someone else does this',
      also: state.schools === 0 ? also : undefined,
    };
  });
  const count = steps.filter((step) => step.done).length;
  return (
    <div className="grid items-center gap-x-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <Checklist
        bare
        title="Set up your university"
        readyTitle="Your university is set up"
        hint="Each step is saved as you go."
        steps={steps}
      />
      <SchoolArt
        scene={count < 2 ? 'plot' : count < steps.length - 1 ? 'walls' : 'university'}
        sizes="18rem"
        className="w-full max-lg:hidden"
      />
    </div>
  );
}

const STATUS = [
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
];

// The windows of the steps after the first, for as long as the checklist opens them.
async function StepWindows({ state }: { state: SetupState }) {
  const [departments, plans, outcomes] = await Promise.all([
    listDepartmentsForSelect(),
    listProgramPlans(),
    hasModule('outcomes'),
  ]);
  const today = istDayKey(new Date());
  return (
    <>
      <AddProgrammes departments={departments} outcomes={outcomes} />
      <AddBatches plans={plans} today={today} />
      <AddTerms today={today} lastTerm={state.lastTerm} />
      <AddCourses plans={plans} />
    </>
  );
}

function DepartmentWindow({
  department,
  schools,
  whole,
}: {
  department: DepartmentRow;
  // Those the viewer keeps.
  schools: SchoolRow[];
  whole: boolean;
}) {
  return (
    <FormDialog
      trigger={<Button variant="outline">Edit</Button>}
      icon={<PageIcon name="departments" className="size-8" />}
      title={`Edit ${department.code}`}
      description="Programmes, courses and teachers belong to a department."
      action={saveDepartment}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="id" value={department.id} />
      <NameAndCode name={department.name} code={department.code} />
      <Choice
        name="schoolId"
        label="School"
        none={whole ? 'No school' : undefined}
        options={schools
          .filter((one) => one.status === 'active' || one.id === department.schoolId)
          .map((one) => ({ value: one.id, label: `${one.code} · ${one.name}` }))}
        defaultValue={department.schoolId ?? ''}
      />
      <Choice name="status" label="Status" options={STATUS} defaultValue={department.status} />
    </FormDialog>
  );
}

// M14 (ROL-01).
function SchoolWindow({ school }: { school: SchoolRow }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Edit ${school.code}`}>
          Edit
        </Button>
      }
      icon={<PageIcon name="structure" className="size-8" />}
      title={`Edit ${school.code}`}
      description="To move a department to another school, edit the department."
      action={saveSchool}
      submitLabel="Save changes"
      successMessage="Saved."
    >
      <input type="hidden" name="id" value={school.id} />
      <NameAndCode name={school.name} code={school.code} />
      <Choice name="status" label="Status" options={STATUS} defaultValue={school.status} />
    </FormDialog>
  );
}

const NameAndCode = ({ name, code }: { name: string; code: string }) => (
  <>
    <Field name="name" label="Name">
      <Input name="name" required maxLength={120} autoComplete="off" defaultValue={name} />
    </Field>
    <Field name="code" label="Short code">
      <Input name="code" required maxLength={10} autoComplete="off" defaultValue={code} className="uppercase sm:w-40" />
    </Field>
  </>
);
