import { TabNav } from '@/components/tab-nav';

// M20b (TST-07, J6): tests, and test series, under the one menu item.
export const TestsTabs = () => (
  <TabNav
    tabs={[
      { href: '/tests', label: 'Tests' },
      { href: '/tests/series', label: 'Series' },
    ]}
  />
);
