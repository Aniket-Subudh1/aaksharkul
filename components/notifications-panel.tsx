'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChecksIcon, XIcon } from '@phosphor-icons/react';
import { markAllRead } from '@/app/(app)/notifications/actions';
import { ActionForm } from '@/components/action-form';
import { NotificationList } from '@/components/notification-list';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { NotificationRow } from '@/lib/data/notifications';

const STALE_MS = 60_000;

// The bell's panel: the newest notices, over whatever page is open. The shell stays while someone moves from page to
// page, so its list may be old: opening one read more than a minute ago shows it at once and reads it again.
export function NotificationsPanel({
  trigger,
  unread,
  rows,
}: {
  trigger: ReactNode;
  unread: number;
  rows: readonly NotificationRow[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const readAt = useRef(0);
  const titleId = useId();
  useEffect(() => {
    readAt.current = performance.now();
  }, [rows]);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && performance.now() - readAt.current > STALE_MS) router.refresh();
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        collisionPadding={12}
        aria-labelledby={titleId}
        className="flex max-h-(--radix-popover-content-available-height) w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl p-0"
      >
        <div className="flex min-h-14 items-center gap-2 py-2 pr-2.5 pl-4.5">
          <h2 id={titleId} className="flex-1 text-[1.0625rem] font-semibold">
            Notifications
          </h2>
          {unread > 0 && (
            <ActionForm
              action={markAllRead}
              submitLabel="Mark all as read"
              submitVariant="outline"
              submitSize="sm"
              submitIcon={<ChecksIcon />}
            />
          )}
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={() => setOpen(false)}>
            <XIcon />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-y">
          {rows.length > 0 ? (
            <NotificationList rows={rows} onOpen={() => setOpen(false)} />
          ) : (
            <p className="text-muted-foreground px-4.5 py-8 text-center text-sm">
              Nothing yet. Updates about your courses appear here.
            </p>
          )}
        </div>
        <Button asChild variant="ghost" className="m-1.5 h-10 rounded-xl pointer-coarse:h-11">
          <Link href="/notifications" onClick={() => setOpen(false)}>
            See all
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}
