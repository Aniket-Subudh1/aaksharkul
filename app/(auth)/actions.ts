'use server';

import { redirect } from 'next/navigation';
import { publicAction } from '@/lib/action';
import { signIn, signOut } from '@/lib/auth/session';
import { passwordSignIn, requestResetLink, setPasswordWithToken } from '@/lib/auth/sign-in';
import { AppError } from '@/lib/errors';
import { LoginInput, ResetInput, ResetRequestInput } from '@/lib/schemas/auth';

const EXPIRED = 'This link has expired or was already used.';

export const login = publicAction(LoginInput, async ({ email, password, next }) => {
  await passwordSignIn(email, password);
  redirect(next ?? '/home');
});

export async function logout(): Promise<void> {
  await signOut();
  redirect('/login');
}

// M19 (§11, Q10): the same answer whether or not the e-mail has an account, as sign-up and the app give, so the page
// never says who is registered.
export const requestPasswordReset = publicAction(ResetRequestInput, async ({ email }) => {
  await requestResetLink(email);
});

export const resetPassword = publicAction(ResetInput, async ({ token, name, password }) => {
  const user = await setPasswordWithToken(token, password, name);
  if (!user) throw new AppError('VALIDATION', EXPIRED);
  await signIn(user);
  redirect('/home');
});
