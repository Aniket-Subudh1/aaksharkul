import type { ReactNode } from 'react';
import Link from 'next/link';
import { CheckIcon } from '@phosphor-icons/react/ssr';
import { NewLink } from '@/components/new-link';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';

export type ChecklistStep = {
  title: string;
  // Shown when done ("3 sessions") or not ("Not written yet").
  detail: string;
  done: boolean;
  // Where the step is done; null when someone else does it, or when another comes first (`waiting` then says which).
  href: string | null;
  // `href` opens a window this page holds already (M18b).
  here?: boolean;
  action: string;
  // The link of a step that is done.
  again?: string;
  // What may come before it, for whoever needs it: another window of this page.
  also?: { label: string; href: string };
  waiting?: string;
};

// A path through a setup, in order: what is done, and a link to where the next step is done. The
// highlighted step is the first unfinished one the viewer can do. Used by the course Overview, the catalogue
// course page and a university's set-up. Its look is Abdulbasit Bankole's "Onboarding checklist for a fintech
// dashboard" (Dribbble), approved by Aniket on 18 Dec 2026: a done step struck through, the one to do now shaded with
// its button. `line` replaces the count where the page counts elsewhere. `bare`: inside a card that is there already,
// whose steps say what they brought (M24).
export function Checklist({
  icon,
  title,
  readyTitle,
  steps,
  hint,
  line,
  bare = false,
}: {
  icon?: ReactNode;
  title: string;
  readyTitle: string;
  steps: ChecklistStep[];
  hint?: string;
  line?: string;
  bare?: boolean;
}) {
  const done = steps.filter((step) => step.done).length;
  const next = steps.findIndex((step) => !step.done && step.href);
  return (
    <section className={cn('grid min-w-0 gap-4', bare ? 'content-start' : 'surface p-4 sm:gap-5 sm:p-6')}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          {icon && (
            <span className="grid size-8 shrink-0 place-items-center [&_img]:size-8 [&_svg]:size-5">{icon}</span>
          )}
          <div className="min-w-0">
            <h2 className="text-[0.9375rem] font-semibold tracking-tight">
              {done === steps.length ? readyTitle : title}
            </h2>
            <p className="text-muted-foreground text-[0.8125rem]">
              {line ?? `${done} of ${steps.length} steps done.${done < steps.length && hint ? ` ${hint}` : ''}`}
            </p>
          </div>
        </div>
        {!line && (
          <Progress value={(100 * done) / steps.length} className="bg-muted h-1 w-full sm:w-40" aria-label="Progress" />
        )}
      </div>
      <ol className="grid gap-0.5">
        {steps.map((step, index) => {
          const current = index === next;
          const also = step.done ? undefined : step.also;
          const waiting = step.done || step.href ? undefined : step.waiting;
          return (
            <li
              key={step.title}
              className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3',
                bare ? 'py-2' : 'py-2.5',
                current && 'bg-muted py-3.5',
              )}
            >
              <span
                className={cn(
                  'grid size-6.5 shrink-0 place-items-center rounded-full text-xs font-bold',
                  step.done
                    ? 'bg-brand text-foreground'
                    : current
                      ? 'bg-foreground text-background'
                      : 'ring-border text-muted-foreground ring-1',
                )}
              >
                {step.done ? <CheckIcon weight="bold" className="size-3.5" /> : index + 1}
                <span className="sr-only">{step.done ? ' (done)' : ''}</span>
              </span>
              {/* On a phone two buttons go below the words, and so does what a step waits for where both do not fit. */}
              <span
                className={cn(
                  'grid min-w-0 flex-1 gap-0.5',
                  also && 'max-sm:basis-[calc(100%-3rem)]',
                  waiting && 'max-sm:basis-auto',
                )}
              >
                <span
                  className={cn(
                    'text-[0.9375rem] font-semibold',
                    step.done && !bare && 'text-muted-foreground line-through',
                  )}
                >
                  {step.title}
                </span>
                <span
                  className={cn('text-muted-foreground text-sm', !current && !(bare && step.done) && 'max-sm:hidden')}
                >
                  {step.detail}
                </span>
              </span>
              {also && (
                <Button asChild size="sm" variant="link" className="max-sm:ml-6.5">
                  <NewLink href={also.href}>{also.label}</NewLink>
                </Button>
              )}
              {step.href ? (
                <Button asChild size="sm" variant={current ? 'default' : step.again ? 'link' : 'outline'}>
                  {step.here ? (
                    <NewLink href={step.href}>{step.done ? (step.again ?? 'Open') : step.action}</NewLink>
                  ) : (
                    <Link href={step.href} scroll={false}>
                      {step.done ? (step.again ?? 'Open') : step.action}
                    </Link>
                  )}
                </Button>
              ) : (
                waiting && <span className="text-muted-foreground text-xs max-sm:ml-auto">{waiting}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
