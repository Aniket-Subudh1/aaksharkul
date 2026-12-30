import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { EmptyState } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { SchoolArt } from '@/components/school-art';
import { listMySchools, type SchoolCard } from '@/lib/data/learning';

export const metadata: Metadata = { title: 'My learning' };

// M19 T7b (§7.5, J7, J12): the schools a person studies at, each opening at its own address through the hop, so they
// arrive signed in. Someone who only studies, at one school, goes straight there. Their courses are records: live.
export default async function LearningPage() {
  await connection();
  const { schools, onlyStudies } = await listMySchools();
  const [only] = schools;
  if (onlyStudies && only && schools.length === 1) redirect(only.href);
  return (
    <>
      <PageHeader
        icon={<PageIcon name="lessons" />}
        title={onlyStudies ? 'Choose your school' : 'My learning'}
        description="Each school opens at its own address; you stay signed in."
      />
      {schools.length === 0 ? (
        <EmptyState icon={<PageIcon name="lessons" />} text="The schools you study at will appear here." />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4.5">
          {schools.map((school) => (
            <li key={school.slug}>
              <School school={school} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const coursesLine = ({ courses, more }: SchoolCard) =>
  courses === null
    ? 'Your tests and results are there.'
    : courses.length === 0
      ? 'No courses yet.'
      : more > 0
        ? `${courses.join(', ')} and ${more} more`
        : courses.length === 1
          ? (courses[0] ?? '')
          : `${courses.slice(0, -1).join(', ')} and ${courses.at(-1)}`;

// Another address: a plain link, as entering one is a page load of its own.
function School({ school }: { school: SchoolCard }) {
  return (
    <a href={school.href} className="surface-interactive flex h-full flex-col p-2">
      <span className="bg-brand-soft relative block h-56 overflow-hidden rounded-[0.875rem]">
        <SchoolArt
          scene={school.kind}
          name={school.name}
          sizes="(min-width: 1024px) 40vw, 100vw"
          className="absolute top-1/2 left-1/2 w-[118%] -translate-x-1/2 -translate-y-[41%]"
        />
      </span>
      <span className="grid gap-2.5 px-3.5 pt-4 pb-3">
        <span className="flex items-baseline gap-2.5">
          <b className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight">{school.name}</b>
          <span className="text-muted-foreground truncate text-[0.8125rem]">{school.host}</span>
        </span>
        <span className="text-sm leading-relaxed">{coursesLine(school)}</span>
        <span className="bg-primary text-primary-foreground inline-flex h-10 items-center justify-self-start rounded-xl px-4.5 text-sm font-semibold">
          Open {school.name}
        </span>
      </span>
    </a>
  );
}
