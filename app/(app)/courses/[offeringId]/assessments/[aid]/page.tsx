import type { Metadata } from 'next';
import { AssessmentOverview } from '@/components/assessment-overview';

export const metadata: Metadata = { title: 'Assessment' };

export default function AssessmentPage({ params }: PageProps<'/courses/[offeringId]/assessments/[aid]'>) {
  return <AssessmentOverview params={params} />;
}
