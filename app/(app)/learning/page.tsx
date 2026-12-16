import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { z } from 'zod';
import { CourseCover } from '@/components/course-cover';
import { EmptyState, PageNav } from '@/components/data-table';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Progress } from '@/components/ui/progress';
import { listMyLearning, type LearningRow } from '@/lib/data/learning';
import { formatPct } from '@/lib/format';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'My learning' };

const Search = z.object({ page: pageParam.catch(1) });

// M19 (WSP-11, J7): the courses a person takes, in every workspace. Progress is a record, so the page is live.
export default async function LearningPage({ searchParams }: PageProps<'/learning'>) {
  await connection();
  const { page } = Search.parse(await searchParams);
  const { rows, total } = await listMyLearning(page);
  return (
    <>
      <PageHeader
        icon={<PageIcon name="lessons" />}
        title="My learning"
        description="Every course you take, in every workspace. The one you worked on last comes first."
      />
      {rows.length === 0 ? (
        <EmptyState icon={<PageIcon name="lessons" />} text="Courses you join will appear here." />
      ) : (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3 sm:gap-4">
            {rows.map((row) => (
              <li key={row.id}>
                <Course row={row} />
              </li>
            ))}
          </ul>
          <PageNav
            shown={rows.length}
            total={total}
            page={page}
            pageSize={pageSize}
            query={{}}
            path="/learning"
            className="mt-5"
          />
        </>
      )}
    </>
  );
}

// A course of another workspace opens through the switch, as a page load (§7.2), so it is a plain link.
function Course({ row }: { row: LearningRow }) {
  const href = `/courses/${row.id}`;
  const props = {
    'aria-label': `${row.title}, ${row.workspace.name}`,
    className: 'surface-interactive flex h-full flex-col p-2',
  };
  const pct = row.published > 0 ? (100 * row.completed) / row.published : 0;
  const body = (
    <>
      <CourseCover code={row.code} coverKey={row.coverKey} className="h-32 rounded-md px-4 py-3.5">
        <span className="relative text-xl font-bold tracking-tight">{row.code}</span>
      </CourseCover>
      <span className="flex flex-1 flex-col gap-1.5 px-2 pt-3 pb-2">
        <span className="line-clamp-2 text-base leading-snug font-semibold tracking-tight">{row.title}</span>
        <span className="text-muted-foreground truncate text-sm">{row.workspace.name}</span>
        <span className="mt-auto grid gap-1.5 pt-2 text-xs">
          <span className="text-muted-foreground flex justify-between gap-2">
            {row.published > 0 ? `${row.completed} of ${row.published} lessons` : 'No lessons yet'}
            {row.published > 0 && <span className="text-foreground font-semibold">{formatPct(pct)}</span>}
          </span>
          <Progress value={pct} className="bg-muted h-1.5" aria-label="Lessons complete" />
        </span>
      </span>
    </>
  );
  return row.workspace.current ? (
    <Link href={href} {...props}>
      {body}
    </Link>
  ) : (
    <a href={`/switch?w=${row.workspace.slug}&next=${encodeURIComponent(href)}`} {...props}>
      {body}
    </a>
  );
}
