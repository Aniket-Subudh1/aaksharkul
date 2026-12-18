import type { ReactNode } from 'react';
import { formatDate } from '@/lib/format';

// A section's values as text: one line each, its name on the left.
export function Rows({ note, children }: { note?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3">
      <dl className="divide-border/70 grid divide-y border-y">{children}</dl>
      {note && <p className="text-muted-foreground text-[0.8125rem]">{note}</p>}
    </div>
  );
}

export function Row({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <dt className="text-muted-foreground w-full text-sm sm:w-1/3 sm:max-w-56">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 text-[0.9375rem] wrap-anywhere">
        {children}
      </dd>
      {action}
    </div>
  );
}

// Several values on one line; a line breaks between two of them, never inside one.
export const listed = (values: readonly string[]) => values.map((v) => v.replaceAll(' ', '\u00a0')).join(' · ');

export const lastChanged = (updated: { at: Date; by: string } | null) =>
  updated ? `Last changed by ${updated.by} on ${formatDate(updated.at)}.` : 'The recommended values apply.';
