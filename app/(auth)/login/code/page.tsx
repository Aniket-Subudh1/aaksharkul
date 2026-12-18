import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ActionForm, Field } from '@/components/action-form';
import { AuthHeading, AuthScreen } from '@/components/auth-screen';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { pendingDevice } from '@/lib/auth/sign-in';
import { maskEmail } from '@/lib/domain/test-links';
import { confirmDevice } from '../../actions';
import { NextField } from '../next-field';

export const metadata: Metadata = { title: 'Check your e-mail', robots: { index: false }, referrer: 'no-referrer' };

// M19 T9 (WSP-19, J15): after the password of an Owner, an Admin or the superadmin on a browser not seen before, the code
// e-mailed to them. Nobody is signed in until it is typed.
export default function NewBrowserPage({ searchParams }: PageProps<'/login/code'>) {
  return (
    <AuthScreen words={['Welcome', 'back.']}>
      <Suspense fallback={<Skeleton className="h-56 rounded-xl" />}>
        <Code searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}

async function Code({ searchParams }: { searchParams: PageProps<'/login/code'>['searchParams'] }) {
  await connection();
  const { otp } = await searchParams;
  const pending = typeof otp === 'string' ? await pendingDevice(otp) : null;
  if (!pending || typeof otp !== 'string') {
    return (
      <>
        <AuthHeading title="Sign in again">
          That code has expired, or was used. Sign in again for a new one.
        </AuthHeading>
        <Button asChild className="h-11 rounded-xl">
          <Link href="/login">Sign in</Link>
        </Button>
      </>
    );
  }
  return (
    <>
      <AuthHeading title="Check your e-mail">
        This is a new browser, so we sent a 6-digit code to{' '}
        <b className="text-foreground font-semibold">{maskEmail(pending.email)}</b>. It works for 10 minutes.
      </AuthHeading>
      <ActionForm action={confirmDevice} submitLabel="Sign in" fullWidth>
        <input type="hidden" name="otpId" value={otp} />
        <NextField />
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
      <p className="text-muted-foreground text-center text-sm">
        No e-mail? Check spam, or{' '}
        <Link href="/login" className="text-foreground font-medium underline underline-offset-4">
          sign in again
        </Link>{' '}
        for a new code.
      </p>
    </>
  );
}
