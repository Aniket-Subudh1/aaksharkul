import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { CheckCircleIcon, CircleIcon } from '@phosphor-icons/react/ssr';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_INPUT, AuthHeading, AuthScreen, AuthSkeleton } from '@/components/auth-screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/password-input';
import { isTokenCurrent, readToken } from '@/lib/auth/tokens';
import { resetPassword } from '../actions';
import { BRAND } from '@/lib/schemas/common';

export const metadata: Metadata = { title: 'Set password' };

export default function ResetPasswordPage({ searchParams }: PageProps<'/reset-password'>) {
  return (
    <Suspense fallback={<AuthSkeleton />}>
      <ResetForm searchParams={searchParams} />
    </Suspense>
  );
}

async function ResetForm({ searchParams }: { searchParams: PageProps<'/reset-password'>['searchParams'] }) {
  await connection();
  const { token } = await searchParams;
  // Unsealing checks the token's expiry against the clock, so it must run at request time.
  await connection();
  const data = typeof token === 'string' ? await readToken(token, ['reset', 'invite']) : null;
  if (!data || !(await isTokenCurrent(data))) {
    return (
      <AuthScreen words={['Lost', 'the key?']}>
        <AuthHeading title="Link not valid">This link has expired or was already used.</AuthHeading>
        <Button asChild className="h-11 rounded-xl">
          <Link href="/forgot-password">Request a new link</Link>
        </Button>
      </AuthScreen>
    );
  }
  const invite = data.purpose === 'invite';
  return (
    <AuthScreen words={invite ? ['Come', 'on in.'] : ['A new', 'key.']}>
      <AuthHeading title={invite ? 'Set up your account' : 'Choose a new password'}>
        {invite
          ? `Welcome to ${BRAND.product}. Tell us your name and choose a password; you will be signed in once they are saved.`
          : 'You will be signed in once it is saved.'}
      </AuthHeading>
      <ActionForm action={resetPassword} submitLabel="Save password" fullWidth>
        <input type="hidden" name="token" value={token} />
        {/* M19 (J3): an invitation asks the name the person goes by; whoever invited them typed one for now. */}
        {invite && (
          <Field name="name" label="Your name">
            <Input name="name" autoComplete="name" required maxLength={120} className={AUTH_INPUT} />
          </Field>
        )}
        <div className="group/rules grid gap-2.5">
          <Field name="password" label="New password">
            <PasswordInput
              name="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={128}
              className={AUTH_INPUT}
            />
          </Field>
          <ul className="grid gap-1 px-5 text-xs" aria-label="Password rules">
            <li className="text-muted-foreground group-has-[[name=password]:valid]/rules:text-success flex items-center gap-1.5 transition-colors">
              <CircleIcon className="size-3.5 group-has-[[name=password]:valid]/rules:hidden" />
              <CheckCircleIcon
                weight="fill"
                className="hidden size-3.5 group-has-[[name=password]:valid]/rules:block"
              />
              10 to 128 characters
            </li>
            <li className="text-muted-foreground flex items-center gap-1.5">
              <CircleIcon className="size-3.5" />
              Not your email address
            </li>
          </ul>
        </div>
        <Field name="confirm" label="Repeat the password">
          <PasswordInput name="confirm" autoComplete="new-password" required className={AUTH_INPUT} />
        </Field>
      </ActionForm>
    </AuthScreen>
  );
}
