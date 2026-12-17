import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { confirmMove } from './actions';
import { ActionForm } from '@/components/action-form';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { hostSchool } from '@/lib/auth/host';
import { pendingMove } from '@/lib/auth/move';

export const metadata: Metadata = { title: 'Your new e-mail', robots: { index: false }, referrer: 'no-referrer' };

// M19 T8 (WSP-17, §8.11): opened from the e-mail sent to a student's new address, at the workspace's address.
export default function MovePage({ searchParams }: PageProps<'/move'>) {
  return (
    <Suspense fallback={<Skeleton className="h-56 rounded-md" />}>
      <Move searchParams={searchParams} />
    </Suspense>
  );
}

async function Move({ searchParams }: { searchParams: PageProps<'/move'>['searchParams'] }) {
  await connection();
  const [place, { token }] = await Promise.all([hostSchool(), searchParams]);
  if (!place) notFound();
  const { name } = place.school;
  const move = typeof token === 'string' ? await pendingMove(place.school, token) : null;
  return (
    <div className="grid gap-8">
      <div className="grid justify-items-center gap-4 text-center">
        <PageIcon name={move ? 'signin' : 'missing'} className="size-16" />
        <div className="grid gap-2">
          <h1 className="font-display text-3xl leading-tight">
            {move ? 'Use this e-mail from now on?' : 'This link no longer works'}
          </h1>
          <p className="text-muted-foreground text-sm text-balance">
            {move
              ? `${name} asks to move ${move.name} to ${move.email}. You keep your courses, tests and results there, and sign in with this e-mail.`
              : `It was used, has expired, or ${name} sent a newer one. Ask them if you still need it.`}
          </p>
        </div>
      </div>
      {move && typeof token === 'string' && (
        <ActionForm action={confirmMove} submitLabel="Use this e-mail" fullWidth replaceOnSuccess>
          <input type="hidden" name="token" value={token} />
        </ActionForm>
      )}
      <Button asChild variant="outline" className="h-10 rounded-md">
        <Link href="/login">Sign in</Link>
      </Button>
    </div>
  );
}
