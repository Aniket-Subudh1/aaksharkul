import { TabNav } from '@/components/tab-nav';

// The academic structure's parts (UX-10). Schools and terms belong to the whole university, so someone who looks after a
// part of it keeps the departments and programmes alone.
export const StructureTabs = ({ whole }: { whole: boolean }) => (
  <TabNav
    inCard
    tabs={[
      { href: '/structure', label: 'Departments' },
      { href: '/structure/programmes', label: 'Programmes' },
      ...(whole ? [{ href: '/structure/terms', label: 'Terms' }] : []),
    ]}
  />
);
