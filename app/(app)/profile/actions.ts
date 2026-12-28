'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { action } from '@/lib/action';
import { confirmEmailChange, startEmailChange } from '@/lib/auth/email-change';
import { keepSession, signIn, signOut } from '@/lib/auth/session';
import { createToken } from '@/lib/auth/tokens';
import { saveOwnReminders } from '@/lib/data/reminders';
import { changeOwnPassword, revokeOwnSessions, sharePhoneHere, unlinkOwnGithub } from '@/lib/data/users';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { githubConfigured, oauthAuthorizeUrl } from '@/lib/integrations/github';
import { User } from '@/lib/models/user';
import { ChangePasswordInput, ConfirmEmailChangeInput, StartEmailChangeInput } from '@/lib/schemas/auth';
import { SharePhone } from '@/lib/schemas/store';
import { OwnRemindersInput } from '@/lib/schemas/workspace';

export const changePassword = action(
  { input: ChangePasswordInput, can: 'account' },
  async ({ current, password }, viewer) => {
    // T7b (§11): a session made at a workspace's address never reaches the account's password.
    if (viewer.learner) throw new AppError('FORBIDDEN', 'Change your password on the main site.');
    const sessionVersion = await changeOwnPassword(viewer, current, password);
    // The bump signs out every other browser; re-sign this one with the new version.
    await signIn({ id: viewer.id, sessionVersion });
  },
);

// J16: the new e-mail, then (on the page `next` opens) the codes that confirm it.
export const askEmailChange = action({ input: StartEmailChangeInput, can: 'account' }, async (input, viewer) => ({
  next: `/profile?new=code&change=${await startEmailChange(viewer, input)}`,
}));

export const confirmOwnEmail = action({ input: ConfirmEmailChangeInput, can: 'account' }, async (input, viewer) => {
  await keepSession(await confirmEmailChange(viewer, input));
  refresh();
});

export const signOutEverywhere = action({ input: z.object({}), can: 'account' }, async (_input, viewer) => {
  await revokeOwnSessions(viewer);
  await signOut();
  redirect('/login');
});

// M07 T4: link a GitHub account, so a student's commits count as theirs. A 10-minute sealed state names this browser's
// user; GitHub asks them to confirm and sends them to /api/auth/github/callback.
export const startGithubLink = action({ input: z.object({}), can: 'account' }, async (_input, viewer) => {
  if (!githubConfigured()) throw new AppError('CONFLICT', 'GitHub is not set up yet. Ask an administrator.');
  await db();
  const user = await User.findById(viewer.id, { sessionVersion: 1 }).lean();
  if (!user) throw new AppError('NOT_FOUND', 'Your account no longer exists.');
  const slug = viewer.learner ? viewer.workspace?.slug : undefined;
  redirect(oauthAuthorizeUrl(await createToken({ uid: viewer.id, sv: user.sessionVersion, purpose: 'github', slug })));
});

export const unlinkGithub = action({ input: z.object({}), can: 'account' }, async (_input, viewer) => {
  await unlinkOwnGithub(viewer);
  refresh();
});

// M21 (STO-20, D23): a learner says whether the workspace whose address they are at may see their phone number.
export const sharePhone = action({ input: SharePhone, can: 'account' }, async ({ share }, viewer) => {
  await sharePhoneHere(viewer, share);
  refresh();
});

// M23 (INS-06): which of the places they learn at may e-mail them reminders.
export const saveReminderEmails = action({ input: OwnRemindersInput, can: 'account' }, async (input, viewer) => {
  await saveOwnReminders(viewer, input);
  refresh();
});
