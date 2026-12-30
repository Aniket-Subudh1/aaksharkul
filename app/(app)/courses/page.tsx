import type { Metadata } from 'next';
import { connection } from 'next/server';
import { PlusIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { FilterChoice } from '@/components/choice';
import { EmptyState, PageNav } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { NewCourseDialog } from '@/components/new-course-dialog';
import { OfferingCard } from '@/components/offering-card';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { can } from '@/lib/auth/access';
import { requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listClassTerms } from '@/lib/data/offerings';
import { listDepartmentsForSelect } from '@/lib/data/structure';
import { listMyOfferings } from '@/lib/data/classroom';
import { wordsFor } from '@/lib/domain/words';
import { objectId, page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'My courses' };

const Search = z.object({
  page: pageParam.catch(1),
  q: z.string().trim().max(100).optional().catch(undefined),
  term: objectId.optional().catch(undefined),
  department: objectId.optional().catch(undefined),
});

export default function CoursesPage({ searchParams }: PageProps<'/courses'>) {
  return <Courses searchParams={searchParams} />;
}

// Live: a student's card shows how far they are, which is a record.
async function Courses({ searchParams }: { searchParams: PageProps<'/courses'>['searchParams'] }) {
  await connection();
  await requireModule('courses');
  const viewer = await requireViewer('member');
  const { page, q, term, department } = Search.parse(await searchParams);
  // Whoever oversees or runs every course sees every offering, with the term and department to narrow it.
  const isAdmin = can(viewer, 'courses.manage', {}) || can(viewer, 'courses.view', {});
  const structure = viewerHas(viewer, 'structure');
  // The list of departments is for whoever keeps the structure; anyone else asking for it is sent away from the page.
  const byDepartment = isAdmin && structure && viewer.permissions.has('structure.manage');
  const [{ rows, total }, terms, departments] = await Promise.all([
    listMyOfferings(page, { q, termId: term, departmentId: department }),
    isAdmin && structure ? listClassTerms() : null,
    byDepartment ? listDepartmentsForSelect() : [],
  ]);
  const canCreate = !structure && can(viewer, 'courses.create', {});
  const create = (
    <NewCourseDialog
      trigger={
        <Button>
          <PlusIcon /> New course
        </Button>
      }
    />
  );
  const query = Object.fromEntries(
    Object.entries({ q, term, department }).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  return (
    <>
      <PageHeader
        icon={<PageIcon name="courses" />}
        title="My courses"
        description={
          isAdmin
            ? structure
              ? 'Every class of the university. Open one to go inside.'
              : 'Every course of the workspace. Open one to add lessons and students.'
            : 'The courses you teach or take.'
        }
        actions={canCreate && create}
      >
        <FilterForm
          action="/courses"
          submitLabel="Search"
          search={{
            name: 'q',
            label: 'Search courses',
            placeholder: structure ? 'Course code or title' : 'Course title',
            defaultValue: q,
          }}
        >
          {terms && (
            <FilterChoice
              name="term"
              label="Term"
              all="All terms"
              options={terms.options.map((t) => ({ value: t.id, label: t.label }))}
              defaultValue={term}
            />
          )}
          {byDepartment && (
            <NativeSelect
              name="department"
              aria-label="Department"
              defaultValue={department ?? ''}
              className="max-w-60"
            >
              <NativeSelectOption value="">All departments</NativeSelectOption>
              {departments.map((d) => (
                <NativeSelectOption key={d.id} value={d.id}>
                  {d.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </FilterForm>
      </PageHeader>
      {rows.length === 0 ? (
        <EmptyState
          icon={<PageIcon name="courses" />}
          text={
            Object.keys(query).length > 0
              ? 'No course matches. Try another word from its title.'
              : canCreate
                ? 'No courses yet. Create one: it takes a name.'
                : 'Courses you join appear here.'
          }
        />
      ) : (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3 sm:gap-4">
            {rows.map((o) => (
              <li key={o.id}>
                <OfferingCard
                  offering={o}
                  structure={structure}
                  noTeacher={wordsFor(viewer.workspace?.kind ?? 'university').noTeacher}
                />
              </li>
            ))}
          </ul>
          <PageNav
            shown={rows.length}
            total={total}
            page={page}
            pageSize={pageSize}
            query={query}
            path="/courses"
            className="mt-5"
          />
        </>
      )}
    </>
  );
}
