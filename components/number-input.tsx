'use client';

import type { ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

type Range = { min?: number; max?: number; step?: number | 'any' };

// What is wrong with a typed number, in words that say how to put it right.
function problemOf(typed: string, { min, max, step = 1 }: Range): string {
  const text = typed.trim();
  if (text === '') return '';
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return `Write a number, like ${max ?? Math.max(min ?? 1, 1)}.`;
  const value = Number(text);
  if (min !== undefined && max !== undefined && (value < min || value > max)) {
    return `Write a number from ${min} to ${max.toLocaleString('en-IN')}.`;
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
  unit,
  className,
  ...input
}: Omit<ComponentProps<typeof Input>, 'type' | 'min' | 'max' | 'step' | 'ref'> & Range & { unit?: string }) {
  const box = (
    <Input
      autoComplete="off"
      {...input}
      // Some phones' number keys have no minus.
      inputMode={min === undefined || min < 0 ? 'text' : step === undefined || step === 1 ? 'numeric' : 'decimal'}
      ref={(el) => el?.setCustomValidity(problemOf(el.value, { min, max, step }))}
      onInput={(event) =>
        event.currentTarget.setCustomValidity(problemOf(event.currentTarget.value, { min, max, step }))
      }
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
