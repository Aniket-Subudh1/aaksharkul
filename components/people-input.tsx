'use client';

import { useId, useState, type ClipboardEvent, type ReactNode } from 'react';
import { FieldErrors } from '@/components/action-form';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { splitPeople } from '@/lib/domain/people-list';

// Why someone in the list will not be added. `wrong`: something to put right, in red.
export type PersonNote = { text: string; wrong: boolean };

// The name of the box itself: what is still typed in it when the form is sent goes with the list.
export const TYPED = 'typed';

// Several people by e-mail (approved 18 Dec 2026): Enter or Add puts one in the list below, a paste is split into as many
// as it holds, the newest on top, and each has Remove. Errors of the action's field `name` show under the box. The list
// is the caller's.
export function PeopleInput({
  name,
  label,
  hint,
  placeholder,
  people,
  onChange,
  noteOf,
}: {
  name: string;
  label: string;
  hint: string;
  placeholder: string;
  people: string[];
  onChange: (people: string[]) => void;
  noteOf: (person: string) => PersonNote | undefined;
}) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const add = (found: string[]) => {
    onChange([...new Set([...found, ...people])]);
    setTyped('');
  };
  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    const found = splitPeople(event.clipboardData.getData('text'));
    if (found.length < 2) return;
    event.preventDefault();
    add(found);
  };
  const going = people.filter((person) => !noteOf(person)).length;
  return (
    <div data-ux="people" className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <div className="flex gap-2">
          <Input
            id={id}
            name={TYPED}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onPaste={paste}
            onKeyDown={(event) => {
              // With nothing typed, Enter sends the form as it does anywhere else.
              if (event.key !== 'Enter' || !typed.trim()) return;
              event.preventDefault();
              add(splitPeople(typed));
            }}
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={placeholder}
            aria-describedby={`${id}-hint`}
          />
          <Button type="button" variant="outline" disabled={!typed.trim()} onClick={() => add(splitPeople(typed))}>
            Add
          </Button>
        </div>
        <p id={`${id}-hint`} className="text-muted-foreground text-xs leading-relaxed">
          {hint}
        </p>
        <FieldErrors name={name} />
      </div>
      {people.length > 0 && (
        <div className="grid gap-1">
          <p role="status" className="text-muted-foreground text-xs font-semibold">
            {people.length} in the list · {going} will be added
          </p>
          <ul className="border-y">
            {people.map((person) => {
              const note = noteOf(person);
              return (
                <PersonRow
                  key={person}
                  name={person}
                  note={note?.text}
                  wrong={note?.wrong}
                  onRemove={() => onChange(people.filter((other) => other !== person))}
                />
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// Someone in the list of a people field, and the way out of it.
export function PersonRow({
  name,
  note,
  wrong = false,
  onRemove,
  children,
}: {
  name: string;
  note?: string;
  wrong?: boolean;
  onRemove: () => void;
  // The field this person posts.
  children?: ReactNode;
}) {
  return (
    <li className="flex min-h-12 items-center gap-3 py-1.5 not-last:border-b">
      <Avatar className="size-8">
        <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
          {name.charAt(0).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1 text-sm">
        <span className={cn('truncate', wrong && 'text-destructive')}>{name}</span>
        {note && <span className={cn('text-xs', wrong ? 'text-destructive' : 'text-muted-foreground')}>{note}</span>}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
        className="text-brand-ink hover:text-brand-ink hover:bg-brand-soft shrink-0 font-semibold pointer-coarse:h-11"
      >
        Remove
      </Button>
      {children}
    </li>
  );
}
