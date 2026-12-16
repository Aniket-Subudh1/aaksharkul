import { Suspense } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_INPUT, AuthHeading, AuthScreen } from '@/components/auth-screen';
import { PasswordInput } from '@/components/password-input';
import { Input } from '@/components/ui/input';
import { login } from '../actions';
import { NextField } from './next-field';

export const metadata: Metadata = { title: 'Sign in' };

// M19 (WSP-01): a new person creates their account, coming back to the same page afterwards.
async function SignupLink({ searchParams }: { searchParams: PageProps<'/login'>['searchParams'] }) {
  await connection();
  const { next } = await searchParams;
  const href = typeof next === 'string' ? `/signup?next=${encodeURIComponent(next)}` : '/signup';
  return (
    <Link href={href} className="text-foreground font-medium underline underline-offset-4">
      Create an account
    </Link>
  );
}

// The licence of the page icons the app uses (CC BY 4.0) asks for this credit where visitors see it.
const ICON_CREDIT = (
  <>
    {' '}
    · Page icons adapted from{' '}
    <a href="https://www.figma.com/community/file/1166831539721848736" className="underline-offset-2 hover:underline">
      Solar by 480 Design
    </a>
    ,{' '}
    <a href="https://creativecommons.org/licenses/by/4.0/" className="underline-offset-2 hover:underline">
      CC BY 4.0
    </a>
  </>
);

export default function LoginPage({ searchParams }: PageProps<'/login'>) {
  return (
    <AuthScreen words={['Welcome', 'back.']} credit={ICON_CREDIT}>
      <AuthHeading title="Sign in to your account" />
      <ActionForm action={login} submitLabel="Sign in" fullWidth>
        <NextField />
        <Field name="email" label="Email">
          <Input
            name="email"
            type="email"
            autoComplete="username"
            placeholder="name@example.com"
            spellCheck={false}
            required
            className={AUTH_INPUT}
          />
        </Field>
        <Field name="password" label="Password">
          <PasswordInput name="password" autoComplete="current-password" required className={AUTH_INPUT} />
        </Field>
      </ActionForm>
      <div className="grid gap-4 text-center text-sm">
        <p className="text-muted-foreground">
          Forgot your password?{' '}
          <Link href="/forgot-password" className="text-foreground font-medium underline underline-offset-4">
            Reset it
          </Link>
        </p>
        <p className="text-muted-foreground">
          New here?{' '}
          <Suspense
            fallback={
              <Link href="/signup" className="text-foreground font-medium underline underline-offset-4">
                Create an account
              </Link>
            }
          >
            <SignupLink searchParams={searchParams} />
          </Suspense>
        </p>
      </div>
    </AuthScreen>
  );
}
