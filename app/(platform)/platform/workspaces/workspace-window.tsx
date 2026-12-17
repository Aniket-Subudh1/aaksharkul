'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ActionForm, nextOf } from '@/components/action-form';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import type { ActionResult } from '@/lib/errors';

// J8 (the look approved on 17 Dec 2026): a workspace in a window of its own (`?workspace=<id>`), its building on the left
// and its numbers on the right. Closing it goes back to the list as it was.
export function WorkspaceWindow({
  closeHref,
  aside,
  children,
}: {
  closeHref: string;
  aside: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Dialog open onOpenChange={(open) => !open && router.replace(closeHref, { scroll: false })}>
      <DialogContent
        aria-describedby={undefined}
        className="bg-card [&>[data-slot=dialog-close]]:bg-card flex h-[min(45rem,calc(100dvh-2rem))] gap-0 overflow-hidden rounded-[1.75rem] border-0 p-0 max-md:flex-col max-md:overflow-y-auto sm:max-w-[66rem] [&>[data-slot=dialog-close]]:top-4 [&>[data-slot=dialog-close]]:right-4 [&>[data-slot=dialog-close]]:z-10 [&>[data-slot=dialog-close]]:size-9 [&>[data-slot=dialog-close]]:rounded-full [&>[data-slot=dialog-close]]:border"
      >
        {aside}
        <div className="flex min-w-0 flex-1 flex-col gap-4 px-5 py-6 md:overflow-y-auto md:px-7">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

// No modal over a modal (UX-07): a change to the workspace opens in the same window, and goes back to it when done.
// Entering the workspace loads its home as a page of its own.
export function WindowForm({
  action,
  back,
  submitLabel,
  submitVariant,
  children,
}: {
  action: (input: FormData) => Promise<ActionResult<unknown>>;
  back: string;
  submitLabel: string;
  submitVariant?: 'default' | 'destructive';
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <div className="flex flex-1 flex-col [&_[data-slot=form-footer]]:mt-auto [&_[data-slot=form-footer]]:justify-end [&_[data-slot=form-footer]]:border-t [&_[data-slot=form-footer]]:pt-4 [&>form]:flex [&>form]:flex-1 [&>form]:flex-col">
      <ActionForm
        action={action}
        submitLabel={submitLabel}
        submitVariant={submitVariant}
        onSuccess={(data) => {
          const next = nextOf(data);
          if (next) window.location.assign(next);
          else router.replace(back, { scroll: false });
        }}
        secondary={
          <Button asChild variant="outline">
            <Link href={back} replace scroll={false}>
              Back
            </Link>
          </Button>
        }
      >
        {children}
      </ActionForm>
    </div>
  );
}
