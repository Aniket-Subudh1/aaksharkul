import 'server-only';
import type { PageIconName } from '@/components/page-icon';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';

type Report = { href: string; label: string; icon: PageIconName };

// The reports the viewer may open, in the order of their tabs. Each page checks again.
export async function myReports(): Promise<Report[]> {
  const viewer = await requireViewer('member');
  const reads = viewer.permissions.has('reports.view');
  const reports: [Report, boolean][] = [
    [{ href: '/reports/ce', label: 'Continuous evaluation', icon: 'marks' }, reads && viewerHas(viewer, 'evaluation')],
    [
      { href: '/reports/attainment', label: 'Attainment', icon: 'attainment' },
      (reads || viewer.permissions.has('outcomes.manage')) && viewerHas(viewer, 'outcomes'),
    ],
    [
      { href: '/reports/engagement', label: 'Engagement', icon: 'engagement' },
      reads && viewerHas(viewer, 'engagement'),
    ],
  ];
  return reports.flatMap(([report, shown]) => (shown ? [report] : []));
}
