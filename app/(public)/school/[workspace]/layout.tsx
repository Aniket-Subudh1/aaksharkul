import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Lockup, PoweredBy } from '@/components/lockup';
import { PublicFoot } from '@/components/public-foot';
import { Button } from '@/components/ui/button';
import { getWorkspaceStore } from '@/lib/data/store-public';
import { env } from '@/lib/env';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { ReportLink } from './report-link';

// A sample, so that the build checks these pages read nothing of the request; no workspace has this address (an
// address has no underscore), and it is refused before the database is asked.
export const generateStaticParams = () => [{ workspace: '_' }];

// M21 §7.1 (UX-35): a workspace's public pages wear the workspace: its logo or building and its name, with Sign in;
// our name only as the seller and at the foot. `proxy.ts` shows these routes for the address's own `/` and `/c/…`, so
// the workspace comes from the path and the page is kept once for everyone.
export default function SchoolLayout({ children, params }: LayoutProps<'/school/[workspace]'>) {
  return (
    <div className="group/school mx-auto flex min-h-dvh w-full max-w-[80rem] flex-col gap-2.5 px-3 pt-3 pb-5 sm:gap-3.5 sm:px-6 sm:pt-4.5 sm:pb-7 lg:gap-4.5">
      <header className="surface flex h-16 items-center gap-2.5 rounded-3xl pr-3 pl-4">
        <Suspense>
          <Whose params={params} />
        </Suspense>
        <Button
          asChild
          variant="outline"
          // The checkout is for someone already signed in.
          className="ml-auto h-10 rounded-full px-4.5 text-[0.9375rem] group-has-data-checkout/school:hidden"
        >
          <Link href="/login" prefetch={false}>
            Sign in
          </Link>
        </Button>
      </header>
      <main className="flex flex-1 flex-col gap-2.5 sm:gap-3.5 lg:gap-4.5">{children}</main>
      <Suspense>
        <Foot params={params} />
      </Suspense>
    </div>
  );
}

async function Whose({ params }: Pick<LayoutProps<'/school/[workspace]'>, 'params'>) {
  const found = await getWorkspaceStore((await params).workspace, 1);
  if (!found) notFound();
  const { kind, brand } = found.workspace;
  return (
    <Link href="/" prefetch={false} className="flex min-w-0 items-center gap-2.5">
      <Lockup
        school={{ name: brand.name, kind, logo: 'key' in brand.logo ? '/api/address/logo' : null }}
        markClassName="size-9.5"
        nameClassName="truncate text-base font-bold"
      />
    </Link>
  );
}

// The seller's name is read for a real address only, so the build's sample reads no database.
async function Foot({ params }: Pick<LayoutProps<'/school/[workspace]'>, 'params'>) {
  if (!SLUG_PATTERN.test((await params).workspace)) return null;
  return (
    <PublicFoot
      origin={env().APP_URL}
      after={
        <>
          <Suspense>
            <ReportLink />
          </Suspense>
          <PoweredBy />
        </>
      }
    />
  );
}
