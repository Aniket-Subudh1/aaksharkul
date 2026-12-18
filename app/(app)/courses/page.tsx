import { cacheLife } from 'next/cache';
import { Preload } from '@/components/preload';
import type { Metadata } from 'next';
import { z } from 'zod';
import { EmptyState, PageNav } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { OfferingCard } from '@/components/offering-card';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { can } from '@/lib/auth/access';
import { requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listTermsForSelect } from '@/lib/data/offerings';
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
  return (
    <Preload>
      <Courses searchParams={searchParams} />
    </Preload>
  );
}

async function Courses({ searchParams }: { searchParams: PageProps<'/courses'>['searchParams'] }) {
  'use cache: private';
  await requireModule('courses');
  cacheLife('screen');
  const viewer = await requireViewer('member');
  const { page, q, term, department } = Search.parse(await searchParams);
  // Whoever oversees or runs every course sees every offering, with the term and department to narrow it.
  const isAdmin = can(viewer, 'courses.manage', {}) || can(viewer, 'courses.view', {});
  const structure = viewerHas(viewer, 'structure');
  const [{ rows, total }, terms, departments] = await Promise.all([
    listMyOfferings(page, { q, termId: term, departmentId: department }),
    isAdmin && structure ? listTermsForSelect() : [],
    isAdmin && structure ? listDepartmentsForSelect() : [],
  ]);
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
            ? 'Every course offering. Open one to go inside.'
            : 'The course offerings you teach or are enrolled in.'
        }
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
          {isAdmin && structure && (
            <>
              <NativeSelect name="term" aria-label="Term" defaultValue={term ?? ''}>
                <NativeSelectOption value="">All terms</NativeSelectOption>
                {terms.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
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
            </>
          )}
        </FilterForm>
      </PageHeader>
      {rows.length === 0 ? (
        <EmptyState
          icon={<PageIcon name="courses" />}
          text={
            Object.keys(query).length > 0
              ? 'No course matches this search. Try a course code or another word from its title.'
              : 'You have no courses yet. They appear here once an administrator enrols you or assigns you to one.'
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
