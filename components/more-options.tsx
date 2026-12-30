import type { ReactNode } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react/ssr';

// What few people need in a modal (UX-05): one line until it is opened. A wrong value inside opens it (action-form.tsx).
export function MoreOptions({
  title = 'More options',
  note,
  open = false,
  children,
}: {
  title?: string;
  // What is in it, or what it is for.
  note: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className="group ring-border/80 rounded-xl ring-1 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2.5 text-sm font-medium">
        <CaretDownIcon className="size-4 shrink-0 transition-transform group-not-open:-rotate-90" />
        <span>{title}</span>
        {/* No width of its own: a long note takes two lines on a phone rather than widening the modal. */}
        <span className="text-muted-foreground line-clamp-2 w-0 flex-1 leading-snug font-normal">{note}</span>
      </summary>
      <div className="grid gap-5 border-t px-4 py-4">{children}</div>
    </details>
  );
}
