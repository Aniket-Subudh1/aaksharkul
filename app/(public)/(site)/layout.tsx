import { Suspense } from 'react';
import Link from 'next/link';
import { connection } from 'next/server';
import { Lockup } from '@/components/lockup';
import { PublicFoot } from '@/components/public-foot';
import { SiteNav } from './site-nav';

// M21 §7.1: the main site's public pages (the marketplace, the legal pages, the page that takes a payment). The same
// for everyone: nothing here reads a cookie. The foot names the seller from the platform's settings, read when the
// page is asked for (and kept between askings), never while the app is built: a build reads no database.
export default function SiteLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[80rem] flex-col gap-2.5 px-3 pt-3 pb-5 sm:gap-3.5 sm:px-6 sm:pt-4.5 sm:pb-7 lg:gap-4.5">
      <header className="surface flex h-16 items-center gap-2 rounded-3xl pr-3 pl-5">
        <Link href="/explore" className="mr-5 inline-flex items-center gap-2.5">
          <Lockup school={null} markClassName="size-8" nameClassName="text-[1.3125rem]" />
        </Link>
        {/* It reads the address to mark the current place, which a page with a parameter knows only when asked for. */}
        <Suspense>
          <SiteNav />
        </Suspense>
      </header>
      <main className="flex flex-1 flex-col gap-2.5 sm:gap-3.5 lg:gap-4.5">{children}</main>
      <Suspense>
        <Foot />
      </Suspense>
    </div>
  );
}

async function Foot() {
  await connection();
  return <PublicFoot withAddress />;
}
