import type { Metadata } from 'next';
import { TestResultsView } from '@/components/test-results';

export const metadata: Metadata = { title: 'Results' };

export default function ResultsPage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/assessments/[aid]/results'>) {
  return <TestResultsView params={params} searchParams={searchParams} />;
}
