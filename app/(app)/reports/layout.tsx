import { connection } from 'next/server';
import { myReports } from './mine';
import { PageIcon } from '@/components/page-icon';
import { TabNav } from '@/components/tab-nav';

// M09: the reports as tabs under the one sidebar item, for whoever may open more than one.
export default function ReportsLayout({ children }: LayoutProps<'/reports'>) {
  return (
    <>
      <Tabs />
      {children}
    </>
  );
}

async function Tabs() {
  await connection();
  const reports = await myReports();
  if (reports.length < 2) return null;
  return (
    <TabNav
      tabs={reports.map(({ href, label, icon }) => ({
        href,
        label,
        icon: <PageIcon name={icon} className="size-4" />,
      }))}
    />
  );
}
