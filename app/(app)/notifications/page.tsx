import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';
import { z } from 'zod';
import { EmptyState, PageNav } from '@/components/data-table';
import { FilterForm } from '@/components/filter-form';
import { NOTICE, NotificationList } from '@/components/notification-list';
import { PageHeader } from '@/components/page-header';
import { PageIcon } from '@/components/page-icon';
import { Preload } from '@/components/preload';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { listMyNotifications } from '@/lib/data/notifications';
import { NOTIFICATION_KINDS } from '@/lib/models/notification';
import { page as pageParam, pageSize } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Notifications' };

const Search = z.object({
  q: z.string().trim().max(100).catch(''),
  kind: z.enum(NOTIFICATION_KINDS).optional().catch(undefined),
  page: pageParam.catch(1),
});

export default function NotificationsPage({ searchParams }: PageProps<'/notifications'>) {
  return (
    <Preload>
      <Notifications searchParams={searchParams} />
    </Preload>
  );
}

// The older ones: the newest are in the bell's panel, on every page.
async function Notifications({ searchParams }: { searchParams: PageProps<'/notifications'>['searchParams'] }) {
  'use cache: private';
  cacheLife('screen');
  const { q, kind, page } = Search.parse(await searchParams);
  const viewer = await requireViewer('member');
  const { rows, total } = await listMyNotifications(page, { q, kind });
  const kinds = NOTIFICATION_KINDS.filter((k) => k === kind || viewerHas(viewer, NOTICE[k].module)).sort((a, b) =>
    NOTICE[a].label.localeCompare(NOTICE[b].label),
  );
  return (
    <>
      <PageHeader
        icon={<PageIcon name="notifications" />}
        title="Notifications"
        description="The last 90 days. The newest are in the bell, on every page."
      />
      <div className="grid gap-4">
        <FilterForm
          action="/notifications"
          search={{ name: 'q', label: 'Search', placeholder: 'Search notifications', defaultValue: q }}
        >
          <NativeSelect key={kind} name="kind" aria-label="Kind" defaultValue={kind ?? ''}>
            <NativeSelectOption value="">All kinds</NativeSelectOption>
            {kinds.map((k) => (
              <NativeSelectOption key={k} value={k}>
                {NOTICE[k].label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterForm>
        {rows.length === 0 ? (
          <EmptyState
            icon={<PageIcon name="notifications" />}
            text={
              q || kind
                ? 'Nothing matches. Try another word, or all kinds.'
                : 'Nothing yet. Updates about your courses appear here.'
            }
          />
        ) : (
          <>
            <div className="surface overflow-hidden py-1">
              <NotificationList rows={rows} />
            </div>
            <PageNav
              shown={rows.length}
              total={total}
              page={page}
              pageSize={pageSize}
              query={{ q, kind: kind ?? '' }}
              path="/notifications"
            />
          </>
        )}
      </div>
    </>
  );
}
