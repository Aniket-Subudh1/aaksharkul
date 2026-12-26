'use client';

import { useState } from 'react';
import { Field } from '@/components/action-form';
import { Input } from '@/components/ui/input';
import { istLocal } from '@/lib/domain/time';

const HOUR_MS = 3_600_000;

// When a new assessment opens and closes: the next whole hour, and an hour later for a timed one or a week later for
// work done at home. Worked out in the browser when the pop-up opens (M18b): the pop-up is on its page from the start,
// and a page left open for a day must not offer yesterday's hour.
export function WindowFields({ timed }: { timed: boolean }) {
  const [opens] = useState(() => Math.ceil(Date.now() / HOUR_MS) * HOUR_MS);
  const closes = opens + (timed ? HOUR_MS : 7 * 24 * HOUR_MS);
  return (
    <div role="group" aria-label="When it is open" className="grid gap-5 sm:grid-cols-2">
      <Field name="opensAt" label="Opens">
        <Input
          name="opensAt"
          type="datetime-local"
          required
          defaultValue={istLocal(new Date(opens))}
          suppressHydrationWarning
        />
      </Field>
      <Field name="closesAt" label="Closes">
        <Input
          name="closesAt"
          type="datetime-local"
          required
          defaultValue={istLocal(new Date(closes))}
          suppressHydrationWarning
        />
      </Field>
    </div>
  );
}
