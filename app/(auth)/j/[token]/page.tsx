import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { WarningCircleIcon } from '@phosphor-icons/react/ssr';
import { JoinByEmail, JoinNow } from './join-form';
import { Lockup, PoweredBy } from '@/components/lockup';
import { Button } from '@/components/ui/button';
import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool } from '@/lib/auth/host';
import { getJoinLanding, JOIN_CLOSED, type JoinLanding } from '@/lib/data/join';
import { JoinCourse } from '@/lib/schemas/course';

export const metadata: Metadata = { title: 'Join a course', robots: { index: false, follow: false } };

export default function JoinPage({ params }: PageProps<'/j/[token]'>) {
  return (
    <Suspense fallback={<p className="text-muted-foreground text-center text-sm">Opening the course…</p>}>
      <Landing params={params} />
    </Suspense>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));
const about = (sec: number) =>
  sec < 3600 ? `about ${minutes(sec)} min` : `about ${plural(Math.round(sec / 3600), 'hour')}`;

// What a course's join link opens (approved 18 Dec 2026), signed in or out, at its workspace's address: whose course it
// is, how long, its first steps and one way in. Never who else is in it.
async function Landing({ params }: { params: PageProps<'/j/[token]'>['params'] }) {
  await connection();
  const { token } = await params;
  if (!JoinCourse.safeParse({ token }).success) notFound();
  const landing = await getJoinLanding(token);
  // Students sign in at the address alone: a link opened on the main site, or at an address since changed, goes there.
  const place = await hostSchool();
  if (place?.school.id !== landing.workspaceId) redirect(workspaceUrl(landing, `/j/${token}`));
  // M21: a course sold for money opens on the page that sells it; whoever has it already goes on as before.
  if (landing.sold && !landing.enrolled) redirect(landing.sold);
  const { title, teachers, lessons, quizzes, videoSec, first } = landing.course;
  const more = lessons + quizzes - first.length;
  return (
    <div data-wide className="bg-background flex min-h-dvh flex-col">
      <header className="flex items-center gap-3 px-5 py-4 sm:px-10">
        <Lockup school={place.school} markClassName="size-9" nameClassName="text-base" />
      </header>
      <div className="grid flex-1 content-start justify-items-center gap-7 px-5 pt-8 pb-12 text-center sm:pt-14">
        <div className="grid max-w-3xl justify-items-center gap-3.5">
          {teachers.length > 0 && (
            <p className="bg-brand-soft text-brand-ink rounded-full px-3 py-1 text-[0.8125rem] font-semibold">
              A course by {teachers.join(', ')}
            </p>
          )}
          <h1 className="font-display text-4xl leading-[1.08] text-balance sm:text-[3.5rem]">{title}</h1>
          <p className="text-muted-foreground">
            {[
              lessons > 0 && plural(lessons, 'lesson'),
              quizzes > 0 && (quizzes === 1 ? '1 quiz' : `${quizzes} quizzes`),
              videoSec > 0 && about(videoSec),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <Way landing={landing} token={token} />
        {first.length > 0 && (
          <section className="surface w-full max-w-[32.5rem] p-4.5 text-left">
            <h2 className="text-[0.9375rem] font-semibold">The first lessons</h2>
            <ol>
              {first.map((step, i) => (
                <li key={i} className="flex items-center gap-3 py-2.5 text-[0.9375rem] not-last:border-b">
                  <span className="text-muted-foreground ring-border grid size-7.5 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums ring-1">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">{step.title}</span>
                  <span className="text-muted-foreground shrink-0 text-sm">
                    {step.durationSec
                      ? `${minutes(step.durationSec)} min`
                      : step.questions
                        ? plural(step.questions, 'question')
                        : null}
                  </span>
                </li>
              ))}
            </ol>
            {more > 0 && <p className="text-muted-foreground pt-1 text-sm">and {more} more</p>}
          </section>
        )}
      </div>
      {!place?.school.ownName && (
        <footer className="pb-6 text-center">
          <PoweredBy />
        </footer>
      )}
    </div>
  );
}

function Way({ landing, token }: { landing: JoinLanding; token: string }) {
  if (landing.enrolled) {
    return (
      <Button asChild className="h-12 px-10">
        <Link href={`/courses/${landing.offeringId}`}>Open course</Link>
      </Button>
    );
  }
  if (landing.state !== 'open') {
    return (
      <p className="bg-muted flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm">
        <WarningCircleIcon className="text-warning size-4.5 shrink-0" weight="fill" />
        {JOIN_CLOSED[landing.state]}
      </p>
    );
  }
  if (landing.signedIn) return <JoinNow token={token} />;
  return (
    <div className="grid w-full justify-items-center gap-3">
      <JoinByEmail token={token} />
      <p className="text-muted-foreground text-sm">
        No e-mail?{' '}
        <Link
          href={`/login?id&next=${encodeURIComponent(`/j/${token}`)}`}
          className="text-foreground font-medium underline underline-offset-4"
        >
          I have an ID and a PIN
        </Link>
      </p>
    </div>
  );
}
