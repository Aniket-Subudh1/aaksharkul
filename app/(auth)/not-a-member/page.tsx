import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getWorkspaceName } from '@/lib/data/workspaces';

export const metadata: Metadata = { title: 'Not a member' };

// M19 (J6): a workspace's link opened by someone who is not a member of it.
export default function NotAMemberPage({ searchParams }: PageProps<'/not-a-member'>) {
  return (
    <div className="grid gap-8">
      <Suspense fallback={<Skeleton className="h-40 rounded-md" />}>
        <Message searchParams={searchParams} />
      </Suspense>
      <Button asChild className="h-10 rounded-md">
        <Link href="/home">Open your workspace</Link>
      </Button>
    </div>
  );
}

async function Message({ searchParams }: { searchParams: PageProps<'/not-a-member'>['searchParams'] }) {
  await connection();
  const { w } = await searchParams;
  const name = typeof w === 'string' ? await getWorkspaceName(w) : null;
  return (
    <div className="grid justify-items-center gap-4 text-center">
      <PageIcon name="missing" className="size-16" />
      <div className="grid gap-2">
        <h1 className="font-display text-3xl leading-tight">
          {name ? `You are not a member of ${name}` : 'No workspace has this address'}
        </h1>
        <p className="text-muted-foreground text-sm text-balance">
          {name ? 'Ask its owner to add you.' : 'Check the link you followed, or ask whoever sent it.'}
        </p>
      </div>
    </div>
  );
}
