import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { EnvelopeSimpleIcon } from '@phosphor-icons/react/ssr';
import { z } from 'zod';
import { confirmSignup, createWorkspace, resendSignupCode, startSignup } from './actions';
import { ActionForm, Field } from '@/components/action-form';
import { PageIcon, type PageIconName } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { getViewer } from '@/lib/auth/session';
import { getPendingSignup } from '@/lib/data/users';
import { NextPath } from '@/lib/schemas/auth';
import { objectId } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Create your account' };

// M19 (WSP-01, J1): three steps on one page, each a short form (a UX-01 exception): the account, the code e-mailed to
// confirm the address, the workspace's name. `next` is kept through them and skips the last.
const Search = z.object({
  otp: objectId.optional().catch(undefined),
  step: z.literal('workspace').optional().catch(undefined),
  next: NextPath.optional().catch(undefined),
});

const INPUT = 'h-10';
const withNext = (path: string, next?: string) => (next ? `${path}?next=${encodeURIComponent(next)}` : path);

export default function SignupPage({ searchParams }: PageProps<'/signup'>) {
  return (
    <Suspense fallback={<StepSkeleton />}>
      <Signup searchParams={searchParams} />
    </Suspense>
  );
}

function StepSkeleton() {
  return (
    <div className="grid gap-8" aria-busy="true" aria-label="Loading">
      <div className="grid justify-items-center gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-full" />
      </div>
      <div className="grid gap-5">
        <Skeleton className="h-10 rounded-md" />
        <Skeleton className="h-10 rounded-md" />
      </div>
    </div>
  );
}

function Heading({ icon, title, line }: { icon: PageIconName; title: string; line?: string }) {
  return (
    <div className="grid justify-items-center gap-4 text-center">
      <PageIcon name={icon} className="size-16" />
      <div className="grid gap-2">
        <h1 className="font-display text-3xl leading-tight">{title}</h1>
        {line && <p className="text-muted-foreground text-sm text-balance">{line}</p>}
      </div>
    </div>
  );
}

async function Signup({ searchParams }: { searchParams: PageProps<'/signup'>['searchParams'] }) {
  await connection();
  const { otp, step, next } = Search.parse(await searchParams);
  if (step === 'workspace') return <NameWorkspace />;
  if (otp) return <ConfirmCode otpId={otp} next={next} />;
  return <Account next={next} />;
}

function Account({ next }: { next?: string }) {
  return (
    <div className="grid gap-8">
      <Heading icon="profile" title="Create your account" />
      <ActionForm action={startSignup} submitLabel="Create account" fullWidth>
        {next && <input type="hidden" name="next" value={next} />}
        <Field name="name" label="Your name">
          <Input name="name" autoComplete="name" required maxLength={120} className={INPUT} />
        </Field>
        <Field name="email" label="E-mail">
          <Input
            name="email"
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            required
            className={INPUT}
          />
        </Field>
        <Field name="password" label="Password" hint="At least 10 characters.">
          <PasswordInput
            name="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
            className={INPUT}
          />
        </Field>
      </ActionForm>
      <p className="text-muted-foreground text-center text-sm">
        Already have an account?{' '}
        <Link href={withNext('/login', next)} className="text-foreground font-medium underline underline-offset-4">
          Sign in
        </Link>
      </p>
    </div>
  );
}

async function ConfirmCode({ otpId, next }: { otpId: string; next?: string }) {
  const pending = await getPendingSignup(otpId);
  if (!pending) {
    return (
      <div className="grid gap-8">
        <Heading icon="missing" title="This sign-up has expired" line="Fill in the form again to get a new code." />
        <Button asChild className="h-10 rounded-md">
          <Link href={withNext('/signup', next)}>Start again</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-8">
      <Heading icon="envelope" title="Check your e-mail" />
      <p className="flex gap-3 text-sm leading-relaxed">
        <span className="icon-chip size-9 shrink-0">
          <EnvelopeSimpleIcon className="size-4.5" />
        </span>
        <span>
          We sent a 6-digit code to <b className="font-semibold">{pending.email}</b>. It works for 10 minutes.
        </span>
      </p>
      <ActionForm action={confirmSignup} submitLabel="Confirm" fullWidth>
        <input type="hidden" name="otpId" value={otpId} />
        {next && <input type="hidden" name="next" value={next} />}
        <Field name="code" label="Code">
          <Input
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
            className={`${INPUT} text-center text-lg font-semibold tracking-[0.5em]`}
          />
        </Field>
      </ActionForm>
      <div className="grid justify-items-center gap-2 text-center text-sm">
        <p className="text-muted-foreground">No e-mail? Check spam, or ask for a new code a minute after this one.</p>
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
    </div>
  );
}

// Signed in with no workspace (Home sends such a person here), or making one more.
async function NameWorkspace() {
  if (!(await getViewer())) redirect(`/login?next=${encodeURIComponent('/signup?step=workspace')}`);
  return (
    <div className="grid gap-8">
      <Heading
        icon="overview"
        title="Name your workspace"
        line="Your students will see this name. You can change it later."
      />
      <ActionForm action={createWorkspace} submitLabel="Create workspace" fullWidth>
        <Field name="name" label="Workspace name">
          <Input
            name="name"
            placeholder="Asha's Physics Classes"
            required
            minLength={2}
            maxLength={80}
            autoFocus
            className={INPUT}
          />
        </Field>
      </ActionForm>
    </div>
  );
}
