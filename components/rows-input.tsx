'use client';

import { useId, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { XIcon } from '@phosphor-icons/react';
import { useFormWords, Words } from '@/components/action-form';
import { Dropdown, type Option } from '@/components/choice';
import { NumberInput } from '@/components/number-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import {
  filledIn,
  isBlank,
  linesOf,
  nextInLine,
  placeOf,
  readLine,
  repeatsOf,
  valuesOf,
  type Row,
  type Values,
} from '@/lib/domain/rows';
import { MOST_ROWS } from '@/lib/schemas/common';

// One box of every row, posted as `<key>_<row>`.
export type RowBox = {
  key: string;
  label: string;
  // Its share of the row on a laptop, as a grid track, and on a phone the sixths of a line it takes (all of them).
  width: string;
  span?: keyof typeof SPAN;
  // `hidden`: what a row that is here already carries along and nobody types (the key its marks are kept under); a row
  // emptied again lets go of it.
  kind?: 'text' | 'code' | 'email' | 'date' | 'number' | 'hidden';
  // Chosen from these, not typed; `none` is what choosing nothing is called, where that is allowed.
  options?: readonly Option[];
  none?: string;
  // What a code may hold besides letters, digits, - and _.
  also?: string;
  // One record's alone: a row that repeats it from a row above says so at once.
  once?: boolean;
  // Shown in the first empty row until something is typed there.
  example?: string;
  // The most characters, or the largest number, which goes in steps of `step`.
  max?: number;
  step?: number;
  // `unsaid`: often needed, which only the server can tell, so nothing calls it optional.
  optional?: boolean | 'unsaid';
  // Needed only while this other box of the row is empty (a roll number, or else an e-mail).
  unless?: string;
  // The other box whose day comes first (a term's last day after its first).
  after?: string;
  // What it holds before anyone fills it in: a value (in the first row alone, where it is one record's), the one in the
  // row above or the next in line after it, the first letters of another box, or what `as` makes of another box, which
  // gives nothing for one that is not finished yet (a term's name from its first day).
  start?: string;
  follows?: 'same' | 'next';
  letters?: string;
  from?: { box: string; as: (value: string) => string };
  // There only while another box of the row has this value (how many tests count, where the marks come from tests).
  when?: { box: string; is: string };
};

const SPAN = { 2: 'max-sm:col-span-2', 4: 'max-sm:col-span-4', 6: 'max-sm:col-span-6' };

const isThere = ({ when }: RowBox, values: Values) => !when || values[when.box] === when.is;

// The boxes one can type or choose in: a search box keeps its value in a hidden one beside it.
const BOXES = 'input:not([type=hidden]), select';

// A list filled in on the page (M24; Aniket, 30 Dec 2026: easy to understand and to fill, and no other program needed):
// a row a record, a box a fact, with the control each fact asks for. A new row comes by itself, Enter goes to the next
// one, and a list copied from anywhere can be pasted in. What is wrong is said under its row, and its box is marked.
export function RowsInput({
  label,
  noun,
  nouns = `${noun}s`,
  boxes,
  hint,
  least = 3,
  most = MOST_ROWS,
  low = false,
  short = false,
  count = 'rows',
  initial = [],
  onRows,
}: {
  label: string;
  // One record, for the count and the buttons: "department".
  noun: string;
  nouns?: string;
  boxes: readonly RowBox[];
  hint?: string;
  // How many rows are in view from the start, and how many there can be.
  least?: number;
  most?: number;
  // Other fields stand above it, so it scrolls sooner, and its window does not.
  low?: boolean;
  // A handful of rows at most (the parts of a mark): all of them are in view, and nothing is said of pasting.
  short?: boolean;
  // What the number of rows is posted as, in a form with several lists.
  count?: string;
  // The rows that are here already, for a list that is changed.
  initial?: readonly Values[];
  // For what stands beside the list and follows it: the rows filled in, as they are now.
  onRows?: (rows: Values[]) => void;
}) {
  const id = useId();
  const hidden = boxes.filter((box) => box.kind === 'hidden');
  const typedIn = boxes.filter((box) => box.kind !== 'hidden');
  const { errors, righted } = useFormWords();
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>(() => withRoom(initial.map(asRow)));

  function asRow(values: Values, key: number): Row {
    const own = (some: readonly RowBox[]) => Object.fromEntries(some.map((box) => [box.key, values[box.key] ?? '']));
    return { key, typed: own(typedIn), taken: own(hidden) };
  }

  // There is always an empty row to go on with.
  function withRoom(list: Row[]): Row[] {
    const out = [...list];
    let key = Math.max(-1, ...list.map((row) => row.key)) + 1;
    for (let last = out.at(-1); out.length < least || (last && !isBlank(last) && out.length < most);) {
      last = { key: key++, typed: {}, taken: {} };
      out.push(last);
    }
    return out;
  }

  const shown = valuesOf(rows, boxes);
  const filled = rows.filter((row) => !isBlank(row)).length;
  const firstBlank = rows.findIndex(isBlank);
  const twice = repeatsOf(rows, shown, boxes);

  // What was said of a value that no row above holds any longer goes with it.
  function change(list: Row[]) {
    const next = withRoom(list);
    const still = repeatsOf(next, valuesOf(next, boxes), boxes);
    for (const place of twice) if (!still.has(place)) righted(place);
    setRows(next);
    onRows?.(valuesOf(next, boxes).filter((_, i) => !isBlank(next[i])));
  }

  // A box has another value, so what was said of the boxes it decides about no longer holds.
  function rightedBy(row: Row, key: string) {
    for (const box of boxes) {
      if ([box.letters, box.from?.box, box.unless, box.after, box.when?.box].includes(key)) righted(placeOf(box, row));
    }
  }

  function set(at: number, { key }: RowBox, value: string) {
    change(rows.with(at, filledIn(rows[at], rows.slice(0, at), { [key]: value }, boxes)));
    rightedBy(rows[at], key);
  }

  // A list copied from a spreadsheet, a table or a page fills the rows from this box on, to the right and down.
  function paste(event: ClipboardEvent, at: number, from: number) {
    const text = event.clipboardData.getData('text/plain');
    const lines = linesOf(text);
    const full = lines.filter((line) => line.some(Boolean));
    // One word is pasted as anywhere else.
    if (full.length === 0 || (full.length === 1 && full[0].length === 1 && full[0][0] === text.trim())) return;
    event.preventDefault();
    const into = typedIn.slice(from);
    // The names of the columns, copied along with them.
    if (lines[0][0].toLowerCase() === into[0].label.toLowerCase()) lines.shift();
    const room = most - at;
    const list = [...rows];
    const unread = new Set<string>();
    for (const [n, values] of lines.slice(0, room).entries()) {
      const row = list[at + n] ?? { key: list[list.length - 1].key + 1, typed: {}, taken: {} };
      const typed = readLine(values, into);
      for (const [i, { key, label, kind }] of into.entries()) {
        if (kind === 'date' && values[i] && !typed[key]) unread.add(`${label} “${values[i]}”`);
      }
      list[at + n] = row;
      // An empty line does not begin a row, which would take over a number.
      if (isBlank(row) && isBlank({ ...row, typed })) continue;
      list[at + n] = filledIn(row, list.slice(0, at + n), typed, boxes);
      for (const box of into) {
        if (typed[box.key] === undefined) continue;
        righted(placeOf(box, row));
        rightedBy(row, box.key);
      }
    }
    change(list);
    setNote(
      [
        lines.length > room && `The first ${room} of ${lines.length} are here. Add these, then paste the rest.`,
        unread.size > 0 && `Not read as a day: ${[...unread].slice(0, 5).join(', ')}. Choose it in its row.`,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  function remove(event: MouseEvent<HTMLElement>, at: number) {
    // The next row takes its place, and the cursor.
    event.currentTarget.closest('[role=group]')?.nextElementSibling?.querySelector<HTMLElement>(BOXES)?.focus();
    change(rows.toSpliced(at, 1));
    setNote('');
  }

  // Enter goes on to the next row; it does not send a list that is half typed. On a phone a row is a card with its boxes
  // one under the other, and Next goes through them first.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Enter' || event.defaultPrevented || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const row = event.currentTarget;
    const own = [...row.querySelectorAll<HTMLElement>(BOXES)];
    const below = window.matchMedia('(width < 40rem)').matches ? own[own.indexOf(event.target) + 1] : undefined;
    (below ?? row.nextElementSibling?.querySelector<HTMLElement>(BOXES))?.focus();
  }

  const tracks = { gridTemplateColumns: `1.25rem ${typedIn.map((box) => box.width).join(' ')} var(--remove)` };
  const Noun = noun[0].toUpperCase() + noun.slice(1);
  return (
    <fieldset className="grid min-w-0 gap-2.5 [--remove:1.75rem] pointer-coarse:[--remove:2.25rem]">
      <legend className="flex w-full items-baseline justify-between gap-3 pb-2.5">
        <span className="text-sm font-medium">{label}</span>
        <span role="status" className="text-muted-foreground text-xs tabular-nums">
          {filled.toLocaleString('en-IN')} {filled === 1 ? noun : nouns}
        </span>
      </legend>
      <input type="hidden" name={count} value={rows[rows.length - 1].key + 1} />
      <div
        data-ux="rows"
        data-scroll-box={short ? undefined : ''}
        className={cn(
          '-m-1 grid gap-3 p-1 sm:gap-1.5',
          // The head stays above the rows as they scroll, and a box one goes back to must not stop under it.
          !short && 'sm:scroll-pt-8 sm:overflow-y-auto sm:overscroll-contain',
          !short && (low ? 'sm:max-h-[min(22rem,30dvh)]' : 'sm:max-h-[min(22rem,44dvh)]'),
        )}
      >
        <div
          aria-hidden="true"
          style={tracks}
          className={cn(
            'text-muted-foreground hidden items-end gap-x-2 pb-0.5 text-xs font-medium sm:grid',
            !short && 'bg-card sticky -top-1 z-10',
          )}
        >
          <span />
          {typedIn.map((box) => (
            <span key={box.key} className={cn('min-w-0 leading-tight', !box.options && 'pl-0.5')}>
              {shown.some((values) => isThere(box, values)) && box.label}
              {box.optional === true && <span className="font-normal"> (optional)</span>}
            </span>
          ))}
        </div>
        {rows.map((row, at) => {
          const values = shown[at];
          const blank = isBlank(row);
          // An empty list is sent back at its first row; a row that is begun is finished.
          const asked = !blank || (filled === 0 && at === 0);
          // A pasted name that is none of a dropdown's options says so at once; the form finds the other faults.
          const wordsOf = (box: RowBox): string[] => {
            const value = values[box.key];
            const lost = !blank && value && box.options?.every((option) => option.value !== value);
            const said = lost ? [`“${value}” is not here. Choose one.`] : (asked && errors[placeOf(box, row)]) || [];
            return said.map((words) => (words.startsWith(box.label) ? words : `${box.label}: ${words}`));
          };
          const wrong = new Map(
            boxes.map((box) => [box.key, wordsOf(box)] as const).filter(([, words]) => words.length > 0),
          );
          return (
            <div
              key={row.key}
              role="group"
              aria-label={`${Noun} ${at + 1}`}
              style={tracks}
              onKeyDown={onKeyDown}
              className={cn(
                'relative grid items-start gap-x-2 gap-y-1.5 max-sm:grid-cols-6! max-sm:gap-3 max-sm:rounded-xl max-sm:border max-sm:p-3.5',
                blank && at > firstBlank && 'max-sm:hidden',
              )}
            >
              <span className="text-muted-foreground text-xs tabular-nums max-sm:col-span-6 max-sm:font-semibold sm:pt-2.5">
                <span className="sm:hidden">{Noun} </span>
                {at + 1}
              </span>
              {!blank &&
                hidden.map((box) => (
                  <input key={box.key} type="hidden" name={placeOf(box, row)} value={values[box.key]} />
                ))}
              {typedIn.map((box, i) => {
                // Its place stays empty, so that the boxes of the rows stand under one another.
                if (!isThere(box, values)) {
                  return <span key={box.key} aria-hidden="true" className="max-sm:hidden" />;
                }
                const { key, kind = 'text', options, none, max, after, also = '' } = box;
                const place = placeOf(box, row);
                const common = {
                  // A row nobody has begun sends nothing.
                  name: blank ? undefined : place,
                  required: asked && !box.optional && none === undefined && !(box.unless && values[box.unless].trim()),
                  'aria-invalid': wrong.has(key),
                  'aria-describedby': wrong.has(key) ? `${id}-${row.key}` : undefined,
                  value: values[key],
                };
                const next = box.follows === 'next' && at > 0 ? nextInLine(shown[at - 1][key]) : '';
                const typing = {
                  ...common,
                  autoComplete: 'off',
                  enterKeyHint: 'next' as const,
                  placeholder: at === firstBlank ? next || (at === 0 ? box.example : undefined) : undefined,
                  onChange: (event: { target: { value: string } }) => set(at, box, event.target.value),
                };
                return (
                  <label
                    key={key}
                    data-field={place}
                    onPaste={(event) => paste(event, at, i)}
                    className={cn('grid min-w-0 gap-1.5', SPAN[box.span ?? 6])}
                  >
                    <span className="text-xs font-medium sm:sr-only">
                      {box.label}
                      {box.optional === true && ' (optional)'}
                    </span>
                    {options ? (
                      <Dropdown
                        {...common}
                        options={none === undefined ? options : [{ value: '', label: none }, ...options]}
                        onValueChange={(value) => set(at, box, value)}
                      />
                    ) : kind === 'number' ? (
                      <NumberInput {...typing} min={0} max={max} step={box.step} className="w-full" />
                    ) : (
                      <Input
                        {...typing}
                        ref={(el) =>
                          el?.setCustomValidity(twice.has(place) ? `${values[key]} is on a row above already.` : '')
                        }
                        type={kind === 'date' || kind === 'email' ? kind : 'text'}
                        maxLength={max}
                        min={after && values[after]}
                        {...(kind === 'code' && {
                          pattern: `[A-Za-z0-9_\\-${also.replace('/', '\\/')}]+`,
                          title: `Use letters and digits, like ${box.example}.`,
                          spellCheck: false,
                        })}
                        className={cn(kind === 'code' && 'uppercase placeholder:normal-case')}
                      />
                    )}
                  </label>
                );
              })}
              {!blank && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${noun} ${at + 1}`}
                  title="Remove"
                  // Emptying its boxes leaves a row out just as well, so this is no stop between two rows of typing;
                  // but a dropdown without an empty choice cannot be emptied again.
                  tabIndex={
                    boxes.some(({ key, options, none }) => options && none === undefined && row.typed[key])
                      ? undefined
                      : -1
                  }
                  onClick={(event) => remove(event, at)}
                  className="text-muted-foreground max-sm:absolute max-sm:top-1 max-sm:right-1.5 sm:mt-0.5 sm:pointer-fine:size-7"
                >
                  <XIcon />
                </Button>
              )}
              {wrong.size > 0 && (
                <div id={`${id}-${row.key}`} role="alert" className="col-span-full grid gap-1 pb-1 sm:pl-7">
                  {[...wrong].map(([key, words]) => (
                    <Words key={key} errors={words} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(hint || !short) && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          {[hint, !short && 'A new row comes as you type. A list you have copied can be pasted here too.']
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
      <p role="status" className="text-sm font-medium empty:-mt-2.5">
        {note}
      </p>
    </fieldset>
  );
}

// For a window with two lists, one in use at a time: what becomes of the other, whose boxes are in a hidden fieldset. It
// shows while a row there is begun, whose boxes have names then. What holds it is always here, so that it is read out
// when it comes.
export function RowsElsewhere({ children }: { children: ReactNode }) {
  return (
    <div role="status">
      <p className="hidden pt-2.5 text-sm [form:has(fieldset[hidden]_[data-ux=rows]_[name])_&]:block">{children}</p>
    </div>
  );
}
