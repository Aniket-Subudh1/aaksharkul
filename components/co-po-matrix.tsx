import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { mappingCoverage, type OutcomeCoverage } from '@/lib/domain/catalog';
import type { OutcomeColumn } from '@/lib/domain/outcomes';
import { formatMarks } from '@/lib/format';

// M09 (mock-up A2): each outcome's attainment, worked out with the grid it is shown under: a row by the marks, one by the
// survey and one of both, the last of which is held against the target.
export type AttainmentRows = {
  rows: { label: string; values: Readonly<Record<string, number | null>> }[];
  target: number;
};

export const levelTone = (level: number | undefined) =>
  cn(
    'inline-grid size-7 place-items-center rounded-md text-xs font-semibold tabular-nums',
    level === 3 && 'bg-primary text-primary-foreground',
    level === 2 && 'bg-primary/25 text-primary',
    level === 1 && 'bg-primary/10 text-primary',
    !level && 'text-muted-foreground',
  );

// The grid's frame, shared with CoPoEditor (M03b): COs are rows, the POs and then the PSOs (in teal) are columns, an
// outcome's name shows on hover, and the last row is each column's average level over its links ("—" where no CO
// supports it). With `attainment` (M09) the rows under it give each outcome's values, in amber below the target.
export function MatrixFrame({
  outcomes,
  coverage,
  tools,
  attainment,
  children,
}: {
  outcomes: OutcomeColumn[];
  coverage: OutcomeCoverage[];
  // A header for a last column of row tools (the editor's "Same as CO1", "Clear row").
  tools?: string;
  attainment?: AttainmentRows;
  children: ReactNode;
}) {
  const none = (
    <span className="text-muted-foreground" aria-label="no link">
      —
    </span>
  );
  const head = 'text-muted-foreground h-9 px-1 text-center text-[0.8125rem] font-medium';
  // `relative` keeps the visually hidden column header inside the scrolling box; otherwise it is placed against the
  // page and widens it on a phone.
  return (
    <div className="ring-border/70 relative overflow-x-auto rounded-md ring-1">
      <table className="w-full border-collapse text-[0.8125rem]">
        <thead>
          <tr className="border-b">
            <th className={cn(head, 'bg-card sticky left-0 z-10 px-3 text-left')}>CO</th>
            {outcomes.map((o) => (
              <th key={o.code} className={cn(head, o.code.startsWith('PSO') && 'text-teal')}>
                <abbr title={o.name || o.code} className="no-underline">
                  {o.code}
                </abbr>
              </th>
            ))}
            {tools && (
              <th className={head}>
                <span className="sr-only">{tools}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="[&>tr]:border-border/70 [&>tr:not(:last-child)]:border-b">{children}</tbody>
        <tfoot>
          <tr className="bg-muted/50 border-t">
            <th scope="row" className="bg-muted sticky left-0 z-10 px-3 py-2 text-left text-xs font-semibold">
              Average
            </th>
            {coverage.map((o) => (
              <td key={o.code} className="px-1 py-2 text-center text-xs font-medium tabular-nums">
                {o.average ?? none}
              </td>
            ))}
            {tools && <td />}
          </tr>
          {attainment?.rows.map(({ label, values }, i, { length }) => {
            const last = i === length - 1;
            return (
              <tr key={label} className="border-t">
                <th
                  scope="row"
                  className={cn(
                    'sticky left-0 z-10 px-3 py-2 text-left text-xs font-semibold',
                    last ? 'bg-primary/10 text-primary' : 'bg-card',
                  )}
                >
                  {label}
                </th>
                {outcomes.map((o) => {
                  const value = values[o.code] ?? null;
                  return (
                    <td
                      key={o.code}
                      className={cn(
                        'px-1 py-2 text-center text-xs tabular-nums',
                        last && 'font-semibold',
                        last && value !== null && (value < attainment.target ? 'text-warning' : 'text-primary'),
                      )}
                    >
                      {value === null ? none : formatMarks(value)}
                    </td>
                  );
                })}
                {tools && <td />}
              </tr>
            );
          })}
        </tfoot>
      </table>
    </div>
  );
}

// Read only; CoPoEditor edits it. A cell key is `<coId>:<code>`; the level is 1–3, or "–" for no link.
export function CoPoMatrix({
  cos,
  outcomes,
  cells,
  attainment,
}: {
  cos: { id: string; code: string; statement: string }[];
  outcomes: OutcomeColumn[];
  cells: Record<string, number>;
  attainment?: AttainmentRows;
}) {
  const coverage = mappingCoverage(
    cos.map((co) => co.id),
    outcomes.map((o) => o.code),
    cells,
  );
  return (
    <MatrixFrame outcomes={outcomes} coverage={coverage.outcomes} attainment={attainment}>
      {cos.map((co) => (
        <tr key={co.id}>
          <th scope="row" className="bg-card sticky left-0 z-10 px-3 py-1.5 text-left font-semibold">
            <abbr title={co.statement} className="no-underline">
              {co.code}
            </abbr>
          </th>
          {outcomes.map((o) => {
            const level = cells[`${co.id}:${o.code}`];
            return (
              <td key={o.code} className="px-1 py-1.5 text-center">
                <span className={levelTone(level)} aria-label={`${co.code} to ${o.code}: ${level ?? 'no link'}`}>
                  {level ?? '–'}
                </span>
              </td>
            );
          })}
        </tr>
      ))}
    </MatrixFrame>
  );
}
