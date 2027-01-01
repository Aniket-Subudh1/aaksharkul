import type { ReactNode } from 'react';
import Link from 'next/link';
import { FilterForm } from '@/components/filter-form';
import { PageHeader } from '@/components/page-header';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { viewerHas } from '@/lib/auth/modules';
import type { Viewer } from '@/lib/auth/session';
import { settingsOn } from '@/lib/domain/modules';
import { SETTINGS } from '@/lib/schemas/settings';

type Item = {
  key: string;
  label: string;
  icon: PageIconName;
  // Whether this workspace has it, and this viewer may see it.
  on?: (viewer: Viewer) => boolean;
  // A section with a page of its own, which people without the other settings open too.
  href?: string;
};
const setting = (key: keyof typeof SETTINGS, icon: PageIconName): Item => ({
  key,
  label: SETTINGS[key].label,
  icon,
  on: (viewer) => settingsOn(key, viewer.workspace?.modules ?? []),
});

export const SECTIONS: readonly Item[] = [
  { key: 'workspace', label: 'Workspace', icon: 'settings' },
  { key: 'brand', label: 'Your brand', icon: 'globe' },
  { key: 'site', label: 'Own domain and site', icon: 'link', on: (viewer) => viewerHas(viewer, 'site') },
  setting('lessons', 'lessons'),
  setting('video', 'video'),
  setting('attendance', 'live'),
  {
    ...setting('attendanceRule', 'attendance'),
    // Attendance comes from live classes alone.
    on: (viewer) => viewerHas(viewer, 'structure') && viewerHas(viewer, 'live'),
  },
  setting('codeRunner', 'code'),
  setting('proctoring', 'proctoring'),
  {
    key: 'marking',
    label: 'Marking policies',
    icon: 'marks',
    on: (viewer) => viewer.permissions.has('evaluation.view') || viewer.permissions.has('evaluation.manage'),
    href: '/settings/marking-policy',
  },
  setting('ceTrend', 'chart'),
  setting('attainment', 'outcomes'),
  setting('projects', 'projects'),
  setting('engagement', 'engagement'),
  { key: 'github', label: 'GitHub', icon: 'github', on: (viewer) => viewerHas(viewer, 'projects') },
  { key: 'exams', label: 'Exam section', icon: 'exams', on: (viewer) => viewerHas(viewer, 'evaluation') },
  { key: 'jobs', label: 'Background work that failed', icon: 'integrations' },
  {
    key: 'activity',
    label: 'Activity log',
    icon: 'history',
    on: (viewer) => viewer.permissions.has('audit.view'),
  },
];

export const sectionsFor = (viewer: Viewer) => SECTIONS.filter((one) => one.on?.(viewer) ?? true);

// Everything about the workspace on one page (UX-11): the sections on the left, the chosen one on the right as text, each
// with its Edit.
export function SettingsFrame({ viewer, current, children }: { viewer: Viewer; current: string; children: ReactNode }) {
  const sections = sectionsFor(viewer);
  return (
    <>
      <PageHeader
        icon={<PageIcon name="settings" />}
        title="Settings"
        description="Everything about your workspace, in one place."
      />
      <div className="grid items-start gap-4 lg:grid-cols-[14.5rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="surface grid gap-0.5 p-2 max-lg:hidden">
          {sections.map(({ key, label, icon, href }) => (
            <Link
              key={key}
              href={href ?? `/settings?section=${key}`}
              scroll={false}
              aria-current={key === current ? 'page' : undefined}
              className="hover:bg-foreground/[0.04] aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-ink flex min-h-9 items-center gap-2.5 rounded-[0.625rem] px-2.5 py-1.5 text-[0.9375rem] leading-tight font-medium"
            >
              <PageIcon name={icon} className="size-5" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="lg:hidden sm:[&_form>div]:ml-0">
          <FilterForm action="/settings">
            <NativeSelect key={current} name="section" aria-label="Section" defaultValue={current}>
              {sections.map(({ key, label }) => (
                <NativeSelectOption key={key} value={key}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FilterForm>
        </div>
        <div className="grid min-w-0 gap-4">{children}</div>
      </div>
    </>
  );
}
