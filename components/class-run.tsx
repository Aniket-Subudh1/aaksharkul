import type { ReactNode } from 'react';
import { CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { AutoRefresh } from '@/components/auto-refresh';
import { Progress } from '@/components/ui/progress';
import type { ClassRun } from '@/lib/data/offerings';

const n = (count: number) => count.toLocaleString('en-IN');
const classes = (count: number) => `${n(count)} ${count === 1 ? 'class' : 'classes'}`;

// What a run does to the classes, what it has done to them, and what the others are.
function words(kind: ClassRun['kind']) {
  if (kind === 'classes_make') return { doing: 'Making', done: 'made', not: 'not' };
  if (kind === 'policy_give') {
    return { doing: 'Giving the policy to', done: 'marked by it now', not: 'kept their own' };
  }
  return { doing: 'Taking away', done: 'taken away', not: 'kept' };
}

const underWay = ({ kind, rows }: ClassRun) => `${words(kind).doing} ${rows === null ? 'the classes' : classes(rows)}`;

function outcome({ kind, applied, failed }: ClassRun): string {
  const { done, not } = words(kind);
  return `${classes(applied)} ${done}${failed > 0 ? `, ${n(failed)} ${not}` : ''}.`;
}

// The run in a few words, for whoever hears the page: that it is on, and what it came to.
export const runSays = (run: ClassRun) => (run.status === 'running' ? `${underWay(run)}.` : outcome(run));

// How the run that makes a term's classes, takes them away or gives them a marking policy stands (M24): in one line with a
// bar while the worker is at it, then what it could not do. `children` is the way to that.
export function RunLine({ run, children }: { run: ClassRun; children?: ReactNode }) {
  const done = run.applied + run.failed;
  if (run.status === 'running') {
    return (
      <div className="bg-brand-soft/70 grid gap-2.5 rounded-2xl px-4 py-3.5">
        <AutoRefresh seconds={5} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
          <p className="flex items-center gap-2.5 font-semibold">
            <CircleNotchIcon className="text-brand-ink size-4.5 shrink-0 animate-spin" />
            {underWay(run)}
          </p>
          <p className="text-muted-foreground tabular-nums">{n(done)} done. You can leave this page.</p>
        </div>
        <Progress
          value={run.rows ? (100 * done) / run.rows : 0}
          aria-label={run.rows === null ? 'Starting' : `${n(done)} of ${n(run.rows)}`}
          className="bg-card h-1.5"
        />
      </div>
    );
  }
  return (
    <div className="bg-muted/60 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl px-4 py-2.5 text-sm">
      <WarningCircleIcon weight="fill" className="text-warning size-4.5 shrink-0" />
      <p className="min-w-0 flex-1 basis-48">
        <b className="font-semibold">{outcome(run)}</b>
        {(run.rows === null || done < run.rows) &&
          ' It stopped part-way. Do it again: what is done already stays as it is.'}
      </p>
      {run.failed > 0 && children}
    </div>
  );
}

// What it could not do and why, the first of them when they are many.
export function RunRows({ run: { failures, failed } }: { run: ClassRun }) {
  return (
    <>
      <ul>
        {failures.map(({ what, why }, i) => (
          <li key={i} className="grid gap-0.5 border-b py-3 text-sm first:pt-0 last:border-b-0">
            {what && <span className="font-medium">{what}</span>}
            <span className="text-muted-foreground">{why}</span>
          </li>
        ))}
      </ul>
      {failed > failures.length && (
        <p className="text-muted-foreground text-sm">and {n(failed - failures.length)} more</p>
      )}
    </>
  );
}
