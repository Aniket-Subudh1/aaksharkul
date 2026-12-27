'use client';

import { usePathname } from 'next/navigation';

// M21 (STO-21, J13): at the foot of every page of a workspace's address. It carries the page it was pressed on.
export function ReportLink() {
  const pathname = usePathname();
  if (pathname === '/report') return null;
  return (
    <a
      href={`/report?page=${encodeURIComponent(pathname)}`}
      className="text-brand-ink inline-flex min-h-6 items-center font-medium whitespace-nowrap underline underline-offset-2"
    >
      Report this page
    </a>
  );
}
