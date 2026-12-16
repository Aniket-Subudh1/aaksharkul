'use client';

import { useState, type ComponentProps } from 'react';
import Link from 'next/link';

// M18: a link that loads its page ahead of the click once the pointer, the keyboard or a finger reaches it. Until then
// it prefetches only the route's shared shell, which is static; after, the page's content too, so the click shows the
// page with no skeleton (a skeleton, once shown, stays 300 ms). One request per link a user reaches for, not one per
// link on screen. The handlers a parent passes down (a tooltip's, through `asChild`) still run.
export function IntentLink({
  onPointerEnter,
  onFocus,
  onTouchStart,
  ...props
}: Omit<ComponentProps<typeof Link>, 'prefetch'>) {
  const [intent, setIntent] = useState(false);
  return (
    <Link
      {...props}
      prefetch={intent ? true : 'auto'}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        setIntent(true);
      }}
      onFocus={(event) => {
        onFocus?.(event);
        setIntent(true);
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        setIntent(true);
      }}
    />
  );
}
