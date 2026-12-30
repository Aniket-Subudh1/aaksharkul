'use client';

import { useRef, useState, type ReactNode } from 'react';
import { CircleNotchIcon } from '@phosphor-icons/react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

// Where the cursor goes when a window or a question closes, unless another window has just taken it: back to what had
// it, or, for a window its address opened, to a link on the page that opens it again (`link`: part of its href). Where
// neither is there any more, to the window or the panel this one stood on, else to the page's title.
export function returnFocus(from: Element | null, link?: string) {
  const now = document.activeElement;
  if (now instanceof HTMLElement && now !== document.body && now.isConnected) return;
  // What is on a page that Next keeps hidden is in the document too, and takes no room.
  const shown = (el: Element) => el.getClientRects().length > 0;
  const seen = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter(shown);
  const to =
    (from instanceof HTMLElement && from !== document.body && shown(from) ? from : null) ??
    (link ? seen(`a[href*="${link}"]`)[0] : null) ??
    seen('[data-slot=dialog-content], [data-slot=sheet-content]').at(-1) ??
    seen('h1')[0];
  if (to?.tagName === 'H1') to.tabIndex = -1;
  to?.focus({ preventScroll: true });
}

// `children` is the button that opens the dialog; confirming submits the form this component sits in.
// The dialog stays open until that form's action settles, so the confirm button cannot be pressed twice.
export function ConfirmSubmit({
  title,
  message,
  confirmLabel,
  variant = 'default',
  pending,
  ready,
  children,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  variant?: 'default' | 'destructive';
  pending: boolean;
  // Whether the form can be sent: a missing value is said beside its box instead of asking to confirm.
  ready: () => boolean;
  children: ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [wasPending, setWasPending] = useState(pending);
  if (pending !== wasPending) {
    setWasPending(pending);
    if (!pending) setOpen(false);
  }
  return (
    <>
      <span ref={anchor} hidden />
      <AlertDialog open={open} onOpenChange={(next) => !pending && (!next || ready()) && setOpen(next)}>
        <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
        <AlertDialogContent
          // The button that asked may have gone with its form ("Open 6 classes", once they are open).
          onCloseAutoFocus={(event) => {
            if (anchor.current) return;
            event.preventDefault();
            returnFocus(null);
          }}
          className="bg-card shadow-elevated ring-border rounded-lg border-0 ring-1"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button
              variant={variant}
              disabled={pending}
              aria-busy={pending}
              onClick={() => anchor.current?.closest('form')?.requestSubmit()}
            >
              {pending && <CircleNotchIcon className="animate-spin" />}
              {confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
