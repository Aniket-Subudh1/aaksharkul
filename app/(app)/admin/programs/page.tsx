import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveProgram } from '../../structure/actions';
import { Field } from '@/components/action-form';
import { Choice, FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requireModule } from '@/lib/auth/modules';
import { getStructureCounts, listDepartmentsForSelect, listPrograms } from '@/lib/data/structure';
import { statusTone, wordLabel } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Programmes' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  department: objectId.optional().catch(undefined),
  status: z.enum(['active', 'archived']).optional().catch(undefined),
});

export default function ProgramsPage({ searchParams }: PageProps<'/admin/programs'>) {
  return (
    <Preload>
      <Programs searchParams={searchParams} />
    </Preload>
  );
}

async function Programs({ searchParams }: { searchParams: PageProps<'/admin/programs'>['searchParams'] }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const { page, q, department, status } = Search.parse(await searchParams);
  const [{ rows, total }, departments, counts] = await Promise.all([
    listPrograms(page, { q, departmentId: department, status }),
    listDepartmentsForSelect(),
    getStructureCounts(),
  ]);
  const query = Object.fromEntries(
    Object.entries({ q, department, status }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  return (
    <PageHeader
      icon={<PageIcon name="programmes" />}
      title="Programmes"
      description="A programme lists its courses in baskets, titles its outcomes and holds the batches students belong to."
      actions={
        <FormDialog
          trigger={
            <Button>
              <PlusIcon weight="bold" /> Add programme
            </Button>
          }
          icon={<PageIcon name="programmes" className="size-8" />}
          title="Add a programme"
          description="You will continue on the programme page to add its courses, outcome titles and batches."
          action={saveProgram}
          submitLabel="Add programme"
          successMessage="Programme added."
        >
          <input type="hidden" name="status" value="active" />
          <Field name="name" label="Name">
            <Input name="name" required maxLength={160} placeholder="B.Tech. Computer Science and Engineering" />
          </Field>
          <Field name="code" label="Code">
            <Input name="code" required maxLength={20} placeholder="BTECH-CSE" className="sm:w-56" />
          </Field>
          <Choice
            name="departmentId"
            label="Department"
            options={departments.map((d) => ({ value: d.id, label: d.label }))}
            placeholder="Choose a department"
          />
          <Field name="durationSemesters" label="How long it takes">
            <NumberInput name="durationSemesters" required min={1} max={12} unit="semesters" defaultValue={8} />
          </Field>
        </FormDialog>
      }
      stats={[
        { label: 'Programmes', value: counts.programs, icon: <PageIcon name="programmes" className="size-7" /> },
        { label: 'Departments', value: counts.departments, icon: <PageIcon name="departments" className="size-7" /> },
        { label: 'Batches', value: counts.intakes, icon: <PageIcon name="batches" className="size-7" /> },
        {
          label: 'No department yet',
          value: counts.noDepartment,
          icon: <PageIcon name="departments" className="size-7" />,
        },
      ]}
    >
      <FilterForm
        action="/admin/programs"
        submitLabel="Search"
        search={{ name: 'q', label: 'Search programmes', placeholder: 'Code or name, like BTECH-CSE', defaultValue: q }}
      >
        <FilterChoice
          name="department"
          label="Department"
          all="All departments"
          options={departments.map((d) => ({ value: d.id, label: d.label }))}
          defaultValue={department}
        />
        <FilterChoice
          name="status"
          label="Status"
          all="Any status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ]}
          defaultValue={status}
        />
      </FilterForm>
      <DataTable
        bare
        columns={[
          {
            header: 'Programme',
            cell: (p) => (
              <Link href={`/admin/programs/${p.id}`} className="group grid leading-tight">
                <span className="group-hover:text-primary font-medium">{p.code}</span>
                <span className="text-muted-foreground text-xs">{p.name}</span>
              </Link>
            ),
          },
          {
            header: 'Department',
            cell: (p) => p.departmentCode ?? <Badge variant="warning">Not set</Badge>,
          },
          { header: 'Semesters', cell: (p) => p.durationSemesters ?? '—', className: 'text-right tabular-nums' },
          { header: 'Status', cell: (p) => <Badge variant={statusTone(p.status)}>{wordLabel(p.status)}</Badge> },
        ]}
        rows={rows}
        rowKey={(p) => p.id}
        total={total}
        page={page}
        pageSize={pageSize}
        query={query}
        path="/admin/programs"
        empty={
          Object.keys(query).length > 0
            ? 'No programme matches. Try another code or name.'
            : 'Add a department first, then the first programme with Add programme.'
        }
      />
    </PageHeader>
  );
}
