'use client';

import { useRef, useState, useTransition, type KeyboardEvent } from 'react';
import { ArrowCounterClockwiseIcon, CircleNotchIcon, CopyIcon, EraserIcon, SparkleIcon } from '@phosphor-icons/react';
import { suggestCoMap } from '@/app/(app)/catalog/actions';
import { MatrixFrame } from '@/components/co-po-matrix';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/cn';
import { mappingCoverage } from '@/lib/domain/catalog';
import type { OutcomeColumn } from '@/lib/domain/outcomes';

type Suggestion = {
  cells: { coId: string; outcome: string; level: number; rationale: string }[];
  unsaid: string[];
};

const list = new Intl.ListFormat('en-IN', { type: 'conjunction' });

// The CO–PO grid edited in its window and saved together: a box for each course outcome and programme outcome that takes
// 1, 2 or 3 and is empty for no link; the arrow keys go from box to box, and the outcome the cursor is on is named in full
// under the grid. "Same as CO1" copies the first row, "Clear row" empties one. On a phone one course outcome at a time, its
// boxes in a list. Every link is sent as a hidden `cell[]` = `<coId>:<code>:<level>` for saveCoMap.
// M09 (CPP-07): with `suggest`, "Suggest levels (AI)" puts the AI's levels into the boxes, each marked until it is changed,
// with the reasons below; nothing is stored until Save map.
export function CoPoEditor({
  cos,
  outcomes,
  cells,
  suggest,
}: {
  cos: { id: string; code: string; statement: string }[];
  outcomes: OutcomeColumn[];
  cells: Record<string, number>;
  suggest: { courseId: string; offeringId?: string } | null;
}) {
  const [levels, setLevels] = useState(cells);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, startAsking] = useTransition();
  // The box the cursor is on; and on a phone, whose boxes are shown.
  const [at, setAt] = useState<{ co: string; outcome: string } | null>(null);
  const [chosen, setChosen] = useState(cos[0]?.id);
  const grid = useRef<HTMLDivElement>(null);
  const suggested = new Map(suggestion?.cells.map((c) => [`${c.coId}:${c.outcome}`, c.level]));
  const codeOf = new Map(cos.map((co) => [co.id, co.code]));
  const unsaved = [...new Set([...Object.keys(levels), ...Object.keys(cells)])].filter(
    (key) => levels[key] !== cells[key],
  ).length;
  const coverage = mappingCoverage(
    cos.map((co) => co.id),
    outcomes.map((o) => o.code),
    levels,
  );

  function update(changes: [key: string, level: number][]) {
    setLevels((current) => {
      const next = { ...current };
      for (const [key, level] of changes) {
        if (level > 0) next[key] = level;
        else delete next[key];
      }
      return next;
    });
  }

  function ask(params: { courseId: string; offeringId?: string }) {
    setNotice(null);
    startAsking(async () => {
      const result = await suggestCoMap(params);
      if (!result.ok) setNotice(result.message);
      else if (!result.data) setNotice('No suggestion available right now.');
      else {
        setSuggestion(result.data);
        update(result.data.cells.map((c) => [`${c.coId}:${c.outcome}`, c.level]));
      }
    });
  }

  function discard() {
    setLevels(cells);
    setSuggestion(null);
    setNotice(null);
  }

  // From box to box, as in a sheet of marks.
  function onKey(event: KeyboardEvent<HTMLInputElement>, row: number, column: number) {
    const [down, right] =
      { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Enter: [1, 0] }[event.key] ?? [];
    if (down === undefined) return;
    event.preventDefault();
    grid.current?.querySelector<HTMLInputElement>(`[data-at="${row + down}:${column + right}"]`)?.focus();
  }

  function box(co: (typeof cos)[number], o: OutcomeColumn, row: number, column: number, list = false) {
    const key = `${co.id}:${o.code}`;
    const level = levels[key];
    const fromAi = level !== cells[key] && suggested.get(key) === level;
    return (
      <span className="relative inline-grid">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={level ?? ''}
          data-at={list ? undefined : `${row}:${column}`}
          aria-label={`${co.code} to ${o.code} ${o.name}: 1, 2, 3 or empty${fromAi ? ', suggested by AI' : ''}`}
          onFocus={(event) => {
            setAt({ co: co.code, outcome: o.code });
            event.target.select();
          }}
          onChange={(event) => {
            // What was typed beside the digit that is there; whatever is none of the three leaves the box as it was.
            const typed = event.target.value.replace(String(level ?? ''), '').trim();
            const digit = Number(typed.at(-1));
            if (event.target.value === '' || digit === 0) update([[key, 0]]);
            else if (digit <= 3) update([[key, digit]]);
          }}
          onKeyDown={(event) => onKey(event, row, column)}
          className={cn(
            'border-input focus-visible:border-ring focus-visible:ring-ring/50 h-9 rounded-lg border text-center text-sm font-semibold tabular-nums outline-none focus-visible:ring-[3px] pointer-coarse:h-11 pointer-coarse:text-base',
            list ? 'w-14' : 'w-full min-w-9',
            level === 3 && 'bg-brand',
            level === 2 && 'bg-brand/45',
            level === 1 && 'bg-brand-soft',
            level !== cells[key] && 'border-foreground',
          )}
        />
        {fromAi && (
          <span
            aria-hidden="true"
            className="bg-foreground text-background absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-full text-[0.5rem] leading-none font-bold"
          >
            AI
          </span>
        )}
      </span>
    );
  }

  const first = cos[0];
  const one = cos.find((co) => co.id === chosen);
  const named = at && {
    co: cos.find((co) => co.code === at.co) ?? cos[0],
    outcome: outcomes.find((o) => o.code === at.outcome) ?? outcomes[0],
  };
  // A grid item inside the form: min-w-0 lets the table scroll within the card instead of widening the page.
  return (
    <div ref={grid} className="grid min-w-0 gap-3">
      {Object.entries(levels).map(([key, level]) => (
        <input key={key} type="hidden" name="cell[]" value={`${key}:${level}`} />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span
          role="status"
          className={cn(
            'text-[0.8125rem] tabular-nums',
            unsaved ? 'text-warning font-medium' : 'text-muted-foreground',
          )}
        >
          {unsaved === 0 ? 'Nothing changed yet' : `${unsaved} change${unsaved === 1 ? '' : 's'} not saved yet`}
        </span>
        <span className="flex items-center gap-2">
          {suggest && (
            <Button type="button" variant="outline" size="sm" disabled={asking} onClick={() => ask(suggest)}>
              {asking ? <CircleNotchIcon className="animate-spin" /> : <SparkleIcon />}
              {suggestion ? 'Suggest again' : 'Suggest levels (AI)'}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={unsaved === 0} onClick={discard}>
            <ArrowCounterClockwiseIcon /> Start again
          </Button>
        </span>
      </div>
      {notice && (
        <p role="status" className="text-muted-foreground text-[0.8125rem]">
          {notice}
        </p>
      )}
      <div className="max-sm:hidden">
        <MatrixFrame outcomes={outcomes} coverage={coverage.outcomes} tools="Row tools">
          {cos.map((co, row) => (
            <tr key={co.id}>
              <th scope="row" className="bg-card sticky left-0 z-10 px-3 py-1.5 text-left font-semibold">
                <abbr title={co.statement} className="no-underline">
                  {co.code}
                </abbr>
              </th>
              {outcomes.map((o, column) => (
                <td key={o.code} className="px-1 py-1.5 text-center">
                  {box(co, o, row, column)}
                </td>
              ))}
              <td className="px-2 py-1.5">
                <span className="flex justify-end gap-0.5">
                  {row > 0 && first && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      title={`Same as ${first.code}`}
                      aria-label={`${co.code}: same as ${first.code}`}
                      onClick={() =>
                        update(outcomes.map((o) => [`${co.id}:${o.code}`, levels[`${first.id}:${o.code}`] ?? 0]))
                      }
                    >
                      <CopyIcon />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    title="Clear row"
                    aria-label={`Clear ${co.code}`}
                    onClick={() => update(outcomes.map((o) => [`${co.id}:${o.code}`, 0]))}
                  >
                    <EraserIcon />
                  </Button>
                </span>
              </td>
            </tr>
          ))}
        </MatrixFrame>
        <p className="text-muted-foreground mt-2.5 min-h-10 text-[0.8125rem] leading-relaxed">
          {named ? (
            <>
              <b className="text-foreground font-semibold">{named.co.code}</b> {named.co.statement}
              <br />
              <b className="text-foreground font-semibold">{named.outcome.code}</b> {named.outcome.name}
            </>
          ) : (
            'Go to a box to read what its two outcomes say.'
          )}
        </p>
      </div>
      {one && (
        <div className="grid gap-3 sm:hidden">
          <NativeSelect aria-label="Course outcome" value={one.id} onChange={(event) => setChosen(event.target.value)}>
            {cos.map((co) => (
              <NativeSelectOption key={co.id} value={co.id}>
                {co.code}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <p className="text-sm">{one.statement}</p>
          <ul className="divide-border/70 grid divide-y rounded-xl border">
            {outcomes.map((o, column) => (
              <li key={o.code} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1">
                  <b className="font-semibold">{o.code}</b> {o.name}
                </span>
                {box(one, o, cos.indexOf(one), column, true)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {suggestion && (
        <div className="bg-gold/10 ring-gold/30 grid gap-1.5 rounded-md px-3.5 py-3 text-[0.8125rem] ring-1">
          <p className="flex items-center gap-2 font-semibold">
            <SparkleIcon className="size-4" /> Suggested by AI — read them, then Save map
          </p>
          <p className="text-muted-foreground text-xs">
            The marked boxes are the AI’s. Nothing is saved until you press Save map, and Start again puts back what was
            saved.
          </p>
          {suggestion.cells.length === 0 ? (
            <p>The AI found no outcome that these course outcomes clearly support.</p>
          ) : (
            <ul className="grid gap-1">
              {suggestion.cells.map((c) => (
                <li key={`${c.coId}:${c.outcome}`}>
                  <b className="font-semibold">
                    {codeOf.get(c.coId)} → {c.outcome} · {c.level}
                  </b>{' '}
                  — {c.rationale}
                </li>
              ))}
            </ul>
          )}
          {suggestion.unsaid.length > 0 && (
            <p className="text-muted-foreground text-xs">
              Not asked about {list.format(suggestion.unsaid)}: no programme says what{' '}
              {suggestion.unsaid.length === 1 ? 'it means' : 'they mean'} yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
