'use client';

import { useId } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

const ORDERS = [
  ['newest', 'Newest'],
  ['rated', 'Highest rated'],
] as const;

// How the marketplace is ordered: two radio buttons that take effect when chosen (UX-15, UX-16), keeping what was
// searched for and going back to the first page.
export function OrderChoice({ order }: { order: 'newest' | 'rated' }) {
  const router = useRouter();
  const search = useSearchParams();
  const id = useId();
  return (
    <fieldset data-ux="filters" className="flex items-center gap-x-4 gap-y-1">
      <legend className="text-muted-foreground float-left mr-3.5 text-sm max-sm:sr-only">Order</legend>
      <RadioGroup
        value={order}
        onValueChange={(next) => {
          const params = new URLSearchParams(search);
          params.delete('page');
          if (next === 'newest') params.delete('order');
          else params.set('order', next);
          router.push(params.size ? `/explore?${params}` : '/explore', { scroll: false });
        }}
        className="flex gap-4"
      >
        {ORDERS.map(([value, label]) => (
          <label
            key={value}
            htmlFor={`${id}-${value}`}
            className="flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium"
          >
            <RadioGroupItem id={`${id}-${value}`} value={value} />
            {label}
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
