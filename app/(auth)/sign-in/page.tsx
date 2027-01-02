import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { permanentRedirect, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { z } from 'zod';
import { pinSignIn, sendLearnerCode } from './actions';
import { CodeStep } from './code-step';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_INPUT, AuthHeading, AuthScreen, AuthSkeleton } from '@/components/auth-screen';
import { PageIcon } from '@/components/page-icon';
import { Input } from '@/components/ui/input';
import { workspaceUrl } from '@/lib/auth/address';
import { addressClosed, hostSchool, leadsToAddress, movedTo, requestHost } from '@/lib/auth/host';
import { codesBusy, pendingCode } from '@/lib/auth/learner-sign-in';
import { getViewer, lostAccess } from '@/lib/auth/session';
import { env } from '@/lib/env';
import { formatLate, formatTime, lateDecides } from '@/lib/format';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import { NextPath } from '@/lib/schemas/auth';

// M19 T7b (§7.10, J9, J10, J14): `/login` at a workspace's address. One thing at a time, each step an address of its
// own so Back and a reload keep the place: the e-mail (`/login`), the code (`/login?otp=<id>`), or the ID and PIN
// (`/login?id`). `next` rides along. An address nobody has, or a school that is closed, says so and nothing more.
// A link to the page, shared, says whose sign-in it is (UX-35); at an address nobody has it says no more than the page.
export async function generateMetadata(): Promise<Metadata> {
  // Whose sign-in it is, is read live and by the host asked: at the request, as the page itself is.
  await connection();
  const place = await hostSchool();
  return {
    title: 'Sign in',
    robots: { index: false, follow: false },
    ...(place && { description: `Sign in to ${place.school.name}.` }),
  };
}

const Steps = z.object({
  otp: z.string().max(40).optional().catch(undefined),
  id: z.string().max(0).optional().catch(undefined),
  handed: z.coerce.number().int().positive().optional().catch(undefined),
  // M27 (EXM-09): when its first late answer came, how many did, and whether the test counts them by itself.
  late: z.coerce.number().int().positive().optional().catch(undefined),
  answers: z.coerce.number().int().positive().max(ASSESSMENT_LIMITS.items).optional().catch(undefined),
  counts: z.string().max(0).optional().catch(undefined),
  next: NextPath.optional().catch(undefined),
});

export default function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  return (
    <Suspense fallback={<AuthSkeleton />}>
      <SignIn searchParams={searchParams} />
    </Suspense>
  );
}

// "Asha's Physics Classes" is Asha's: "Learn with Asha." Any other name: "Learn with us."
const host = (name: string) => /^(\p{L}+)['’]s\s/u.exec(name)?.[1] ?? 'us';

async function SignIn({ searchParams }: { searchParams: PageProps<'/sign-in'>['searchParams'] }) {
  await connection();
  const place = await hostSchool();
  if (!place) {
    // M20 (SMP-11): every page of an address nobody has comes here (`next` names it); an address changed in the last
    // 90 days sends it on to the same page at the new one.
    const typed = await requestHost();
    const moved = typed?.kind.at === 'address' ? await movedTo(typed.kind.slug, new Date()) : null;
    if (moved) permanentRedirect(workspaceUrl(moved, Steps.parse(await searchParams).next ?? '/login'));
    // M25 (SIT-03): a domain whose workspace no longer has the add-on leads to that workspace's address.
    const address = await leadsToAddress();
    if (address) permanentRedirect(workspaceUrl({ slug: address }, '/login'));
    return <NotInUse />;
  }
  const { school } = place;
  // M25 (SIT-03): the address leads to the workspace's own domain while one is connected, with the step of signing in
  // and the page asked for: a code's e-mail sent before the domain was connected still ends at its box.
  if (school.domain && school.domain !== place.host) {
    const asked = Steps.parse(await searchParams);
    const step = new URLSearchParams(
      Object.entries(asked).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]])),
    );
    permanentRedirect(workspaceUrl(school, step.size > 0 ? `/login?${step}` : '/login'));
  }
  if (await lostAccess(school)) redirect('/not-a-member');
  const { otp, id, handed, late, answers, counts, next } = Steps.parse(await searchParams);
  if (await getViewer()) redirect(next ?? '/home');
  const keep = (step: string) => `/login${step}${next ? `${step ? '&' : '?'}next=${encodeURIComponent(next)}` : ''}`;
  const pending = otp ? await pendingCode(school, otp) : null;
  return (
    <AuthScreen school={school} words={['Learn with', `${host(school.name)}.`]}>
      {handed && (
        <p className="bg-brand-soft rounded-xl px-4 py-3 text-sm leading-relaxed">
          Your answers are in, at {formatTime(new Date(handed))}.{' '}
          {late &&
            answers &&
            `${formatLate({ at: late, answers }, handed)} ${lateDecides(counts !== undefined, answers)} `}
          You are signed out of this computer.
        </p>
      )}
      {pending ? (
        <CodeStep
          otpId={pending.otpId}
          email={pending.email}
          sentAt={pending.sentAt.getTime()}
          busy={await codesBusy(school)}
          next={next ?? null}
        />
      ) : id !== undefined ? (
        <>
          <AuthHeading title="Sign in with your ID">
            Your ID and PIN are on the slip {school.name} gave you.
          </AuthHeading>
          <ActionForm action={pinSignIn} submitLabel="Sign in" fullWidth>
            {next && <input type="hidden" name="next" value={next} />}
            <Field name="loginId" label="ID">
              <Input
                name="loginId"
                autoCapitalize="characters"
                autoComplete="username"
                spellCheck={false}
                required
                maxLength={40}
                className={`${AUTH_INPUT} uppercase`}
              />
            </Field>
            <Field name="pin" label="PIN">
              <Input
                name="pin"
                type="password"
                inputMode="numeric"
                autoComplete="current-password"
                pattern="\d{3} ?\d{3}"
                title="Write the six digits of your PIN."
                maxLength={7}
                required
                className={AUTH_INPUT}
              />
            </Field>
            <Shared />
          </ActionForm>
          <p className="text-muted-foreground text-center text-sm">
            Have an e-mail?{' '}
            <Link href={keep('')} className="text-foreground font-medium underline underline-offset-4">
              Sign in with a code
            </Link>
          </p>
        </>
      ) : (
        <>
          <AuthHeading title={`Sign in to ${school.name}`}>
            {otp
              ? 'That code has expired. Type your e-mail to get a new one.'
              : 'We will send a 6-digit code to your e-mail. No password needed.'}
          </AuthHeading>
          <ActionForm action={sendLearnerCode} submitLabel="Send me a code" fullWidth>
            {next && <input type="hidden" name="next" value={next} />}
            <Field name="email" label="E-mail">
              <Input
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                required
                className={AUTH_INPUT}
              />
            </Field>
            <Shared hint />
          </ActionForm>
          <p className="text-muted-foreground text-center text-sm">
            No e-mail?{' '}
            <Link href={keep('?id')} className="text-foreground font-medium underline underline-offset-4">
              I have an ID and a PIN
            </Link>
          </p>
        </>
      )}
    </AuthScreen>
  );
}

// J9: on a shared computer the session ends with the browser, and at hand-in.
function Shared({ hint = false }: { hint?: boolean }) {
  return (
    <label className="flex items-start gap-2.5 text-sm leading-relaxed">
      <input type="checkbox" name="shared" value="true" className="accent-foreground mt-0.5 size-4.5 shrink-0" />
      <span>
        <b className="font-semibold">This is a shared computer</b>
        {hint && (
          <>
            <br />
            <span className="text-muted-foreground">You will be signed out when you close the browser.</span>
          </>
        )}
      </span>
    </label>
  );
}

// J14: neither message names the workspace.
async function NotInUse() {
  const place = await requestHost();
  const closed = place?.kind.at === 'address' && (await addressClosed(place.kind.slug));
  const mail = /<([^>]+)>/.exec(env().MAIL_FROM)?.[1] ?? env().MAIL_FROM;
  return (
    <div className="grid justify-items-center gap-4 text-center">
      <PageIcon name="missing" className="size-16" />
      <div className="grid gap-2">
        <h1 className="font-display text-3xl leading-tight">
          {closed ? 'This school is closed for now' : 'This address is not in use'}
        </h1>
        <p className="text-muted-foreground text-sm text-balance">
          {closed
            ? `If you study here, write to ${mail}.`
            : 'If you were given this link, ask whoever sent it for the right one.'}
        </p>
      </div>
    </div>
  );
}
