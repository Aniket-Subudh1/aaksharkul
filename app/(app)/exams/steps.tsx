import type { ReactNode } from 'react';
import Link from 'next/link';
import { CheckIcon } from '@phosphor-icons/react/ssr';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';

export type ExamStep = {
  key: string;
  label: string;
  value: number;
  of: number;
  // What it counts.
  unit: 'classes' | 'batches' | 'published';
  line: string;
  done: boolean;
  href?: string;
};

const n = (count: number) => count.toLocaleString('en-IN');
const ONE = { classes: 'class', batches: 'batch', published: 'published' } as const;

// The way from the marks teachers gave to grade sheets, in its four steps and how far each is: of the whole term on Exams,
// and on a batch's page as what opens each of them. The look is that of a term's classes (M24, part 1); a step that is
// done wears the checklist's tick. On a phone each is one line.
export function ExamSteps({ steps, current }: { steps: readonly ExamStep[]; current?: string }) {
  return (
    <ol className="grid gap-1.5 md:grid-cols-2 md:gap-3 xl:grid-cols-4">
      {steps.map((step, i) => (
        <li key={step.key} className="min-w-0">
          <Tile step={step} current={step.key === current}>
            <span
              className={cn(
                'grid size-6.5 shrink-0 place-items-center rounded-full text-xs font-bold',
                step.done
                  ? 'bg-brand text-foreground'
                  : step.key === current
                    ? 'bg-foreground text-background'
                    : 'ring-border bg-card text-muted-foreground ring-1',
              )}
            >
              {step.done ? <CheckIcon weight="bold" className="size-3.5" /> : i + 1}
              <span className="sr-only">{step.done ? ' (done)' : ''}</span>
            </span>
            <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3 md:grid md:content-start md:justify-stretch md:gap-1.5">
              <span className="eyebrow truncate">{step.label}</span>
              <span className="flex flex-wrap items-baseline gap-y-1.5">
                <span className="text-muted-foreground text-[0.8125rem] whitespace-nowrap md:text-sm">
                  <b className="text-foreground text-[0.9375rem] font-semibold md:mr-0.5 md:text-[1.625rem] md:leading-none md:tracking-[-0.045em]">
                    {n(step.value)}
                  </b>{' '}
                  of {n(step.of)} {step.of === 1 ? ONE[step.unit] : step.unit}
                </span>
                <Progress
                  value={step.of > 0 ? (100 * step.value) / step.of : 0}
                  aria-hidden="true"
                  className="bg-border h-1 basis-full max-md:hidden"
                />
                <span className="text-muted-foreground basis-full text-[0.8125rem] max-md:hidden">{step.line}</span>
              </span>
            </span>
          </Tile>
        </li>
      ))}
    </ol>
  );
}

function Tile({ step, current, children }: { step: ExamStep; current: boolean; children: ReactNode }) {
  const look = 'flex h-full min-h-11 min-w-0 gap-3 rounded-2xl px-4 py-1.5 max-md:items-center md:py-3.5';
  if (!step.href) return <div className={cn(look, 'bg-muted/60')}>{children}</div>;
  return (
    <Link
      href={step.href}
      scroll={false}
      aria-current={current ? 'step' : undefined}
      className={cn(
        look,
        'focus-visible:ring-ring/50 outline-none focus-visible:ring-[3px]',
        current ? 'bg-brand-soft ring-brand/40 ring-1' : 'bg-muted/60 hover:bg-muted',
      )}
    >
      {children}
    </Link>
  );
}
