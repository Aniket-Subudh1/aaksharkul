'use client';

import * as React from 'react';
import { cn } from '@/lib/cn';
import { Progress as ProgressPrimitive } from 'radix-ui';

// Local change from shadcn 4.21.4 (16 Dec 2026): Swaraloka's bar, saffron on a peach track (08 §5.1).

function Progress({ className, value, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn('bg-brand-soft relative h-2 w-full overflow-hidden rounded-full', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="bg-brand h-full w-full flex-1 rounded-full transition-all"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
