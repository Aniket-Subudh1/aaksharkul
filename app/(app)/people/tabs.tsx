import { TabNav } from '@/components/tab-nav';
import { can } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';

// People's parts (UX-10). A group holds people of the whole workspace, so someone who looks after a part of it has none.
export const PeopleTabs = ({ viewer }: { viewer: Viewer }) => (
  <TabNav
    tabs={[
      { href: '/people', label: 'People' },
      ...(can(viewer, 'members.view', {}) ? [{ href: '/people/groups', label: 'Groups' }] : []),
      { href: '/people/roles', label: 'Roles' },
    ]}
  />
);
