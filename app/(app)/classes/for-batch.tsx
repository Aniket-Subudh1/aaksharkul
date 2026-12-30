'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CircleNotchIcon } from '@phosphor-icons/react';
import { Choice, type Option } from '@/components/choice';

// The batch a window of this page is about. Choosing one reads the page again behind the window, which stays open and
// keeps what was filled in. Until that page is here the form is still about the batch before, so it takes nothing.
export function ForBatch({ batches, batchId }: { batches: Option[]; batchId?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [reading, start] = useTransition();
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const form = place.current?.closest('[role=dialog]')?.querySelector('form');
    if (form) form.inert = reading;
  }, [reading]);
  // The box keeps what is chosen in it, and the cursor. It starts anew only when the page turns to another batch by
  // itself, as when its list is filtered by one.
  const [box, setBox] = useState({ about: batchId, holds: batchId, n: 0 });
  if (batchId !== box.about) {
    setBox({ about: batchId, holds: batchId, n: batchId === box.holds ? box.n : box.n + 1 });
  }
  function choose(batch: string) {
    setBox({ ...box, holds: batch });
    const next = new URLSearchParams(params);
    next.set('for', batch);
    start(() => router.replace(`/classes?${next}`, { scroll: false }));
  }
  return (
    <div ref={place} className="flex items-end gap-3">
      <div className="min-w-0 flex-1 sm:max-w-sm">
        <Choice
          key={box.n}
          name="for"
          label="Batch"
          options={batches}
          defaultValue={batchId}
          placeholder="Choose a batch"
          onValueChange={choose}
        />
      </div>
      <span role="status" className="text-muted-foreground flex h-9 items-center gap-2 text-sm">
        {reading && (
          <>
            <CircleNotchIcon className="size-4 animate-spin" /> Looking…
          </>
        )}
      </span>
    </div>
  );
}

// Around New class, whose form is its batch's (`about`: the `for` its page was read with). Back takes the batch out of
// the address, and the page without it has no form to show, before the window can ask about what was filled in and put
// the address back. So it shows what it showed until the page of its address is here again.
export function KeepForm({ about, children }: { about?: string; children: ReactNode }) {
  const params = useSearchParams();
  const [shown, setShown] = useState(children);
  const here = params.get('new') === 'class' && (params.get('for') ?? undefined) === about;
  if (here && shown !== children) setShown(children);
  return here ? children : shown;
}
