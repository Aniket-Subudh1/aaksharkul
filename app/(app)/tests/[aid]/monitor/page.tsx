import type { Metadata } from 'next';
import { LiveMonitor } from '@/components/live-monitor';

export const metadata: Metadata = { title: 'Live monitor' };

export default function TestMonitorPage({ params, searchParams }: PageProps<'/tests/[aid]/monitor'>) {
  return <LiveMonitor params={params} searchParams={searchParams} />;
}
