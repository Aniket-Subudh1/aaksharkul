import type { Metadata } from 'next';
import { GradingPage } from '@/components/grading-view';

export const metadata: Metadata = { title: 'Grade a hand-in' };

export default function TestGradePage({ params, searchParams }: PageProps<'/tests/[aid]/grade/[submissionId]'>) {
  return <GradingPage params={params} searchParams={searchParams} />;
}
