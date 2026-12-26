'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';

// M18b (SPD-02): a button that opens a pop-up its own page already holds, closed. It is a link to the pop-up's address
// (`?new=…`), so it can be opened in another tab and found again by the cursor; a plain click puts that address in the
// browser's history itself, which the router follows without asking the server, and `FormDialog` opens on it.
export function NewLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, 'href' | 'onNavigate'> & { href: string }) {
  return (
    <Link
      {...props}
      href={href}
      scroll={false}
      prefetch={false}
      onNavigate={(event) => {
        event.preventDefault();
        window.history.pushState(null, '', href);
      }}
    />
  );
}
