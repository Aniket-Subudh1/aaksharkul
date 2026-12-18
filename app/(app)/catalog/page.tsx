import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { saveCourse } from './actions';
import { CourseFields } from './course-fields';
import { FilterChoice } from '@/components/choice';
import { DataTable } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { FormDialog } from '@/components/form-dialog';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { getCatalogStats, listCatalog, listProgramsForSelect, type CatalogRow } from '@/lib/data/courses';
import { creditTotal, formatCredits } from '@/lib/domain/catalog';
import { statusTone, wordLabel } from '@/lib/format';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Course catalogue' };

const flag = z.literal('1').optional().catch(undefined);
const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(80).optional().catch(undefined),
  program: objectId.optional().catch(undefined),
  basket: z.string().max(60).optional().catch(undefined),
  status: z.enum(['draft', 'active', 'archived']).optional().catch(undefined),
  mine: flag,
});

export default function CatalogPage({ searchParams }: PageProps<'/catalog'>) {
  return (
    <Preload>
      <Catalog searchParams={searchParams} />
    </Preload>
  );
}

async function Catalog({ searchParams }: { searchParams: PageProps<'/catalog'>['searchParams'] }) {
  'use cache: private';
  await requireModule('structure');
  cacheLife('screen');
  const search = Search.parse(await searchParams);
  const viewer = await requireViewer('member');
  const creates = viewer.permissions.has('courses.create');
  const [{ rows, total }, programmes, stats] = await Promise.all([
    listCatalog(search.page, {
      q: search.q,
      programId: search.program,
      basket: search.program ? search.basket : undefined,
      status: search.status,
      mine: search.mine === '1',
    }),
    listProgramsForSelect(),
    getCatalogStats(),
  ]);
  const baskets = programmes.find((p) => p.id === search.program)?.baskets ?? [];
  const query = Object.fromEntries(
    Object.entries(search).filter(
      (entry): entry is [string, string] => entry[0] !== 'page' && typeof entry[1] === 'string',
    ),
  );
  return (
    <PageHeader
      icon={<PageIcon name="catalog" />}
      title="Course catalogue"
      description="Every course, once. Open a course to see what it teaches; its coordinator keeps it complete."
      actions={
        creates && (
          <FormDialog
            trigger={
              <Button>
                <PlusIcon weight="bold" /> New course
              </Button>
            }
            icon={<PageIcon name="catalog" className="size-8" />}
            title="New course"
            description="Its code, title and credits. Its coordinator fills in the rest on the course's page."
            openParam="course"
            action={saveCourse}
            submitLabel="Add course"
            successMessage="Course added. Opening it…"
          >
            <CourseFields />
          </FormDialog>
        )
      }
      stats={[
        { label: 'Courses', value: stats.total, icon: <PageIcon name="catalog" className="size-7" /> },
        { label: 'Active', value: stats.active, icon: <PageIcon name="course" className="size-7" /> },
        { label: 'No coordinator', value: stats.unassigned, icon: <PageIcon name="profile" className="size-7" /> },
      ]}
    >
      <FilterForm
        action="/catalog"
        submitLabel="Search"
        search={{
          name: 'q',
          label: 'Search courses',
          placeholder: 'Code or title, like CSE2101',
          defaultValue: search.q,
        }}
      >
        <FilterChoice
          name="program"
          label="Programme"
          all="All programmes"
          options={programmes.map((p) => ({ value: p.id, label: p.label }))}
          defaultValue={search.program}
        />
        {baskets.length > 0 && (
          <FilterChoice
            name="basket"
            label="Basket"
            all="All baskets"
            options={baskets.map((b) => ({ value: b, label: b }))}
            defaultValue={search.basket}
          />
        )}
        <FilterChoice
          name="status"
          label="Status"
          all="Any status"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'draft', label: 'Draft' },
            { value: 'archived', label: 'Archived' },
          ]}
          defaultValue={search.status}
        />
        {creates && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="mine"
              value="1"
              defaultChecked={search.mine === '1'}
              className="accent-foreground size-4"
            />
            Courses I coordinate
          </label>
        )}
      </FilterForm>
      <DataTable
        bare
        columns={[
          {
            header: 'Course',
            cell: (c: CatalogRow) => (
              <Link href={`/catalog/${c.id}`} className="group grid leading-tight">
                <span className="group-hover:text-primary font-medium">{c.code}</span>
                <span className="text-muted-foreground text-xs">{c.title}</span>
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
          {
            header: 'Coordinator',
            cell: (c) => c.coordinator ?? <span className="text-muted-foreground">Not assigned</span>,
          },
          {
            header: 'Status',
            cell: (c) => <Badge variant={statusTone(c.status)}>{wordLabel(c.status)}</Badge>,
          },
        ]}
        rows={rows}
        rowKey={(c) => c.id}
        total={total}
        page={search.page}
        pageSize={pageSize}
        query={query}
        path="/catalog"
        empty={
          Object.keys(query).length > 0
            ? 'No course matches. Try fewer filters or another spelling.'
            : 'The catalogue is empty. An administrator adds courses with New course.'
        }
      />
    </PageHeader>
  );
}
