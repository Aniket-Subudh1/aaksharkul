import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { keepWorkspace } from './actions';
import { ActionForm } from '@/components/action-form';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { pendingKeep } from '@/lib/auth/keep';
import { formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Keep your workspace', robots: { index: false }, referrer: 'no-referrer' };

// M19 T9 (WSP-18, J8 step 5): opened from the owner's e-mail about a transfer they did not ask for. No sign-in: they may
// have lost their password, which is why we were asked.
export default function KeepPage({ searchParams }: PageProps<'/keep'>) {
  return (
    <Suspense fallback={<Skeleton className="h-56 rounded-md" />}>
      <Keep searchParams={searchParams} />
    </Suspense>
  );
}

async function Keep({ searchParams }: { searchParams: PageProps<'/keep'>['searchParams'] }) {
  await connection();
  const { token } = await searchParams;
  const keep = typeof token === 'string' ? await pendingKeep(token) : null;
  return (
    <div className="grid gap-8">
      <div className="grid justify-items-center gap-4 text-center">
        <PageIcon name={keep ? 'warning' : 'missing'} className="size-16" />
        <div className="grid gap-2">
          <h1 className="font-display text-3xl leading-tight">
            {keep ? 'Keep your workspace?' : 'There is nothing to stop'}
          </h1>
          <p className="text-muted-foreground text-sm text-balance">
            {keep
              ? `We were asked to pass ${keep.name} to ${keep.to} on ${formatDate(keep.readyAt)}. Keep it, and nothing changes.`
              : 'This link was used already, or the transfer was stopped or completed.'}
          </p>
        </div>
      </div>
      {keep && typeof token === 'string' && (
        <ActionForm action={keepWorkspace} submitLabel="Keep my workspace" fullWidth replaceOnSuccess>
          <input type="hidden" name="token" value={token} />
        </ActionForm>
      )}
      <Button asChild variant="outline" className="h-10 rounded-md">
        <Link href="/login">Sign in</Link>
      </Button>
    </div>
  );
}
