import Link from 'next/link';
import { Sparkline } from '@/components/charts';
import { WorkspaceTile } from '@/components/school-art';
import { Badge } from '@/components/ui/badge';
import type { WorkspaceRow } from '@/lib/data/platform';
import { formatDate } from '@/lib/format';

const count = new Intl.NumberFormat('en-IN');
const dayOf = (day: Date | null) => (day ? formatDate(day) : '');
export const KIND_NAME = { individual: 'Individual', institute: 'Institute', university: 'University' } as const;

// J8: workspaces as rows of their building, name, people and the last 12 weeks of learning; a row opens the workspace's
// window (`?workspace=`).
export function WorkspaceRows({
  rows,
  at,
  full = false,
  last,
}: {
  rows: WorkspaceRow[];
  at: (id: string) => string;
  full?: boolean;
  // M25: the list by the own-domain add-on ends in the day it was asked for, or the last paid day.
  last?: 'asked' | 'ending';
}) {
  const when = ({ addon, createdAt }: WorkspaceRow) =>
    last === 'asked' ? addon.askedAt : last === 'ending' ? addon.paidUntil : createdAt;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="text-muted-foreground text-[0.8125rem] [&>th]:border-b [&>th]:px-3 [&>th]:pb-2.5 [&>th]:text-left [&>th]:font-normal">
            <th scope="col">Name</th>
            {full && <th scope="col">Kind</th>}
            <th scope="col" className="text-right!">
              People
            </th>
            <th scope="col" className="pl-8!">
              Last 12 weeks
            </th>
            <th scope="col" className="text-right!">
              Learned today
            </th>
            <th scope="col">Status</th>
            {full && (
              <th scope="col">{last === 'asked' ? 'Asked on' : last === 'ending' ? 'Paid until' : 'Created'}</th>
            )}
          </tr>
        </thead>
        <tbody className="[&>tr:not(:last-child)>td]:border-b [&>tr>td]:px-3 [&>tr>td]:py-2.5">
          {rows.map((w) => (
            <tr key={w.id} className="hover:[&>td]:bg-muted/50">
              <td>
                <Link href={at(w.id)} scroll={false} className="group flex items-center gap-3.5">
                  <WorkspaceTile kind={w.kind} className="size-11 rounded-xl" />
                  <span className="grid gap-0.5 max-sm:[&>*]:max-w-44 max-sm:[&>*]:truncate">
                    <b className="text-[0.9375rem] font-semibold group-hover:underline">{w.name}</b>
                    <span className="text-muted-foreground text-xs">{full ? w.slug : KIND_NAME[w.kind]}</span>
                  </span>
                </Link>
              </td>
              {full && <td>{KIND_NAME[w.kind]}</td>}
              <td className="text-right font-semibold tabular-nums">{count.format(w.members)}</td>
              <td className="pl-8!">
                <Sparkline
                  values={w.trend}
                  tone={w.status === 'suspended' ? 'muted' : 'brand'}
                  label={`${w.name}: learning over the last 12 weeks`}
                  className="w-32"
                />
              </td>
              <td className="text-right tabular-nums">{count.format(w.learnersToday)}</td>
              <td>
                <Badge variant={w.status === 'suspended' ? 'danger' : 'success'}>
                  {w.status === 'suspended' ? 'Suspended' : 'Active'}
                </Badge>
              </td>
              {full && <td className="whitespace-nowrap">{dayOf(when(w))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
