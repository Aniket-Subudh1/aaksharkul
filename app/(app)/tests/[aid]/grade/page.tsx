import type { Metadata } from 'next';
import { HandInsView } from '@/components/hand-ins';

export const metadata: Metadata = { title: 'Hand-ins' };

export default function TestHandInsPage({ params, searchParams }: PageProps<'/tests/[aid]/grade'>) {
  return <HandInsView params={params} searchParams={searchParams} />;
}
