'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import Link from 'next/link';
import { ActionForm, FieldErrors } from '@/components/action-form';
import { returnFocus } from '@/components/confirm-submit';
import { DiscardQuestion } from '@/components/form-dialog';
import { NumberInput } from '@/components/number-input';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { formatMarks } from '@/lib/format';

type Way = HTMLAnchorElement | HTMLFormElement;

// What leads away from the page in this tab: a link, or a list's search or filter.
function wayOut(event: Event): Way | null {
  if (!(event.target instanceof Element)) return null;
  if (event.type === 'submit') return event.target.closest<HTMLFormElement>('form[data-ux=filters]');
  if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey)) return null;
  return event.target.closest<HTMLAnchorElement>('a[href]:not([target=_blank], [download])');
}

const isTyped = (page: Element | null) =>
  [...(page?.querySelectorAll<HTMLInputElement>('input[name="mark[]"]') ?? [])].some(
    (box) => box.value !== box.defaultValue,
  );

// A page of marks to type, a `MarkBox` for each, saved together. While something that was typed is not saved, whatever
// leads away from the page asks first, wherever on it that stands, and the browser asks before the tab is closed. What was
// pressed during the save is followed after it.
export function MarksForm({
  parts,
  back,
  children,
  ...form
}: Pick<ComponentProps<typeof ActionForm>, 'action' | 'submitLabel' | 'successMessage' | 'children'> & {
  // The keys of the parts that its boxes are for, in the order of its columns.
  parts: readonly string[];
  // The way out beside "Save".
  back: { href: string; label: string };
}) {
  const page = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Way | null>(null);
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    function hold(event: Event) {
      const way = isTyped(page.current) ? wayOut(event) : null;
      if (!way) return;
      event.preventDefault();
      event.stopPropagation();
      pressed.current = way instanceof HTMLFormElement ? document.activeElement : way;
      setHeld(way);
    }
    const stay = (event: BeforeUnloadEvent) => {
      if (isTyped(page.current)) event.preventDefault();
    };
    window.addEventListener('click', hold, true);
    window.addEventListener('submit', hold, true);
    window.addEventListener('beforeunload', stay);
    return () => {
      window.removeEventListener('click', hold, true);
      window.removeEventListener('submit', hold, true);
      window.removeEventListener('beforeunload', stay);
    };
  }, []);
  // Nothing that was typed is left by then, so nothing holds it any more.
  function follow(way: Way) {
    setHeld(null);
    if (way instanceof HTMLFormElement) way.requestSubmit();
    else way.click();
  }
  function keep() {
    // A filter says again what the page shows. The words of a search stay, to be sent after the save.
    for (const option of held?.querySelectorAll('option') ?? []) option.selected = option.defaultSelected;
    setHeld(null);
  }
  return (
    // Where a student is a card on a phone, their boxes stand in three equal columns, in line whatever is above them.
    // What is wrong with a box is said in small type there: under it is no more room than its own width.
    <div
      ref={page}
      className="max-sm:[&_tbody_tr]:grid-cols-3 max-sm:[&_tbody_tr]:items-end max-sm:[&_td_[role=alert]_p]:text-xs max-sm:[&_td_[role=alert]_svg]:hidden"
    >
      <ActionForm
        {...form}
        stickyFooter
        onPendingChange={(pending) => {
          if (held && !pending && !isTyped(page.current)) follow(held);
        }}
        secondary={
          <Button asChild variant="outline">
            <Link href={back.href} scroll={false}>
              {back.label}
            </Link>
          </Button>
        }
      >
        {parts.map((key) => (
          <input key={key} type="hidden" name="part[]" value={key} />
        ))}
        {children}
      </ActionForm>
      <DiscardQuestion
        open={held !== null}
        onKeep={keep}
        onDiscard={() => {
          page.current?.querySelector('form')?.reset();
          if (held) follow(held);
        }}
        onClosed={() => returnFocus(pressed.current)}
      />
    </div>
  );
}

// Marks are the same however they are typed: 7.50 is 7.5, and ab is AB.
const read = (text: string) => {
  const value = text.trim().toUpperCase();
  return value === '' || value === 'AB' ? value : Number(value);
};
const same = (one: string, other: string) => read(one) === read(other);

// What a mark is, over it, in a student's card on a phone: there the table has no headings to see.
export function CardLabel({ name, max }: { name: string; max: number }) {
  return (
    <span aria-hidden="true" className="text-muted-foreground text-xs sm:hidden">
      {name} <span className="whitespace-nowrap">of {formatMarks(max)}</span>
    </span>
  );
}

// One box of a grid of marks. Beside what is typed it sends what it was opened with, so that a page left open overwrites
// nothing that was saved meanwhile. The page is read again after each save: a box nobody has typed in then shows what is
// there by now, and one that was saved starts from it.
export function MarkBox({
  student,
  part,
  mark,
  absent = false,
  cards = false,
}: {
  student: { id: string; name: string };
  part: { key: string; name: string; max: number };
  mark: number | 'AB' | null | undefined;
  // The mark of an exam, where AB is one too: absent.
  absent?: boolean;
  // On a phone the table is a card for each student.
  cards?: boolean;
}) {
  const box = `mark-${student.id}-${part.key}`;
  const stored = String(mark ?? '');
  const [typed, setTyped] = useState(stored);
  const [opened, setOpened] = useState({ mark: stored, of: part.max });
  const behind = opened.mark !== stored || opened.of !== part.max;
  if (behind && (same(typed, opened.mark) || same(typed, stored))) {
    setOpened({ mark: stored, of: part.max });
    setTyped(stored);
  }
  return (
    <span data-field={box} className="grid gap-1">
      {cards && <CardLabel name={part.name} max={part.max} />}
      <NumberInput
        name="mark[]"
        min={0}
        max={part.max}
        step={0.01}
        or={absent ? 'AB' : undefined}
        defaultValue={stored}
        onChange={(event) => setTyped(event.target.value)}
        aria-label={`${student.name}, ${part.name}, out of ${formatMarks(part.max)}`}
        className={cn('w-20 text-right', cards && 'max-sm:w-full')}
      />
      <input type="hidden" name="was[]" value={opened.mark} />
      <input type="hidden" name="of[]" value={opened.of} />
      <FieldErrors name={box} />
    </span>
  );
}
