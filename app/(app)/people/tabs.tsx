import { TabNav } from '@/components/tab-nav';

// People's two parts (UX-10).
export const PeopleTabs = () => (
  <TabNav
    tabs={[
      { href: '/people', label: 'People' },
      { href: '/people/roles', label: 'Roles' },
    ]}
  />
);
