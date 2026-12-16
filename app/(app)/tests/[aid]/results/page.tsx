import type { Metadata } from 'next';
import { TestResultsView } from '@/components/test-results';

export const metadata: Metadata = { title: 'Results' };

export default function TestResultsPage({ params, searchParams }: PageProps<'/tests/[aid]/results'>) {
  return <TestResultsView params={params} searchParams={searchParams} />;
}
