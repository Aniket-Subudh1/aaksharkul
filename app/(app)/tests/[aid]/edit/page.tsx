import type { Metadata } from 'next';
import { AssessmentBuilder } from '@/components/assessment-builder';

export const metadata: Metadata = { title: 'Test builder' };

export default function TestBuilderPage({ params, searchParams }: PageProps<'/tests/[aid]/edit'>) {
  return <AssessmentBuilder params={params} searchParams={searchParams} />;
}
