import { Suspense } from 'react';
import Link from 'next/link';
import { connection } from 'next/server';
import { SignOutIcon } from '@phosphor-icons/react/ssr';
import { logout } from '@/app/(auth)/actions';
import { Lockup } from '@/components/lockup';
import { NavProgress } from '@/components/nav-progress';
import { PageSkeleton } from '@/components/page-skeleton';
import { Toaster } from '@/components/toaster';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { getViewer } from '@/lib/auth/session';
import { initials } from '@/lib/format';
import { PlatformNav, SellingNav } from './platform-nav';

// M19 T9 (J8, §7.7): the superadmin's console, outside every workspace: our name, its parts, and the way back to
// the workspaces the superadmin belongs to.
export default function PlatformLayout({ children }: LayoutProps<'/'>) {
  return (
    <Toaster>
      <div className="mx-auto grid max-w-[82rem] grid-cols-1 gap-4 px-3 py-3 md:px-[1.125rem] md:py-[1.125rem]">
        <Suspense>
          <NavProgress />
        </Suspense>
        <header className="surface flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 rounded-3xl py-2 pr-2.5 pl-5">
          <Link href="/platform" className="flex items-center gap-2.5">
            <Lockup school={null} markClassName="size-8" nameClassName="text-[1.375rem]" />
            <span className="bg-primary text-primary-foreground rounded-full px-2.5 py-0.5 text-xs font-semibold">
              Platform
            </span>
          </Link>
          <PlatformNav />
          <div className="ml-auto flex items-center gap-2">
            <Button asChild variant="outline" className="h-10 rounded-full pointer-coarse:h-11">
              <Link href="/home">My workspaces</Link>
            </Button>
            <Suspense>
              <Account />
            </Suspense>
          </div>
        </header>
        <SellingNav />
        <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
      </div>
    </Toaster>
  );
}

async function Account() {
  await connection();
  const viewer = await getViewer();
  if (!viewer) return null;
  return (
    <form action={logout} className="flex items-center gap-2 rounded-full border py-1 pr-1 pl-1.5">
      <Avatar className="size-8">
        <AvatarFallback className="bg-brand-soft text-brand-ink text-xs font-semibold">
          {initials(viewer.name)}
        </AvatarFallback>
      </Avatar>
      <span className="text-sm font-medium max-sm:sr-only">{viewer.name}</span>
      <Button type="submit" variant="ghost" size="icon" className="size-8 rounded-full" aria-label="Sign out">
        <SignOutIcon />
      </Button>
    </form>
  );
}
