'use client';

import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { FieldErrors, useFormWords } from '@/components/action-form';
import { Button } from '@/components/ui/button';

type Box = HTMLInputElement | HTMLTextAreaElement;

// A comment comes back with the line ends of a form, which the box has not.
const isTyped = (box: Box) => box.value !== box.defaultValue.replace(/\r\n?/g, '\n');
const noSubscription = () => () => {};

// M27 (WRT-05): what a question of a hand-in was opened with, sent along with its marks, so that a save replaces nothing
// somebody else has given since. The page is read again after each save: boxes nobody has typed in then show what is
// there by now, and where somebody has, both are there to choose from. `children` says what there is.
export function MarkedMeanwhile({
  itemId,
  stamp,
  takeLabel,
  children,
}: {
  itemId: string;
  stamp: string;
  takeLabel: string;
  children: ReactNode;
}) {
  const place = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState(stamp);
  const { righted } = useFormWords();
  const field = `was-${itemId}`;
  const boxes = () => [
    ...(place.current?.closest('[role=group]')?.querySelectorAll<Box>('input:not([type=hidden]), textarea') ?? []),
  ];
  // Looked at whenever the page comes back: before its boxes have the new marks, and once they do.
  const typed = useSyncExternalStore(
    noSubscription,
    () => boxes().some(isTyped),
    () => false,
  );
  if (opened !== stamp && !typed) setOpened(stamp);
  function choose(theirs: boolean) {
    if (theirs) {
      for (const box of boxes().filter(isTyped)) {
        box.value = box.defaultValue;
        // So that the box is checked again.
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }
      righted(`marks-${itemId}`);
    }
    setOpened(stamp);
    righted(field);
    boxes()[0]?.focus();
  }
  return (
    <div
      ref={place}
      hidden={opened === stamp}
      // Brought into view, its words and buttons stop clear of the top bar and of the form's own buttons at the foot.
      className="border-warning/40 bg-warning/5 grid gap-2 rounded-md border px-3.5 py-3 text-[0.8125rem] sm:ml-9 [&_[data-errors]]:scroll-my-40"
    >
      <input type="hidden" name="was[]" value={opened} />
      {children}
      <FieldErrors name={field} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => choose(true)}>
          {takeLabel}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => choose(false)}>
          Keep mine
        </Button>
      </div>
    </div>
  );
}
