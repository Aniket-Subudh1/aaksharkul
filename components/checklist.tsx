import type { ReactNode } from 'react';
import Link from 'next/link';
import { CheckIcon } from '@phosphor-icons/react/ssr';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';

export type ChecklistStep = {
  title: string;
  // Shown when done ("3 sessions") or not ("Not written yet").
  detail: string;
  done: boolean;
  // Where the step is done; null when someone else does it (`waiting` then says who).
  href: string | null;
  action: string;
  // The link of a step that is done.
  again?: string;
  waiting?: string;
};

// A path through a setup, in order: what is done, and a link to where the next step is done. The
// highlighted step is the first unfinished one the viewer can do. Used by the course Overview and the catalogue
// course page. Its look is Abdulbasit Bankole's "Onboarding checklist for a fintech dashboard" (Dribbble), approved by
// Aniket on 18 Dec 2026: a done step struck through, the one to do now shaded with its button. `line` replaces the count
// where the page counts elsewhere.
export function Checklist({
  icon,
  title,
  readyTitle,
  steps,
  hint,
  line,
}: {
  icon?: ReactNode;
  title: string;
  readyTitle: string;
  steps: ChecklistStep[];
  hint?: string;
  line?: string;
}) {
  const done = steps.filter((step) => step.done).length;
  const next = steps.findIndex((step) => !step.done && step.href);
  return (
    <section className="surface grid gap-4 p-4 sm:gap-5 sm:p-6">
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
          return (
            <li
              key={step.title}
              className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2.5',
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
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span
                  className={cn('text-[0.9375rem] font-semibold', step.done && 'text-muted-foreground line-through')}
                >
                  {step.title}
                </span>
                <span className={cn('text-muted-foreground text-sm', !current && 'max-sm:hidden')}>{step.detail}</span>
              </span>
              {step.href ? (
                <Button asChild size="sm" variant={current ? 'default' : step.again ? 'link' : 'outline'}>
                  <Link href={step.href} scroll={false}>
                    {step.done ? (step.again ?? 'Open') : step.action}
                  </Link>
                </Button>
              ) : (
                !step.done && step.waiting && <span className="text-muted-foreground text-xs">{step.waiting}</span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
