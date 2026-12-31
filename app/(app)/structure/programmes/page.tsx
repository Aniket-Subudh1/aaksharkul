import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { AddBatches, AddCourses, AddProgrammes } from '../lists';
import { StructureTabs } from '../tabs';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { IntentLink } from '@/components/intent-link';
import { NewLink } from '@/components/new-link';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Preload } from '@/components/preload';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { can } from '@/lib/auth/access';
import { requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listDepartmentsForSelect, listProgramPlans, listPrograms } from '@/lib/data/structure';
import { istDayKey } from '@/lib/domain/time';
import { statusTone, wordLabel } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Programmes' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  department: objectId.optional().catch(undefined),
  status: z.enum(['active', 'archived']).optional().catch(undefined),
});

export default function ProgrammesPage({ searchParams }: PageProps<'/structure/programmes'>) {
  return (
    <Preload>
      <Programmes searchParams={searchParams} />
    </Preload>
  );
}

async function Programmes({ searchParams }: Pick<PageProps<'/structure/programmes'>, 'searchParams'>) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const viewer = await requireViewer('structure.manage');
  const { page, q, department, status } = Search.parse(await searchParams);
  const [{ rows, total }, departments, plans] = await Promise.all([
    listPrograms(page, { q, departmentId: department, status }),
    listDepartmentsForSelect(),
    listProgramPlans(),
  ]);
  const query = Object.fromEntries(
    Object.entries({ q, department, status }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  const opening = (key: string) => `/structure/programmes?${new URLSearchParams({ ...query, new: key })}`;
  return (
    <>
      <PageHeader
        icon={<PageIcon name="structure" />}
        title="Academic structure"
        description="Departments, programmes, batches and terms that classes and marks hang from."
        actions={
          departments.length > 0 && (
            <>
              {plans.length > 0 && (
                <Button asChild variant="outline">
                  <NewLink href={opening('batches')}>Add batches</NewLink>
                </Button>
              )}
              <Button asChild>
                <NewLink href={opening('programmes')}>
                  <PlusIcon /> Add programmes
                </NewLink>
              </Button>
            </>
          )
        }
      >
        <StructureTabs whole={can(viewer, 'structure.manage', {})} />
        <FilterForm
          action="/structure/programmes"
          submitLabel="Search"
          search={{ name: 'q', label: 'Search programmes', placeholder: 'Search code or name', defaultValue: q }}
        >
          <FilterChoice
            name="department"
            label="Department"
            all="All departments"
            options={[
              ...departments.map((d) => ({ value: d.id, label: d.label })),
              // One that is archived is reached from its own panel; one outside the viewer's part filters nothing.
              ...(department &&
              !departments.some((d) => d.id === department) &&
              rows.every((p) => p.departmentCode === rows.at(0)?.departmentCode)
                ? [{ value: department, label: rows.at(0)?.departmentCode ?? 'Another department' }]
                : []),
            ]}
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
          cards
          columns={[
            {
              header: 'Programme',
              cell: (p) => (
                <IntentLink
                  href={`/structure/programmes/${p.id}`}
                  className="group grid min-w-0 content-center leading-snug outline-none pointer-coarse:min-h-11"
                >
                  <span className="text-sm font-semibold group-hover:underline group-focus-visible:underline">
                    {p.name}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {p.code}
                    <span className="sm:hidden">
                      {' '}
                      · {p.intakes} {p.intakes === 1 ? 'batch' : 'batches'}
                    </span>
                  </span>
                </IntentLink>
              ),
            },
            {
              header: 'Department',
              className: 'max-sm:hidden',
              cell: (p) => p.departmentCode ?? <Badge variant="warning">Not set</Badge>,
            },
            {
              header: 'Semesters',
              className: 'max-sm:hidden',
              cell: (p) => <span className="tabular-nums">{p.durationSemesters ?? '—'}</span>,
            },
            {
              header: 'Batches',
              className: 'max-sm:hidden',
              cell: (p) => <span className="tabular-nums">{p.intakes}</span>,
            },
            {
              header: 'Courses',
              className: 'max-sm:hidden',
              cell: (p) => <span className="tabular-nums">{p.courses}</span>,
            },
            {
              header: 'Status',
              className: 'max-sm:text-right',
              cell: (p) => <Badge variant={statusTone(p.status)}>{wordLabel(p.status)}</Badge>,
            },
          ]}
          rows={rows}
          rowKey={(p) => p.id}
          total={total}
          page={page}
          pageSize={pageSize}
          query={query}
          path="/structure/programmes"
          empty={
            Object.keys(query).length > 0
              ? 'No programme matches. Try another word, or clear the filters.'
              : departments.length > 0
                ? 'No programmes yet. Add the first ones: what students are admitted to, like a B.Tech. in one branch.'
                : 'Add your departments first. Every programme belongs to one.'
          }
        />
      </PageHeader>
      <AddProgrammes
        departments={departments}
        department={departments.some((one) => one.id === department) ? department : undefined}
        outcomes={viewerHas(viewer, 'outcomes')}
      />
      {/* Before the first programme the page itself says what comes first, also to a link that asks for one of these. */}
      {plans.length > 0 && (
        <>
          <AddBatches plans={plans} today={istDayKey(new Date())} />
          <AddCourses plans={plans} />
        </>
      )}
    </>
  );
}
