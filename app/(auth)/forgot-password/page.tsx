import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeftIcon } from '@phosphor-icons/react/ssr';
import { ActionForm, Field } from '@/components/action-form';
import { AUTH_INPUT, AuthHeading, AuthScreen } from '@/components/auth-screen';
import { Input } from '@/components/ui/input';
import { requestPasswordReset } from '../actions';

export const metadata: Metadata = { title: 'Forgot password' };

export default function ForgotPasswordPage() {
  return (
    <AuthScreen words={['Lost', 'the key?']}>
      <AuthHeading title="Forgot your password?">
        Enter the e-mail of your account. We will send you a link to choose a new password.
      </AuthHeading>
      <ActionForm
        action={requestPasswordReset}
        submitLabel="Send link"
        successMessage="If an account has this e-mail, a link to choose a new password is on its way."
        replaceOnSuccess
        fullWidth
      >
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
      </ActionForm>
      <p className="text-center text-sm">
        <Link
          href="/login"
          className="inline-flex min-h-6 items-center gap-1.5 font-medium underline-offset-4 hover:underline"
        >
          <ArrowLeftIcon className="size-4" /> Back to sign in
        </Link>
      </p>
    </AuthScreen>
  );
}
