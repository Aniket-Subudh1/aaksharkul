'use client';

import { usePathname } from 'next/navigation';
import { IntentLink } from '@/components/intent-link';

const PARTS = [
  { href: '/platform', label: 'Overview' },
  { href: '/platform/workspaces', label: 'Workspaces' },
  { href: '/platform/health', label: 'Health' },
] as const;

// The console's three parts, in its top bar (the look approved on 17 Dec 2026).
export function PlatformNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Platform" className="flex gap-1.5 overflow-x-auto max-md:order-last max-md:w-full">
      {PARTS.map(({ href, label }) => (
        <IntentLink
          key={href}
          href={href}
          aria-current={pathname === href ? 'page' : undefined}
          className="hover:bg-accent aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-ink flex h-10 shrink-0 items-center rounded-xl px-4 text-[0.9375rem] font-medium aria-[current=page]:font-semibold pointer-coarse:h-11"
        >
          {label}
        </IntentLink>
      ))}
    </nav>
  );
}
