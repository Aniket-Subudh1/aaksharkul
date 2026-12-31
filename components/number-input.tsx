'use client';

import type { ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

// `or`: a word it takes in place of a number, such as AB for absent.
type Range = { min?: number; max?: number; step?: number | 'any'; or?: string };

// What is wrong with a typed number, in words that say how to put it right.
function problemOf(typed: string, { min, max, step = 1, or }: Range): string {
  const text = typed.trim();
  if (text === '' || text.toUpperCase() === or) return '';
  const word = or ? `, or ${or}` : '';
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return `Write a number, like ${max ?? Math.max(min ?? 1, 1)}${word}.`;
  const value = Number(text);
  if (min !== undefined && max !== undefined && (value < min || value > max)) {
    return `Write a number from ${min} to ${max.toLocaleString('en-IN')}${word}.`;
  }
  if (min !== undefined && value < min) return min === 0 ? 'Write 0 or more.' : `Write ${min} or more.`;
  if (max !== undefined && value > max) return `Write ${max.toLocaleString('en-IN')} or less.`;
  if (step === 'any') return '';
  if (step === 1 && !Number.isInteger(value)) return 'Write a whole number.';
  // 0.5 and 0.01 are steps; a number of steps is whole but for the rounding of fractions.
  const steps = value / step;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) {
    return step === 0.01 ? 'Use at most two decimals.' : `Write it in steps of ${step}.`;
  }
  return '';
}

// A number is typed, with its unit in the box (never the browser's spinner, which a scroll of the wheel changes). Its
// own check runs as it is typed and the form around it says what is wrong (action-form.tsx).
export function NumberInput({
  min,
  max,
  step,
  or,
  unit,
  className,
  ...input
}: Omit<ComponentProps<typeof Input>, 'type' | 'min' | 'max' | 'step' | 'ref'> & Range & { unit?: string }) {
  const check = (el: HTMLInputElement | null) => el?.setCustomValidity(problemOf(el.value, { min, max, step, or }));
  // Some phones' number keys have no minus, and none has letters.
  const letters = or !== undefined || min === undefined || min < 0;
  const box = (
    <Input
      autoComplete="off"
      autoCapitalize={or && 'characters'}
      {...input}
      inputMode={letters ? 'text' : step === undefined || step === 1 ? 'numeric' : 'decimal'}
      ref={check}
      onInput={(event) => check(event.currentTarget)}
      className={cn('tabular-nums', unit ? UNIT_ROOM[unit.length > 3 ? 'long' : 'short'] : 'w-28', className)}
    />
  );
  if (!unit) return box;
  return (
    <span className="relative block w-fit">
      {box}
      <span className="text-muted-foreground pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm">
        {unit}
      </span>
    </span>
  );
}

const UNIT_ROOM = { short: 'w-28 pr-10', long: 'w-40 pr-18' };
