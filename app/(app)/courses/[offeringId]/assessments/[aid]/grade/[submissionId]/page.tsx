import type { Metadata } from 'next';
import { GradingPage } from '@/components/grading-view';

export const metadata: Metadata = { title: 'Grade a hand-in' };

export default function GradePage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/assessments/[aid]/grade/[submissionId]'>) {
  return <GradingPage params={params} searchParams={searchParams} />;
}
