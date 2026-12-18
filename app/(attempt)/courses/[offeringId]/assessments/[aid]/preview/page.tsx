import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AssessmentAttempt } from '@/components/assessment-attempt';

export const metadata: Metadata = { title: 'Seen as a student' };

export default function PreviewPage({ params }: PageProps<'/courses/[offeringId]/assessments/[aid]/preview'>) {
  return (
    <Suspense fallback={<p className="text-muted-foreground grid min-h-dvh place-items-center text-sm">Opening…</p>}>
      <AssessmentAttempt params={params} preview />
    </Suspense>
  );
}
