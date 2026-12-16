import { Suspense } from 'react';
import { connection } from 'next/server';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, Field } from '@/components/action-form';
import { PageIcon } from '@/components/page-icon';
import { PasswordInput } from '@/components/password-input';
import { Input } from '@/components/ui/input';
import { login } from '../actions';

export const metadata: Metadata = { title: 'Sign in' };

// M03c T14: the page that sent here, to return to (the action checks it is one of ours).
async function NextField({ searchParams }: { searchParams: PageProps<'/login'>['searchParams'] }) {
  await connection();
  const { next } = await searchParams;
  return typeof next === 'string' ? <input type="hidden" name="next" value={next} /> : null;
}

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

export default function LoginPage({ searchParams }: PageProps<'/login'>) {
  return (
    <div className="grid gap-8">
      <div className="grid justify-items-center gap-4 text-center">
        <PageIcon name="signin" className="size-16" />
        <div className="grid gap-2">
          <h1 className="font-display text-3xl leading-tight">Sign in to your account</h1>
          <p className="text-muted-foreground text-sm">Use the e-mail of your account.</p>
        </div>
      </div>
      <ActionForm action={login} submitLabel="Sign in" fullWidth>
        <Suspense>
          <NextField searchParams={searchParams} />
        </Suspense>
        <Field name="email" label="Email">
          <Input
            name="email"
            type="email"
            autoComplete="username"
            placeholder="name@example.com"
            required
            className="h-10"
          />
        </Field>
        <Field name="password" label="Password">
          <PasswordInput name="password" autoComplete="current-password" required className="h-10" />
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
    </div>
  );
}
