'use client';

import type { FormEvent, ReactNode } from 'react';
import Form from 'next/form';
import { useFormStatus } from 'react-dom';
import { CircleNotchIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

// A list's toolbar (17 Oct 2026): the search box on the left, the filters on the right, all 32 px and square-cornered. A filter
// applies as soon as it changes; the search applies on Enter. Below a laptop's width the search takes the room there is (M24): a line of
// its own when the filters need one, and a filter without a search has a phone's whole line.
export function FilterForm({
  action,
  search,
  submitLabel = 'Apply',
  children,
}: {
  action: string;
  search?: { name: string; label: string; placeholder: string; defaultValue?: string };
  submitLabel?: string;
  children?: ReactNode;
}) {
  return (
    <Form
      action={action}
      scroll={false}
      data-ux="filters"
      onChange={applyFilter}
      className="[&_select]:bg-card [&_input[type=date]]:bg-card flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&_:is(select,[role=combobox])]:pr-6.5 max-sm:[&_:is(select,[role=combobox])]:pl-3 max-sm:[&_:is(select,[role=combobox])]:tracking-tight max-sm:[&_:is(select,[role=combobox])+svg]:right-2.5 [&_input[type=date]]:w-auto"
    >
      {search && <SearchField {...search} />}
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 max-sm:w-full',
          search
            ? 'max-sm:grid max-sm:grid-cols-2 xl:ml-auto max-sm:[&_[data-slot=native-select-wrapper]]:w-full'
            : 'sm:ml-auto max-sm:[&_[data-slot=native-select-wrapper]]:min-w-36 max-sm:[&_[data-slot=native-select-wrapper]]:flex-1',
        )}
      >
        {children}
        {!search && <Pending />}
      </div>
      <button type="submit" className="sr-only">
        {submitLabel}
      </button>
    </Form>
  );
}

// Selects, checkboxes, radio buttons and dates apply at once; text boxes wait for Enter, so typing does not reload the list.
function applyFilter(event: FormEvent<HTMLFormElement>) {
  const field = event.target;
  if (
    field instanceof HTMLSelectElement ||
    (field instanceof HTMLInputElement && ['checkbox', 'radio', 'date'].includes(field.type))
  ) {
    event.currentTarget.requestSubmit();
  }
}

function SearchField({
  name,
  label,
  placeholder,
  defaultValue,
}: {
  name: string;
  label: string;
  placeholder: string;
  defaultValue?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <label className="relative min-w-44 flex-1 sm:max-xl:min-w-60 xl:max-w-80">
      <span className="sr-only">{label}</span>
      {pending ? (
        <CircleNotchIcon className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 animate-spin" />
      ) : (
        <MagnifyingGlassIcon className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
      )}
      <Input
        type="search"
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        maxLength={100}
        className="pl-8"
      />
    </label>
  );
}

function Pending() {
  const { pending } = useFormStatus();
  return (
    <CircleNotchIcon
      aria-hidden="true"
      className={pending ? 'text-muted-foreground size-4 animate-spin' : 'size-4 opacity-0 max-sm:hidden'}
    />
  );
}
