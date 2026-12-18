import { TabNav } from '@/components/tab-nav';

// People's parts (UX-10).
export const PeopleTabs = () => (
  <TabNav
    tabs={[
      { href: '/people', label: 'People' },
      { href: '/people/groups', label: 'Groups' },
      { href: '/people/roles', label: 'Roles' },
    ]}
  />
);
