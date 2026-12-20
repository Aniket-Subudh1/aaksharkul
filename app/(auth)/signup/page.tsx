import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { z } from 'zod';
import { confirmSignup, createWorkspace, resendSignupCode, startSignup } from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_ART, AUTH_INPUT, AuthHeading, AuthScreen, AuthSkeleton } from '@/components/auth-screen';
import { PasswordInput } from '@/components/password-input';
import { SchoolArt } from '@/components/school-art';
import { NamedSchool, SchoolNaming, UsesChoice, WorkspaceNameInput } from '@/components/school-board';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getViewer } from '@/lib/auth/session';
import { getPendingSignup } from '@/lib/data/users';
import { NextPath } from '@/lib/schemas/auth';
import { objectId } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Create your account' };

// M19 (WSP-01, J1): three steps on one page, each a short form (a UX-01 exception): the account, the code e-mailed to
// confirm the address, the workspace's name. `next` is kept through them and skips the last. Beside the form a school is
// built, a stage a step (17 Dec 2026): the plot, the walls, then the school with the name typed on its board.
const Search = z.object({
  otp: objectId.optional().catch(undefined),
  step: z.literal('workspace').optional().catch(undefined),
  next: NextPath.optional().catch(undefined),
});

const withNext = (path: string, next?: string) => (next ? `${path}?next=${encodeURIComponent(next)}` : path);

export default function SignupPage({ searchParams }: PageProps<'/signup'>) {
  return (
    <Suspense fallback={<AuthSkeleton />}>
      <Signup searchParams={searchParams} />
    </Suspense>
  );
}

// With `next` there is no third step.
function Progress({ step, next }: { step: 1 | 2 | 3; next?: string }) {
  const of = next ? 2 : 3;
  return (
    <p className="text-muted-foreground flex items-center gap-3 text-[0.8125rem]">
      <span aria-hidden="true" className="flex gap-1.5">
        {Array.from({ length: of }, (_, i) => (
          <span key={i} className={`h-[5px] w-9 rounded-full ${i < step ? 'bg-brand' : 'bg-border'}`} />
        ))}
      </span>
      Step {step} of {of}
    </p>
  );
}

async function Signup({ searchParams }: { searchParams: PageProps<'/signup'>['searchParams'] }) {
  await connection();
  const { otp, step, next } = Search.parse(await searchParams);
  if (step === 'workspace') return <NameWorkspace />;
  if (otp) return <ConfirmCode otpId={otp} next={next} />;
  return <Account next={next} />;
}

const plot = <SchoolArt scene="plot" {...AUTH_ART} />;

function Account({ next }: { next?: string }) {
  return (
    <AuthScreen top={<Progress step={1} next={next} />} art={plot} words={['Start with', 'an empty page.']}>
      <AuthHeading title="Create your account" />
      <ActionForm action={startSignup} submitLabel="Create account" fullWidth>
        {next && <input type="hidden" name="next" value={next} />}
        <Field name="name" label="Your name">
          <Input name="name" autoComplete="name" required maxLength={120} className={AUTH_INPUT} />
        </Field>
        <Field name="email" label="E-mail">
          <Input
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            placeholder="name@example.com"
            required
            className={AUTH_INPUT}
          />
        </Field>
        <Field name="password" label="Password" hint="At least 10 characters.">
          <PasswordInput
            name="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
            className={AUTH_INPUT}
          />
        </Field>
      </ActionForm>
      <p className="text-muted-foreground text-center text-sm">
        Already have an account?{' '}
        <Link href={withNext('/login', next)} className="text-foreground font-medium underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </AuthScreen>
  );
}

async function ConfirmCode({ otpId, next }: { otpId: string; next?: string }) {
  const pending = await getPendingSignup(otpId);
  if (!pending) {
    return (
      <AuthScreen top={<Progress step={1} next={next} />} art={plot} words={['Start with', 'an empty page.']}>
        <AuthHeading title="This sign-up has expired">Fill in the form again to get a new code.</AuthHeading>
        <Button asChild className="h-11 rounded-xl">
          <Link href={withNext('/signup', next)}>Start again</Link>
        </Button>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      top={<Progress step={2} next={next} />}
      strip="h-56"
      art={<SchoolArt scene="walls" {...AUTH_ART} />}
      words={['The walls', 'are up.']}
    >
      <AuthHeading title="Check your e-mail">
        We sent a 6-digit code to <b className="text-foreground font-semibold">{pending.email}</b>. It works for 10
        minutes.
      </AuthHeading>
      <ActionForm action={confirmSignup} submitLabel="Confirm" fullWidth>
        <input type="hidden" name="otpId" value={otpId} />
        {next && <input type="hidden" name="next" value={next} />}
        <Field name="code" label="Code">
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            title="Write the six digits."
            maxLength={6}
            required
            autoFocus
            className="h-15 rounded-xl text-center text-[1.625rem] font-semibold tracking-[0.3em] md:text-[1.625rem]"
          />
        </Field>
      </ActionForm>
      <div className="text-muted-foreground grid justify-items-center gap-3 text-center text-sm">
        <p>No e-mail? Check spam, or ask for a new code a minute after this one.</p>
        <ActionForm
          action={resendSignupCode}
          submitLabel="Send a new code"
          submitVariant="outline"
          submitSize="sm"
          successMessage="A new code is on its way."
        >
          <input type="hidden" name="otpId" value={otpId} />
          {next && <input type="hidden" name="next" value={next} />}
        </ActionForm>
      </div>
    </AuthScreen>
  );
}

// Signed in with no workspace (Home sends such a person here), or making one more.
async function NameWorkspace() {
  if (!(await getViewer())) redirect(`/login?next=${encodeURIComponent('/signup?step=workspace')}`);
  return (
    <SchoolNaming>
      <AuthScreen
        top={<Progress step={3} />}
        strip="h-28 md:h-64"
        art={<NamedSchool {...AUTH_ART} />}
        words={['Open', 'the doors.']}
      >
        <AuthHeading title="Name your workspace">
          Your students will see this name. You can change it later.
        </AuthHeading>
        <ActionForm action={createWorkspace} submitLabel="Create workspace" fullWidth>
          <Field name="name" label="Workspace name">
            <WorkspaceNameInput className={AUTH_INPUT} />
          </Field>
          <UsesChoice hint="You can change this later in Settings." />
        </ActionForm>
      </AuthScreen>
    </SchoolNaming>
  );
}
