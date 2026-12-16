import type { Metadata } from 'next';
import { AssessmentBuilder } from '@/components/assessment-builder';

export const metadata: Metadata = { title: 'Assessment builder' };

export default function BuilderPage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/assessments/[aid]/edit'>) {
  return <AssessmentBuilder params={params} searchParams={searchParams} />;
}
