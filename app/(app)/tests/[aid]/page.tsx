import type { Metadata } from 'next';
import { AssessmentOverview } from '@/components/assessment-overview';

export const metadata: Metadata = { title: 'Test' };

export default function TestPage({ params }: PageProps<'/tests/[aid]'>) {
  return <AssessmentOverview params={params} />;
}
