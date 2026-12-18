'use client';

import { useEffect, useId, useState } from 'react';
import { findPeople } from '@/app/(app)/meetings/actions';
import { FieldErrors } from '@/components/action-form';
import { PersonRow } from '@/components/people-input';
import { Input } from '@/components/ui/input';
import type { Person } from '@/lib/data/meetings';
import type { PEOPLE_SCOPES } from '@/lib/schemas/live';

// People picked from the workspace by name, roll number or e-mail, listed under the search with Remove and posted as
// hidden `name` inputs, where an error of that field shows too. The server searches only people the viewer may choose,
// and checks them again on save.
export function PeoplePicker({
  name,
  label,
  hint,
  initial,
  max,
  scope = 'all',
  placeholder,
}: {
  name: string;
  label: string;
  hint?: string;
  initial: Person[];
  max: number;
  scope?: (typeof PEOPLE_SCOPES)[number];
  placeholder: string;
}) {
  const [chosen, setChosen] = useState<Person[]>(initial);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ q: string; people: Person[]; message: string | null }>({
    q: '',
    people: [],
    message: null,
  });
  const id = useId();
  const listId = `${id}-found`;
  const text = q.trim();
  // Where one person is asked for, finding another replaces them.
  const one = max === 1;
  const full = !one && chosen.length >= max;

  // A search waits for a pause in typing; only the answer to the latest text is shown.
  useEffect(() => {
    if (text.length < 2) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void findPeople({ q: text, scope }).then((result) => {
        if (!current) return;
        setFound(
          result.ok
            ? {
                q: text,
                people: result.data,
                message: result.data.length > 0 ? null : 'Nobody found. Try a whole name, a roll number or an email.',
              }
            : { q: text, people: [], message: result.message },
        );
      });
    }, 250);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, scope]);

  const options = found.q === text ? found.people.filter((p) => !chosen.some((c) => c.id === p.id)) : [];
  const pick = (person: Person) => {
    setChosen(one ? [person] : [...chosen, person]);
    setQ('');
  };

  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <Input
          id={id}
          value={q}
          onChange={(event) => setQ(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (options[0]) pick(options[0]);
            }
          }}
          disabled={full}
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-describedby={hint && `${id}-hint`}
          autoComplete="off"
          placeholder={full ? `At most ${max}` : one && chosen.length > 0 ? 'Search for someone else' : placeholder}
        />
        {text.length >= 2 && found.q === text && (options.length > 0 || found.message) && (
          <ul
            id={listId}
            role="listbox"
            // In the flow of the dialog, which grows with it: laid over, it was cut off by the dialog's buttons.
            className="bg-popover text-popover-foreground ring-foreground/10 grid max-h-60 w-full overflow-y-auto rounded-xl p-1 shadow-md ring-1"
          >
            {options.map((p) => (
              <li key={p.id} role="option" aria-selected="false">
                <button
                  type="button"
                  onClick={() => pick(p)}
                  className="hover:bg-accent grid w-full rounded-lg px-2.5 py-1.5 text-left text-sm"
                >
                  <span>{p.name}</span>
                  <span className="text-muted-foreground text-xs">{p.detail}</span>
                </button>
              </li>
            ))}
            {options.length === 0 && found.message && (
              <li className="text-muted-foreground px-2.5 py-1.5 text-xs">{found.message}</li>
            )}
          </ul>
        )}
        {hint && (
          <p id={`${id}-hint`} className="text-muted-foreground text-xs leading-relaxed">
            {hint}
          </p>
        )}
        <FieldErrors name={name} />
      </div>
      {chosen.length > 0 && (
        <ul aria-label="Chosen" className="border-y">
          {chosen.map((p) => (
            <PersonRow
              key={p.id}
              name={p.name}
              note={p.detail}
              onRemove={() => setChosen(chosen.filter((c) => c.id !== p.id))}
            >
              <input type="hidden" name={name} value={p.id} />
            </PersonRow>
          ))}
        </ul>
      )}
    </div>
  );
}
