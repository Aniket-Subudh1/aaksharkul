import { Suspense, type ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { logout } from '../actions';
import { PageIcon } from '@/components/page-icon';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { hostSchool } from '@/lib/auth/host';
import { getViewer, lostAccess } from '@/lib/auth/session';
import { getWorkspaceName, workspacesOf } from '@/lib/data/workspaces';

export const metadata: Metadata = { title: 'Not a member' };

// M19 (J6): a workspace's link opened by someone who is not a member of it. T7b (J11, §7.12): at a workspace's address,
// someone signed in there who has been paused or taken out. T9: someone whose workspace the platform has suspended.
export default function NotAMemberPage({ searchParams }: PageProps<'/not-a-member'>) {
  return (
    <Suspense fallback={<Skeleton className="h-56 rounded-md" />}>
      <Message searchParams={searchParams} />
    </Suspense>
  );
}

async function Message({ searchParams }: { searchParams: PageProps<'/not-a-member'>['searchParams'] }) {
  await connection();
  const place = await hostSchool();
  if (place) {
    const lost = await lostAccess(place.school);
    if (!lost) redirect('/login');
    const { name } = place.school;
    return (
      <Said
        title={lost === 'paused' ? `${name} has paused your access` : `You are not in ${name} any more`}
        text={lost === 'paused' ? 'Ask them about it.' : 'Ask them if this is a mistake.'}
      >
        <form action={logout}>
          <Button type="submit" className="h-10 w-full rounded-md">
            Use another e-mail
          </Button>
        </form>
      </Said>
    );
  }
  const { w } = await searchParams;
  const viewer = typeof w === 'string' ? null : await getViewer();
  if (viewer?.suspended) {
    const others = (await workspacesOf(viewer.id)).filter((space) => space.listed);
    return (
      <Said title={`${viewer.suspended.name} is suspended`} text="Contact the platform’s support.">
        <div className="grid gap-2">
          {others.map((space) => (
            <Button key={space.id} asChild variant="outline" className="h-10 rounded-md">
              <a href={`/switch?w=${space.slug}&next=/home`}>Go to {space.name}</a>
            </Button>
          ))}
          <form action={logout}>
            <Button type="submit" variant="ghost" className="h-10 w-full rounded-md">
              Sign out
            </Button>
          </form>
        </div>
      </Said>
    );
  }
  const name = typeof w === 'string' ? await getWorkspaceName(w) : null;
  return (
    <Said
      title={name ? `You are not a member of ${name}` : 'No workspace has this address'}
      text={name ? 'Ask its owner to add you.' : 'Check the link you followed, or ask whoever sent it.'}
    >
      <Button asChild className="h-10 rounded-md">
        <Link href="/home">Open your workspace</Link>
      </Button>
    </Said>
  );
}

function Said({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="grid gap-8">
      <div className="grid justify-items-center gap-4 text-center">
        <PageIcon name="missing" className="size-16" />
        <div className="grid gap-2">
          <h1 className="font-display text-3xl leading-tight">{title}</h1>
          <p className="text-muted-foreground text-sm text-balance">{text}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
