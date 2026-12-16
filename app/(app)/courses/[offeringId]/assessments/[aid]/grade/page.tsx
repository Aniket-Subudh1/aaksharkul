import type { Metadata } from 'next';
import { HandInsView } from '@/components/hand-ins';

export const metadata: Metadata = { title: 'Hand-ins' };

export default function HandInsPage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/assessments/[aid]/grade'>) {
  return <HandInsView params={params} searchParams={searchParams} />;
}
