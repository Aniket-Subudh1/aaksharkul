import { Suspense } from 'react';
import Link from 'next/link';
import { connection } from 'next/server';
import { Lockup, PoweredBy } from '@/components/lockup';
import { PublicFoot } from '@/components/public-foot';
import { Button } from '@/components/ui/button';
import { getPublishedSite } from '@/lib/data/sites';
import { getWorkspaceStore } from '@/lib/data/store-public';
import { normalizeHost } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { ReportLink } from './report-link';

// M21 §7.1 (UX-35): a workspace's public pages wear the workspace: its logo or building and its name, with Sign in;
// our name only as the seller and at the foot. `proxy.ts` shows these routes for the address's own `/` and `/c/…`, so
// the workspace comes from the path. A page is put together for each visit from reads that are kept (`'use cache'`):
// that costs a fifth of having Next keep the finished page, which it does for a hundred or so before it starts over.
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

// Whose pages these are: a workspace that sells, or (M25) one that has published a landing page, which has the add-on
// and so shows under its own name alone.
async function wearer(at: string) {
  const store = await getWorkspaceStore(at, 1);
  if (store) return store.workspace;
  const site = await getPublishedSite(at);
  return site && { ...site.workspace, ownName: true };
}

async function Whose({ params }: Pick<LayoutProps<'/school/[workspace]'>, 'params'>) {
  await connection();
  const workspace = await wearer((await params).workspace);
  // A workspace with no public page has none to wear its name: the page itself sends its visitor to the sign-in, or
  // says there is nothing here. Not found, said here, would win over that.
  if (!workspace) return null;
  const { kind, brand } = workspace;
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

// The seller's name is read for a real address or domain only, so the build's sample reads no database.
async function Foot({ params }: Pick<LayoutProps<'/school/[workspace]'>, 'params'>) {
  await connection();
  const at = (await params).workspace;
  if (!SLUG_PATTERN.test(at) && normalizeHost(at) !== at) return null;
  const workspace = await wearer(at);
  return (
    <PublicFoot
      origin={env().APP_URL}
      after={
        <>
          <Suspense>
            <ReportLink />
          </Suspense>
          {!workspace?.ownName && <PoweredBy />}
        </>
      }
    />
  );
}
