import type { ReactNode } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react/ssr';
import { cn } from '@/lib/cn';

// `fold`: on a phone the card starts closed, so that a long page still opens within two screens; its button waits
// inside. From 640 px it is always open (globals.css).
export function Section({
  icon,
  title,
  description,
  action,
  fold = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  fold?: boolean;
  children: ReactNode;
}) {
  const name = (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid size-8 shrink-0 place-items-center [&_img]:size-8 [&_svg]:size-5">{icon}</span>
      <div className="min-w-0">
        <h2 className="text-[0.9375rem] font-semibold tracking-tight">{title}</h2>
        {/* A closed card on a phone is its title only. */}
        <p className={cn('text-muted-foreground text-[0.8125rem]', fold && 'max-sm:[details:not([open])_&]:hidden')}>
          {description}
        </p>
      </div>
    </div>
  );
  if (fold) {
    return (
      <section className="surface relative p-4 sm:p-5">
        <details data-slot="fold" className="group/fold">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 sm:pointer-events-none sm:pr-40 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            {name}
            <CaretDownIcon
              aria-hidden="true"
              className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180 sm:hidden"
            />
          </summary>
          <div className="grid gap-4 pt-4 [&>*]:min-w-0">
            {action && <div className="flex flex-wrap gap-2 sm:absolute sm:top-5 sm:right-5">{action}</div>}
            {children}
          </div>
        </details>
      </section>
    );
  }
  return (
    // Children may shrink below their content, so a wide table scrolls inside the card, not the page (People, 390 px).
    <section className="surface grid gap-4 p-4 sm:p-5 [&>*]:min-w-0">
      {/* From 640 px the action keeps to the right and a long description wraps beside it. */}
      <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
        {name}
        {action && <div className="flex min-w-0 flex-wrap gap-2 sm:shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

// A part of a card that starts closed on a phone, and is open from 640 px on; `always`: it starts closed there too.
export function Fold({
  label,
  always = false,
  open,
  children,
}: {
  label: ReactNode;
  always?: boolean;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details data-slot={always ? undefined : 'fold'} open={open} className="group/fold">
      <summary
        className={cn(
          'flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden',
          !always && 'sm:hidden',
        )}
      >
        <span>{label}</span>
        <CaretDownIcon
          aria-hidden="true"
          className="text-muted-foreground size-4 shrink-0 transition-transform group-open/fold:rotate-180"
        />
      </summary>
      {children}
    </details>
  );
}

// One label/value line of a side panel's `<dl>`.
export function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b py-3 last:border-b-0">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="min-w-0 text-right font-medium tabular-nums">{children}</dd>
    </div>
  );
}

// One label/value pair in a `<dl className="surface grid …">` facts strip; a `wide` one has the line to itself.
export function Fact({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-1', wide && 'col-span-full')}>
      <dt className="eyebrow">{label}</dt>
      <dd className="min-w-0 font-medium break-words">{children}</dd>
    </div>
  );
}
