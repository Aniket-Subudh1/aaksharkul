'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ListIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const PARTS = [
  { href: '/explore', label: 'Explore' },
  { href: '/learning', label: 'My learning' },
] as const;
const TEACH = { href: '/signup', label: 'Teach on Aaksharkul' };

// The main site's public header: its two places and the way in for teachers. On a phone they fold into one menu.
export function SiteNav() {
  const pathname = usePathname();
  return (
    <>
      <nav aria-label="Site" className="mr-auto flex items-center gap-1.5 max-md:hidden">
        {PARTS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? 'page' : undefined}
            className="hover:bg-accent aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-ink flex h-10 items-center rounded-xl px-4 text-[0.9375rem] font-medium aria-[current=page]:font-semibold"
          >
            {label}
          </Link>
        ))}
      </nav>
      <Button asChild variant="outline" className="h-10 rounded-full px-4.5 text-[0.9375rem] max-md:hidden">
        <Link href={TEACH.href}>{TEACH.label}</Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-lg"
            aria-label="Open the menu"
            className="ml-auto size-11 rounded-full md:hidden"
          >
            <ListIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {[...PARTS, TEACH].map(({ href, label }) => (
            <DropdownMenuItem key={href} asChild className="min-h-11 text-[0.9375rem]">
              <Link href={href} aria-current={pathname === href ? 'page' : undefined}>
                {label}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
