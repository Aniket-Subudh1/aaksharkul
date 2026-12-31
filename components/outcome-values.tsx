import type { ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircleIcon, WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { DataTable } from '@/components/data-table';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/cn';
import { formatMarks } from '@/lib/format';

export type OutcomeRow = {
  code: string;
  name: string;
  // From 0 to 3: by the marks, by what students said in the survey, and both together. Null: nothing says.
  direct: number | null;
  indirect: number | null;
  overall: number | null;
};

// The code of an outcome, those of one programme alone in another colour.
export const OutcomeCode = ({ code }: { code: string }) => (
  <span
    className={cn(
      'grid h-7 min-w-12 shrink-0 place-items-center rounded-lg px-1.5 text-xs font-semibold tabular-nums',
      code.startsWith('PSO') ? 'bg-teal/10 text-teal' : 'bg-brand-soft text-brand-ink',
    )}
  >
    {code}
  </span>
);

// A level from 0 to 3 in its three steps, with a mark at the one to reach. The number stands beside it.
export const LevelBar = ({ value, target }: { value: number | null; target: number }) => (
  <span aria-hidden="true" className="relative block h-2 w-full min-w-24">
    <span className="bg-brand-soft absolute inset-0 overflow-hidden rounded-full">
      <span className="bg-brand block h-full rounded-full" style={{ width: `${((value ?? 0) / 3) * 100}%` }} />
    </span>
    {[1, 2].map((step) => (
      <span key={step} className="bg-card absolute inset-y-0 -ml-px w-0.5" style={{ left: `${(step / 3) * 100}%` }} />
    ))}
    <span
      className="bg-foreground absolute -inset-y-1 -ml-px w-0.5 rounded-full"
      style={{ left: `${(target / 3) * 100}%` }}
    />
  </span>
);

// What stands above the values: how many of all, side by side at every width.
export const ReachTiles = ({ tiles }: { tiles: { label: string; value: number; of: number; line: string }[] }) => (
  <dl className="grid grid-cols-3 gap-2 sm:gap-3">
    {tiles.map(({ label, value, of, line }) => (
      <div
        key={label}
        className="bg-muted/60 grid min-w-0 content-between gap-1 rounded-2xl px-3 py-2.5 sm:gap-1.5 sm:px-4 sm:py-3.5"
      >
        <dt className="eyebrow leading-snug">{label}</dt>
        <dd className="grid gap-1.5">
          <span className="text-muted-foreground text-sm whitespace-nowrap">
            <b className="text-foreground mr-0.5 text-lg leading-none font-semibold tracking-[-0.045em] tabular-nums sm:text-[1.625rem]">
              {of > 0 ? value : '—'}
            </b>{' '}
            {of > 0 && `of ${of}`}
          </span>
          <Progress
            value={of > 0 ? (100 * value) / of : 0}
            aria-hidden="true"
            className="bg-border h-1 max-sm:hidden"
          />
          <span className="text-muted-foreground truncate text-[0.8125rem] max-sm:hidden">{line}</span>
        </dd>
      </div>
    ))}
  </dl>
);

// What the bars above it say.
export const LevelNote = ({ target, children }: { target: number; children?: ReactNode }) => (
  <p className="text-muted-foreground text-xs leading-relaxed">
    From 0 to 3. The line across each bar is the level to reach, {formatMarks(target)}. {children}
  </p>
);

export function Reached({ value, target }: { value: number | null; target: number }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  const reached = value >= target;
  const Icon = reached ? CheckCircleIcon : WarningCircleIcon;
  return (
    <span
      className={cn(
        'flex items-center gap-1.5 text-[0.8125rem] font-medium whitespace-nowrap',
        reached ? 'text-success' : 'text-warning',
      )}
    >
      <Icon weight="fill" className="size-4 shrink-0" />
      {reached ? 'Reached' : 'Below'}
    </span>
  );
}

export const levelText = (value: number | null) =>
  value === null ? <span className="text-muted-foreground">—</span> : formatMarks(value);

// The head of a side panel: the level itself, whether it is enough, and its bar; `parts`: what it is made of.
export const LevelBox = ({
  value,
  target,
  parts,
}: {
  value: number | null;
  target: number;
  parts?: Pick<OutcomeRow, 'direct' | 'indirect'>;
}) => (
  <div className="bg-muted/60 grid gap-3 rounded-2xl p-4">
    <p className="flex items-baseline justify-between gap-3 text-sm">
      <span>
        <b className="text-[1.625rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">
          {value === null ? '—' : formatMarks(value)}
        </b>{' '}
        <span className="text-muted-foreground">of 3</span>
      </span>
      <Reached value={value} target={target} />
    </p>
    <LevelBar value={value} target={target} />
    {parts && (
      <p className="text-muted-foreground text-[0.8125rem]">
        {value === null ? (
          'No level yet: no published test asks the course outcomes behind it.'
        ) : parts.indirect === null ? (
          'Direct only: from the marks.'
        ) : (
          <>
            Direct {levelText(parts.direct)} · Indirect {levelText(parts.indirect)}
          </>
        )}
      </p>
    )}
  </div>
);

// How far each outcome is reached: what a class adds to its programme (its Outcomes tab), and a batch's (Reports).
// Without a survey there is one value, and it says so. `href` opens an outcome's own details, which have the direct and
// the indirect value where the screen is too narrow for them.
export function OutcomeValues({
  rows,
  target,
  directPct,
  current,
  href,
}: {
  rows: OutcomeRow[];
  target: number;
  directPct: number;
  current?: string;
  href: (code: string) => string;
}) {
  const surveyed = rows.some((row) => row.indirect !== null);
  const directOnly = (row: OutcomeRow) => surveyed && row.overall !== null && row.indirect === null;
  return (
    <>
      <DataTable
        bare
        cards
        current={current}
        columns={[
          {
            header: 'Outcome',
            className: 'max-sm:col-span-2',
            cell: (row: OutcomeRow) => (
              <Link
                href={href(row.code)}
                scroll={false}
                className="group flex min-w-0 items-center gap-3 outline-none pointer-coarse:-my-1.5 pointer-coarse:min-h-11"
              >
                <OutcomeCode code={row.code} />
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="text-sm leading-snug font-medium group-hover:underline group-focus-visible:underline">
                    {row.name}
                  </span>
                  {/* On a phone the bar and its number stand under the name. */}
                  <span className="flex items-center gap-3 text-[0.8125rem] leading-4 sm:hidden">
                    <LevelBar value={row.overall} target={target} />
                    <b className="min-w-7 text-right font-semibold tabular-nums">{levelText(row.overall)}</b>
                  </span>
                  {directOnly(row) && <span className="text-muted-foreground text-xs sm:hidden">Direct only</span>}
                </span>
              </Link>
            ),
          },
          {
            header: 'Level',
            className: 'w-1/4 max-sm:hidden',
            cell: (row) => <LevelBar value={row.overall} target={target} />,
          },
          ...(surveyed
            ? [
                {
                  header: 'Direct',
                  className: 'max-xl:hidden',
                  cell: (row: OutcomeRow) => <span className="tabular-nums">{levelText(row.direct)}</span>,
                },
                {
                  header: 'Indirect',
                  className: 'max-xl:hidden',
                  cell: (row: OutcomeRow) => <span className="tabular-nums">{levelText(row.indirect)}</span>,
                },
              ]
            : []),
          {
            header: surveyed ? 'Overall' : 'Direct only',
            className: 'max-sm:hidden',
            cell: (row) => (
              <span className="grid">
                <b className="text-sm font-semibold tabular-nums">{levelText(row.overall)}</b>
                {directOnly(row) && (
                  <span className="text-muted-foreground text-xs whitespace-nowrap">Direct only</span>
                )}
              </span>
            ),
          },
          {
            header: `Level ${formatMarks(target)}`,
            className: 'max-sm:hidden',
            cell: (row) => <Reached value={row.overall} target={target} />,
          },
        ]}
        rows={rows}
        rowKey={(row) => row.code}
        empty=""
      />
      <LevelNote target={target}>
        {surveyed
          ? `Overall is ${directPct} % direct, from the marks, and ${100 - directPct} % indirect, from what students said in the survey.`
          : 'Direct only: from the marks, as no survey counts yet.'}
      </LevelNote>
    </>
  );
}
