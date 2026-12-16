'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

// M18 (08 §1 rule 6): a click between pages keeps the current screen until the next is ready, so a slow one needs a
// sign that it was taken. A thin bar at the top appears once a click on an in-app link has waited 150 ms, and goes when
// the address changes (or after ten seconds, for a click that led back to the same address).
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [waiting, setWaiting] = useState<string | null>(null);
  const here = `${pathname}?${search}`;

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.hasAttribute('download')) return;
      const to = new URL(link.href, window.location.href);
      const from = window.location;
      if (to.origin !== from.origin || (to.pathname === from.pathname && to.search === from.search)) return;
      setWaiting(`${from.pathname}?${from.search.replace(/^\?/, '')}`);
    };
    // In the capture phase: `Link` prevents the click's default to navigate in place, so a later listener cannot tell
    // a navigation from a click that something cancelled.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    if (waiting === null) return;
    const timer = window.setTimeout(() => setWaiting(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  // Shown only while the address is still the one the click was made on.
  if (waiting !== here) return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading the page"
      className="bg-brand motion-safe:animate-in motion-safe:fade-in-0 fill-mode-[backwards] fixed inset-x-0 top-0 z-50 h-0.5 [animation-delay:150ms] motion-safe:duration-200 print:hidden"
    />
  );
}
