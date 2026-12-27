import type { Metadata } from 'next';
import { Selling } from '@/components/selling';

export const metadata: Metadata = { title: 'Selling' };

export default async function SellingPage({ params, searchParams }: PageProps<'/courses/[offeringId]/selling'>) {
  const [{ offeringId }, { reviews }] = await Promise.all([params, searchParams]);
  return <Selling item="course" id={offeringId} base={`/courses/${offeringId}/selling`} asked={reviews} />;
}
