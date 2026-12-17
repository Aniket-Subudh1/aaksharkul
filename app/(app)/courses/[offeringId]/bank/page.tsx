import { connection } from 'next/server';
import type { Metadata } from 'next';
import { QuestionBank } from '@/components/question-bank';
import { requireModule } from '@/lib/auth/modules';

export const metadata: Metadata = { title: 'Question bank' };

export default function CourseBankPage({ params, searchParams }: PageProps<'/courses/[offeringId]/bank'>) {
  return <CourseBank params={params} searchParams={searchParams} />;
}

async function CourseBank({
  params,
  searchParams,
}: {
  params: PageProps<'/courses/[offeringId]/bank'>['params'];
  searchParams: PageProps<'/courses/[offeringId]/bank'>['searchParams'];
}) {
  await connection();
  await requireModule('assessments');
  const { offeringId } = await params;
  return <QuestionBank offeringId={offeringId} base={`/courses/${offeringId}/bank`} searchParams={searchParams} />;
}
