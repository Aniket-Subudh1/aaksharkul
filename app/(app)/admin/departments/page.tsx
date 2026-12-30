import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveDepartment, saveSchool } from '../../structure/actions';
import { Field } from '@/components/action-form';
import { Choice } from '@/components/choice';
import { EmptyState, PageNav } from '@/components/data-table';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireModule } from '@/lib/auth/modules';
import { listDepartments, listSchools, type DepartmentRow, type SchoolRow } from '@/lib/data/structure';
import { statusTone, wordLabel } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Departments' };

const Search = z.object({ page: pageParam.catch(1) });

export default function DepartmentsPage({ searchParams }: PageProps<'/admin/departments'>) {
  return (
    <Preload>
      <Departments searchParams={searchParams} />
    </Preload>
  );
}

async function Departments({ searchParams }: { searchParams: PageProps<'/admin/departments'>['searchParams'] }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { page } = Search.parse(await searchParams);
  const [{ rows, total }, schools] = await Promise.all([listDepartments(page), listSchools()]);
  const choices = schools.filter((sc) => sc.status === 'active');
  return (
    <>
      <PageHeader
        icon={<PageIcon name="departments" />}
        title="Departments"
        description="Every programme and course belongs to one department. Departments can be grouped into schools, each with a dean."
        actions={
          <>
            <SchoolDialog />
            <DepartmentDialog schools={choices} />
          </>
        }
      />
      <section aria-labelledby="schools" className="mb-6 grid gap-3">
        <h2 id="schools" className="eyebrow">
          Schools
        </h2>
        {schools.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No schools yet. Add one to group departments under a dean; departments work without one.
          </p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
            {schools.map((sc) => (
              <li key={sc.id} className="surface flex items-start gap-4 p-5">
                <span className="icon-chip size-11">
                  <PageIcon name="structure" className="size-8" />
                </span>
                <div className="grid min-w-0 flex-1 gap-1">
                  <p className="eyebrow">{sc.code}</p>
                  <p className="leading-snug font-medium">{sc.name}</p>
                  <p className="text-muted-foreground text-xs">
                    {sc.departments === 1 ? '1 department' : `${sc.departments} departments`}
                  </p>
                  <Badge variant={statusTone(sc.status)} className="mt-1">
                    {wordLabel(sc.status)}
                  </Badge>
                </div>
                <SchoolDialog school={sc} />
              </li>
            ))}
          </ul>
        )}
        <h2 className="eyebrow mt-3">Departments</h2>
      </section>
      {rows.length === 0 ? (
        <EmptyState icon={<PageIcon name="departments" />} text="Add the first department with Add department." />
      ) : (
        <div className="grid gap-5">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
            {rows.map((d) => (
              <li key={d.id} className="surface flex items-start gap-4 p-5">
                <span className="icon-chip size-11">
                  <PageIcon name="departments" className="size-8" />
                </span>
                <div className="grid min-w-0 flex-1 gap-1">
                  <p className="eyebrow">
                    {d.code}
                    {d.schoolCode && ` · ${d.schoolCode}`}
                  </p>
                  <p className="leading-snug font-medium">{d.name}</p>
                  <Badge variant={statusTone(d.status)} className="mt-1">
                    {wordLabel(d.status)}
                  </Badge>
                </div>
                <DepartmentDialog department={d} schools={choices} />
              </li>
            ))}
          </ul>
          <PageNav
            shown={rows.length}
            total={total}
            page={page}
            pageSize={pageSize}
            query={{}}
            path="/admin/departments"
          />
        </div>
      )}
    </>
  );
}

function DepartmentDialog({ department, schools }: { department?: DepartmentRow; schools: SchoolRow[] }) {
  return (
    <FormDialog
      trigger={
        department ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${department.code}`}>
            Edit
          </Button>
        ) : (
          <Button>
            <PlusIcon weight="bold" /> Add department
          </Button>
        )
      }
      icon={<PageIcon name="departments" className="size-8" />}
      title={department ? `Edit ${department.code}` : 'Add a department'}
      description="Programmes and courses are filed under a department."
      openParam={department ? undefined : 'department'}
      action={saveDepartment}
      submitLabel={department ? 'Save changes' : 'Add department'}
      successMessage={department ? 'Department updated.' : 'Department added.'}
    >
      {department && <input type="hidden" name="id" value={department.id} />}
      <Field name="name" label="Name">
        <Input
          name="name"
          required
          maxLength={120}
          defaultValue={department?.name}
          placeholder="Computer Science and Engineering"
        />
      </Field>
      <Field name="code" label="Code">
        <Input
          name="code"
          required
          maxLength={10}
          defaultValue={department?.code}
          placeholder="CSE"
          className="sm:w-40"
        />
      </Field>
      <Choice
        name="schoolId"
        label="School"
        hint="Its dean oversees the department's classes."
        none="No school"
        options={schools.map((sc) => ({ value: sc.id, label: `${sc.code} · ${sc.name}` }))}
        defaultValue={department?.schoolId ?? ''}
      />
      {department ? (
        <Choice
          name="status"
          label="Status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ]}
          defaultValue={department.status}
        />
      ) : (
        <input type="hidden" name="status" value="active" />
      )}
    </FormDialog>
  );
}

// M14 (ROL-01).
function SchoolDialog({ school }: { school?: SchoolRow }) {
  return (
    <FormDialog
      trigger={
        school ? (
          <Button variant="outline" size="sm" aria-label={`Edit ${school.code}`}>
            Edit
          </Button>
        ) : (
          <Button variant="outline">
            <PlusIcon weight="bold" /> Add school
          </Button>
        )
      }
      icon={<PageIcon name="structure" className="size-8" />}
      title={school ? `Edit ${school.code}` : 'Add a school'}
      description="A school groups departments. Its dean sees every class and report of those departments."
      openParam={school ? undefined : 'school'}
      action={saveSchool}
      submitLabel={school ? 'Save changes' : 'Add school'}
      successMessage={school ? 'School updated.' : 'School added.'}
    >
      {school && <input type="hidden" name="id" value={school.id} />}
      <Field name="name" label="Name">
        <Input
          name="name"
          required
          maxLength={120}
          defaultValue={school?.name}
          placeholder="School of Engineering and Technology"
        />
      </Field>
      <Field name="code" label="Code">
        <Input name="code" required maxLength={10} defaultValue={school?.code} placeholder="SOET" className="sm:w-40" />
      </Field>
      {school ? (
        <Choice
          name="status"
          label="Status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ]}
          defaultValue={school.status}
        />
      ) : (
        <input type="hidden" name="status" value="active" />
      )}
    </FormDialog>
  );
}
