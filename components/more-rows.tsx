'use client';

import { useRef, useState, type ReactNode } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';

// Rows of a list being written (options, steps, tests): a few to start with, and one more at a time. The others stay in
// the form, empty, so the order of what it sends never depends on how many are shown.
export function MoreRows({ start, noun, rows }: { start: number; noun: string; rows: ReactNode[] }) {
  const list = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(start);
  return (
    <div className="grid gap-2">
      <div ref={list} data-ux="rows" className="grid gap-2">
        {rows.map((row, i) => (
          <div key={i} hidden={i >= shown}>
            {row}
          </div>
        ))}
      </div>
      {shown < rows.length && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => {
            const next = list.current?.children[shown];
            setShown(shown + 1);
            requestAnimationFrame(() =>
              next?.querySelector<HTMLElement>('input:not([type=radio], [type=checkbox]), textarea')?.focus(),
            );
          }}
        >
          <PlusIcon /> Add {noun}
        </Button>
      )}
    </div>
  );
}
