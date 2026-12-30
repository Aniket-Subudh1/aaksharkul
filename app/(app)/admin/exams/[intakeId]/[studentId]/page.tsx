import { Suspense } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { PageSkeleton } from '@/components/page-skeleton';
import { GradeSheetCard } from '@/components/grade-sheet';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { requireModule } from '@/lib/auth/modules';
import { getIntakeSheet } from '@/lib/data/exams';
import { objectId } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Grade sheet' };

const Search = z.object({ term: objectId.optional().catch(undefined) });

export default function IntakeSheetPage({ params, searchParams }: PageProps<'/admin/exams/[intakeId]/[studentId]'>) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <IntakeSheet params={params} searchParams={searchParams} />
    </Suspense>
  );
}

// M08 (mock-up E4 → E5 B): one student's sheet, laid out as they will see it once published.
async function IntakeSheet({
  params,
  searchParams,
}: {
  params: PageProps<'/admin/exams/[intakeId]/[studentId]'>['params'];
  searchParams: PageProps<'/admin/exams/[intakeId]/[studentId]'>['searchParams'];
}) {
  await connection();
  await requireModule('evaluation');
  const { intakeId, studentId } = await params;
  const { term } = Search.parse(await searchParams);
  const sheet = await getIntakeSheet(intakeId, studentId, term);
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          icon={<PageIcon name="results" />}
          title={sheet.student.name}
          description={`${sheet.student.rollNo} · ${sheet.student.batch} · as the student sees it once published`}
          actions={
            <Button variant="outline" asChild className="print:hidden">
              <Link href={`/admin/exams/${intakeId}?term=${term ?? ''}&sheets=${sheet.status}`}>
                <ArrowLeftIcon />
                The batch
              </Link>
            </Button>
          }
        />
      </div>
      <GradeSheetCard sheet={sheet} />
    </>
  );
}
