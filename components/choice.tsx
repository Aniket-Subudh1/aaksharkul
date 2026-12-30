'use client';

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import { Field, FieldErrors, useFormWords } from '@/components/action-form';
import { PersonRow } from '@/components/people-input';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/cn';

// `flag` marks an option that another field depends on: while it is chosen, `[data-flag]:is(:checked,[data-state=checked])`
// matches inside the form. Radio buttons that each carry an `icon` stand as one joined list, the chosen row tinted
// (M20b: Who takes it).
export type Option = { value: string; label: string; detail?: ReactNode; flag?: boolean; icon?: ReactNode };

const RADIOS = 4;
const DROPDOWN = 15;
const TICKS = 12;
const MATCHES = 8;
const LONG_LABEL = 26;

// One of several (18 Dec 2026): up to four are radio buttons, all in view; up to fifteen a dropdown; more, a box that
// searches them. What is offered depends on the workspace's own records, so the control follows how many there are.
export function Choice({
  name,
  label,
  hint,
  options,
  defaultValue,
  none,
  placeholder = 'Choose one',
  onValueChange,
}: {
  name: string;
  label: string;
  hint?: string;
  options: readonly Option[];
  defaultValue?: string;
  // What choosing nothing is called ("No school"), where that is allowed; it posts an empty value.
  none?: string;
  // What a dropdown or a search box says while nothing is chosen.
  placeholder?: string;
  // For the form that fills other fields from it.
  onValueChange?: (value: string) => void;
}) {
  const id = useId();
  const all = none === undefined ? options : [{ value: '', label: none }, ...options];
  const chosen = defaultValue ?? (none === undefined && all.length > 1 ? undefined : all[0]?.value);
  // Those with a line of explanation stay in view a little longer.
  const radios = all.some((option) => option.detail) ? RADIOS + 2 : RADIOS;
  if (all.length <= radios) {
    const stacked = all.some((option) => option.detail || option.label.length > LONG_LABEL);
    const joined = all.every((option) => option.icon);
    return (
      <div data-field={name} className="grid content-start gap-2.5">
        <span id={id} className="text-sm font-medium">
          {label}
        </span>
        <RadioGroup
          name={name}
          defaultValue={chosen}
          onValueChange={onValueChange}
          required
          aria-labelledby={id}
          aria-describedby={hint && `${id}-hint`}
          className={cn(
            joined
              ? 'gap-0 overflow-hidden rounded-xl border'
              : stacked
                ? 'gap-2.5'
                : 'flex flex-wrap gap-x-6 gap-y-2.5',
          )}
        >
          {all.map((option) =>
            joined ? (
              <label
                key={option.value}
                className="has-data-[state=checked]:bg-brand-soft/60 flex cursor-pointer items-center gap-3.5 border-t px-3.5 py-3 text-sm first:border-t-0"
              >
                <span className="bg-background grid size-10 shrink-0 place-items-center rounded-lg border [&_svg]:size-5">
                  {option.icon}
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="font-medium">{option.label}</span>
                  {option.detail && <span className="text-muted-foreground text-[0.8125rem]">{option.detail}</span>}
                </span>
                <RadioGroupItem value={option.value} data-flag={option.flag} className="size-5 shrink-0" />
              </label>
            ) : (
              <label key={option.value} className="flex items-start gap-2.5 text-sm">
                <RadioGroupItem value={option.value} data-flag={option.flag} className="mt-0.5" />
                <span className="grid">
                  {option.label}
                  {option.detail && <span className="text-muted-foreground text-xs">{option.detail}</span>}
                </span>
              </label>
            ),
          )}
        </RadioGroup>
        {hint && (
          <p id={`${id}-hint`} className="text-muted-foreground text-xs leading-relaxed">
            {hint}
          </p>
        )}
        <FieldErrors name={name} />
      </div>
    );
  }
  return (
    <Field name={name} label={label} hint={hint}>
      {all.length <= DROPDOWN ? (
        <NativeSelect
          name={name}
          required={none === undefined}
          defaultValue={chosen ?? ''}
          onChange={(event) => onValueChange?.(event.target.value)}
        >
          {chosen === undefined && (
            <NativeSelectOption value="" disabled>
              {placeholder}
            </NativeSelectOption>
          )}
          {all.map((option) => (
            <NativeSelectOption key={option.value} value={option.value} data-flag={option.flag}>
              {option.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : (
        <Search
          name={name}
          options={all}
          defaultValue={chosen}
          placeholder={placeholder}
          onValueChange={onValueChange}
        />
      )}
    </Field>
  );
}

// Some of several: a short list is tick boxes; a long one is searched, a few matches to tick at a time, with what is
// chosen listed below and a way to take each out. A list that comes a page at a time (M20b) keeps what was ticked on
// the other pages, listed below the same way.
export function Several({
  name,
  label,
  hint,
  optional = false,
  options,
  defaultValue = [],
  searchLabel = 'Search by name',
  single = false,
}: {
  name: string;
  label: string;
  hint?: string;
  optional?: boolean;
  // Long words (a question, an outcome), one under the other.
  single?: boolean;
  options: readonly Option[];
  defaultValue?: readonly string[];
  searchLabel?: string;
}) {
  const [chosen, setChosen] = useState<readonly string[]>(defaultValue);
  const [seen, setSeen] = useState<ReadonlyMap<string, Option>>(new Map());
  const [typed, setTyped] = useState('');
  const searched = options.length > TICKS;
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const found = options.filter((option) =>
    words.every((word) => `${option.label} ${String(option.detail ?? '')}`.toLowerCase().includes(word)),
  );
  const toggle = (option: Option) => {
    setChosen(
      chosen.includes(option.value) ? chosen.filter((other) => other !== option.value) : [...chosen, option.value],
    );
    setSeen(new Map(seen).set(option.value, option));
  };
  const here = new Set(options.map((option) => option.value));
  const elsewhere = chosen.flatMap((value) => (here.has(value) ? [] : (seen.get(value) ?? [])));
  const taken = [...(searched ? options.filter((option) => chosen.includes(option.value)) : []), ...elsewhere];
  return (
    <fieldset className="grid min-w-0 gap-2.5">
      <legend className="mb-2.5 text-sm font-medium">
        {label}
        {optional && <span className="text-muted-foreground font-normal"> (optional)</span>}
      </legend>
      {searched && (
        <Input
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
        />
      )}
      <div className={cn('grid gap-x-6 gap-y-2.5', !single && 'sm:grid-cols-2')}>
        {(searched ? found.slice(0, MATCHES) : options).map((option) => (
          <label key={option.value} className="flex min-w-0 items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(option.value)}
              onChange={() => toggle(option)}
              className="accent-foreground mt-0.5 size-4 shrink-0"
            />
            <span className="grid min-w-0">
              <span className="truncate">{option.label}</span>
              {option.detail && <span className="text-muted-foreground truncate text-xs">{option.detail}</span>}
            </span>
          </label>
        ))}
      </div>
      {searched && (
        <p className="text-muted-foreground text-xs" role="status">
          {found.length === 0
            ? `Nothing matches “${typed}”.`
            : found.length > MATCHES
              ? `${found.length - MATCHES} more. Type a few letters to find them.`
              : ''}
        </p>
      )}
      {!searched && elsewhere.length > 0 && <p className="text-muted-foreground text-xs">Chosen on other pages</p>}
      {taken.length > 0 && (
        <ul aria-label={`Chosen: ${label}`} className="border-y">
          {taken.map((option) => (
            <PersonRow
              key={option.value}
              name={option.label}
              note={typeof option.detail === 'string' ? option.detail : undefined}
              onRemove={() => toggle(option)}
            />
          ))}
        </ul>
      )}
      {chosen.map((value) => (
        <input key={value} type="hidden" name={name} value={value} />
      ))}
      {hint && <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>}
      <FieldErrors name={name} />
    </fieldset>
  );
}

// A filter above a list: a dropdown whatever the number, so that the row stays one line, or the search box for more.
export function FilterChoice({
  name,
  label,
  all,
  options,
  defaultValue = '',
}: {
  name: string;
  label: string;
  // The choice that filters nothing ("All terms"). Absent where one is always chosen.
  all?: string;
  options: readonly Option[];
  defaultValue?: string;
}) {
  const rows = all === undefined ? options : [{ value: '', label: all }, ...options];
  if (rows.length > DROPDOWN) {
    return (
      <Search
        // The address is the truth: a filter cleared elsewhere on the page starts this box over.
        key={defaultValue}
        name={name}
        label={label}
        options={rows}
        defaultValue={defaultValue}
        placeholder={label}
        className="w-52 max-sm:w-full"
        onPick={(form) => form?.requestSubmit()}
      />
    );
  }
  return (
    <NativeSelect key={defaultValue} name={name} aria-label={label} defaultValue={defaultValue} className="sm:max-w-60">
      {rows.map((option) => (
        <NativeSelectOption key={option.value} value={option.value}>
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

// The WAI-ARIA combobox: what is typed narrows the list, the arrows move in it, Enter takes one, Esc or leaving the box
// puts back what was chosen. Few matches are listed at a time, so the list never scrolls inside a modal.
function Search({
  name,
  label,
  options,
  defaultValue = '',
  placeholder,
  className,
  onValueChange,
  onPick,
}: {
  name: string;
  label?: string;
  options: readonly Option[];
  defaultValue?: string;
  placeholder: string;
  className?: string;
  onValueChange?: (value: string) => void;
  onPick?: (form: HTMLFormElement | null) => void;
}) {
  const id = useId();
  const { righted } = useFormWords();
  const box = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [typed, setTyped] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const words = (typed ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const found = options.filter((option) => words.every((word) => option.label.toLowerCase().includes(word)));
  const shown = typed === null ? [] : found.slice(0, MATCHES);

  function pick(option: Option) {
    setValue(option.value);
    setTyped(null);
    // One picked with the mouse was never typed, so the form does not see the change.
    righted(name);
    onValueChange?.(option.value);
    // The hidden field holds the new value once this has rendered.
    if (onPick) requestAnimationFrame(() => onPick(box.current?.form ?? null));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (typed === null) return setTyped('');
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (shown.length > 0) setActive((active + step + shown.length) % shown.length);
    } else if (event.key === 'Enter' && typed !== null) {
      event.preventDefault();
      if (shown[active]) pick(shown[active]);
    } else if (event.key === 'Escape' && typed !== null) {
      // Closes the list, not the modal around it.
      event.stopPropagation();
      event.preventDefault();
      setTyped(null);
    }
  }

  return (
    <Popover open={typed !== null}>
      <span className={cn('relative block', className)}>
        <PopoverAnchor asChild>
          <Input
            ref={box}
            role="combobox"
            aria-label={label}
            aria-expanded={typed !== null}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
            autoComplete="off"
            required
            placeholder={placeholder}
            value={typed ?? options.find((option) => option.value === value)?.label ?? ''}
            onChange={(event) => {
              setTyped(event.target.value);
              setActive(0);
            }}
            onClick={() => typed === null && setTyped('')}
            onKeyDown={onKeyDown}
            onBlur={() => setTyped(null)}
            className="pr-9"
          />
        </PopoverAnchor>
        <CaretDownIcon
          aria-hidden="true"
          className="text-muted-foreground pointer-events-none absolute top-1/2 right-3.5 size-3.5 -translate-y-1/2 opacity-50"
        />
        <input
          type="hidden"
          name={name}
          value={value}
          data-flag={options.find((option) => option.value === value)?.flag}
          data-state="checked"
        />
      </span>
      <PopoverContent
        align="start"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        className="w-(--radix-popover-trigger-width) min-w-64 p-1.5"
      >
        <ul id={`${id}-list`} role="listbox" aria-label={label ?? placeholder}>
          {shown.map((option, i) => (
            <li
              key={option.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(event) => {
                // Keeps the focus in the box, which would put back what was chosen before this is taken.
                event.preventDefault();
                pick(option);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm pointer-coarse:min-h-11',
                i === active && 'bg-accent',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value && <CheckIcon aria-hidden="true" className="size-4 shrink-0" />}
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="text-muted-foreground px-2.5 py-2 text-sm">Nothing matches “{typed}”.</p>}
        {found.length > MATCHES && (
          <p className="text-muted-foreground px-2.5 py-1.5 text-xs">
            {found.length - MATCHES} more. Type a few letters of the name.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
