import type { Metadata } from 'next';
import { LiveMonitor } from '@/components/live-monitor';

export const metadata: Metadata = { title: 'Live monitor' };

export default function MonitorPage({
  params,
  searchParams,
}: PageProps<'/courses/[offeringId]/assessments/[aid]/monitor'>) {
  return <LiveMonitor params={params} searchParams={searchParams} />;
}
