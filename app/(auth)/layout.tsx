import { Suspense } from 'react';
import { connection } from 'next/server';
import { BrandMark } from '@/components/brand-mark';
import { Lockup, PoweredBy } from '@/components/lockup';
import { hostSchool } from '@/lib/auth/host';
import { BRAND } from '@/lib/schemas/common';

// The sign-in screens (saffron and white, 16 Dec 2026): the lockup along the top of the page and the form in one
// card, as the app's cards. Signing in and up fill the screen instead: `AuthScreen` carries `data-wide`. M19 T8: at a
// workspace's address its building and name, and "Powered by Aaksharkul" at the foot, as on its sign-in (T7b).
export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="group/auth flex min-h-dvh flex-col">
      <header className="flex min-h-18 items-center gap-3 px-5 py-4 group-has-data-wide/auth:hidden sm:px-10">
        <Suspense>
          <Whose />
        </Suspense>
      </header>
      <main className="motion-safe:animate-in motion-safe:fade-in-0 mx-auto flex w-full max-w-[27rem] flex-1 flex-col justify-center px-5 py-10 has-data-wide:max-w-none has-data-wide:p-0 motion-safe:duration-700">
        <div className="surface p-6 has-data-wide:rounded-none has-data-wide:p-0 has-data-wide:ring-0 sm:p-8">
          {children}
        </div>
      </main>
      <footer className="text-muted-foreground min-h-10 px-5 pb-6 text-center text-xs group-has-data-wide/auth:hidden">
        <Suspense>
          <Foot />
        </Suspense>
      </footer>
    </div>
  );
}

async function Whose() {
  await connection();
  const place = await hostSchool();
  if (place) return <Lockup school={place.school} nameClassName="text-lg" />;
  return (
    <>
      <BrandMark priority className="size-10" />
      <span className="grid gap-1 leading-none">
        <span className="font-wordmark pt-1 text-[1.375rem] font-semibold tracking-[-0.01em]">{BRAND.product}</span>
        <span className="text-muted-foreground text-xs">
          <span lang="hi" className="font-wordmark font-medium">
            अक्षरकुल
          </span>{' '}
          · Learning Management System
        </span>
      </span>
    </>
  );
}

async function Foot() {
  await connection();
  const place = await hostSchool();
  // M25 (SIT-06): a workspace with the add-on shows under its own name alone.
  if (place) return place.school.ownName ? null : <PoweredBy />;
  return (
    <>
      © {BRAND.legal} · Page icons adapted from{' '}
      <a href="https://www.figma.com/community/file/1166831539721848736" className="underline-offset-2 hover:underline">
        Solar by 480 Design
      </a>
      ,{' '}
      <a href="https://creativecommons.org/licenses/by/4.0/" className="underline-offset-2 hover:underline">
        CC BY 4.0
      </a>
    </>
  );
}
