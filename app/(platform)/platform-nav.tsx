'use client';

import { usePathname } from 'next/navigation';
import { IntentLink } from '@/components/intent-link';
import { TabNav } from '@/components/tab-nav';

// M21 §7.4: the four parts of Selling, each a page of its own.
const SELLING = [
  { href: '/platform/orders', label: 'Orders' },
  { href: '/platform/payouts', label: 'Payouts' },
  { href: '/platform/complaints', label: 'Complaints' },
  { href: '/platform/selling', label: 'Settings' },
];
const PARTS = [
  { href: '/platform', label: 'Overview', under: [] },
  { href: '/platform/workspaces', label: 'Workspaces', under: [] },
  { href: '/platform/orders', label: 'Selling', under: SELLING.map((part) => part.href) },
  { href: '/platform/health', label: 'Health', under: [] },
];

// The console's parts, in its top bar (the look approved on 17 Dec 2026; Selling, 27 Dec 2026).
export function PlatformNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Platform" className="flex gap-1.5 overflow-x-auto max-md:order-last max-md:w-full">
      {PARTS.map(({ href, label, under }) => (
        <IntentLink
          key={href}
          href={href}
          aria-current={pathname === href || under.includes(pathname) ? 'page' : undefined}
          className="hover:bg-accent aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-ink flex h-10 shrink-0 items-center rounded-xl px-4 text-[0.9375rem] font-medium aria-[current=page]:font-semibold pointer-coarse:h-11"
        >
          {label}
        </IntentLink>
      ))}
    </nav>
  );
}

// Under the bar, on a page of Selling only: its four parts as tabs.
export function SellingNav() {
  const pathname = usePathname();
  return SELLING.some((part) => part.href === pathname) ? <TabNav tabs={SELLING} /> : null;
}
