import type { ReactNode } from 'react';
import { CheckCircleIcon, CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { AutoRefresh } from '@/components/auto-refresh';
import { Progress } from '@/components/ui/progress';
import type { InviteProgress } from '@/lib/data/run-invites';

const n = (count: number) => count.toLocaleString('en-IN');

// How the last list of students added to a run stands (M23 J3): in one line with a bar while the worker adds them, then
// what came of it. `children` is the way to the rows that could not be added.
export function LatestInvite({ invite, children }: { invite: InviteProgress; children?: ReactNode }) {
  const { state, rows, handled, added, already, failed } = invite;
  if (state === 'running') {
    return (
      <div role="status" className="bg-brand-soft/70 grid gap-2.5 rounded-2xl px-4 py-3.5">
        <AutoRefresh seconds={5} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
          <p className="flex items-center gap-2.5 font-semibold">
            <CircleNotchIcon className="text-brand-ink size-4.5 shrink-0 animate-spin" />
            Adding {n(rows)} students
          </p>
          <p className="text-muted-foreground tabular-nums">{n(handled)} done. You can leave this page.</p>
        </div>
        <Progress value={(100 * handled) / rows} aria-label={`${n(handled)} of ${n(rows)}`} className="bg-card h-1.5" />
      </div>
    );
  }
  const stopped = state === 'stopped';
  const parts = [
    `${n(added)} added`,
    ...(already > 0 ? [`${n(already)} ${already === 1 ? 'was' : 'were'} already here`] : []),
    ...(failed > 0 ? [`${n(failed)} not added`] : []),
    ...(stopped ? [`${n(rows - handled)} not reached`] : []),
  ];
  return (
    <div
      role="status"
      className="bg-muted/60 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl px-4 py-2.5 text-sm"
    >
      {failed > 0 || stopped ? (
        <WarningCircleIcon weight="fill" className="text-warning size-4.5 shrink-0" />
      ) : (
        <CheckCircleIcon weight="fill" className="text-success size-4.5 shrink-0" />
      )}
      <p className="min-w-0 flex-1 basis-48">
        <b className="font-semibold">Your list of {n(rows)}:</b> {parts.join(' · ')}
        {stopped && '. It stopped part-way. Add the same list again: whoever is here already is left as they are.'}
      </p>
      {failed > 0 && children}
    </div>
  );
}

// The rows of it that could not be added, the first of them when they are many.
export function InviteRows({ invite: { failures, failed } }: { invite: InviteProgress }) {
  return (
    <>
      <p className="text-muted-foreground text-sm">
        Everyone else in the list was added. Put these right in your file, then add only these rows again.
      </p>
      <ul className="border-t">
        {failures.map(({ row, person, reason }) => (
          <li key={row} className="flex gap-4 border-b py-3 text-sm">
            <span className="text-muted-foreground w-20 shrink-0 whitespace-nowrap tabular-nums">Row {n(row)}</span>
            <span className="grid min-w-0 gap-0.5">
              <span className="font-medium break-all">{person}</span>
              <span className="text-muted-foreground">{reason}</span>
            </span>
          </li>
        ))}
      </ul>
      {failed > failures.length && (
        <p className="text-muted-foreground text-sm">and {n(failed - failures.length)} more</p>
      )}
    </>
  );
}
