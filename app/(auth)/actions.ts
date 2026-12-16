'use server';

import { redirect } from 'next/navigation';
import { publicAction } from '@/lib/action';
import { signIn, signOut } from '@/lib/auth/session';
import { passwordSignIn, requestResetLink, setPasswordWithToken } from '@/lib/auth/sign-in';
import { landingOf } from '@/lib/data/workspaces';
import { entersWorkspace } from '@/lib/domain/workspace';
import { AppError } from '@/lib/errors';
import { LoginInput, ResetInput, ResetRequestInput } from '@/lib/schemas/auth';

const EXPIRED = 'This link has expired or was already used.';

export const login = publicAction(LoginInput, async ({ email, password, next }) => {
  const userId = await passwordSignIn(email, password);
  // A page of a named workspace is opened as a page load (ActionForm), as entering one always is (M19 §7.2).
  if (next && entersWorkspace(next)) return { next };
  redirect(next ?? (await landingOf(userId)));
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
  redirect(await landingOf(user.id));
});
