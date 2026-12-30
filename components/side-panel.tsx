'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFocusBack } from '@/components/form-dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';

// UX-12, UX-14: a row's details in a panel from the right, with an address of its own (`?member=…`). The page renders it
// while that parameter is there; closing it goes back to the list as it was.
export function SidePanel({
  title,
  description,
  closeHref,
  children,
}: {
  title: string;
  description?: string;
  closeHref: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const focusBack = useFocusBack(closeHref);
  // Closed at once, so it stops holding the cursor while the list loads (the bell's panel may be opening); and only as
  // the page sent it: the row pressed before the list is here brings a page of its own, whose panel is open.
  const [closed, setClosed] = useState<ReactNode>(null);
  return (
    <Sheet
      open={closed !== children}
      onOpenChange={(next) => {
        if (next) return;
        setClosed(children);
        router.replace(closeHref, { scroll: false });
      }}
    >
      <SheetContent side="right" {...focusBack} className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="font-display text-xl">{title}</SheetTitle>
          {description && <SheetDescription>{description}</SheetDescription>}
        </SheetHeader>
        <div className="grid gap-5 px-5 py-5">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
