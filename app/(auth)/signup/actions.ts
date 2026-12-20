'use server';

import { redirect } from 'next/navigation';
import { action, publicAction } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import {
  codeHash,
  codeMatches,
  newCode,
  OTP_TRIES,
  OTP_TTL_MS,
  RESEND_AFTER_MS,
  SIGNUP,
  SIGNUP_ROW_MS,
} from '@/lib/auth/otp';
import { hashPassword } from '@/lib/auth/password';
import { signIn } from '@/lib/auth/session';
import { createWorkspaceFor, landingOf } from '@/lib/data/workspaces';
import { db, isDuplicateKey } from '@/lib/db';
import { accountExistsEmail, signupCodeEmail } from '@/lib/domain/email-templates';
import { entersWorkspace } from '@/lib/domain/workspace';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Otp } from '@/lib/models/otp';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { clientIp, limit } from '@/lib/rate-limit';
import { ConfirmSignupInput, ResendSignupInput, SignupInput } from '@/lib/schemas/auth';
import { CreateWorkspaceInput } from '@/lib/schemas/workspace';

// M19 (WSP-01, WSP-02, J1): sign-up in three steps on one page: the account, the code e-mailed to confirm the address,
// then the workspace's name. `next` (a page that needed an account, such as a course to join) rides along and skips
// the last step.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const EXPIRED = 'That code has expired. Send a new one.';

const codeStep = (otpId: string, next?: string) =>
  `/signup?otp=${otpId}${next ? `&next=${encodeURIComponent(next)}` : ''}`;

// The code goes to a new or invited e-mail. One with an account in use gets a note instead, so the page never says who is
// registered; no code is ever sent to it, so none can confirm it.
async function mailCode(otpId: string, email: string, name: string, code: string, next?: string): Promise<void> {
  const account = await User.findOne({ email }, { name: 1, status: 1 }).lean();
  const app = env().APP_URL;
  const mail =
    account && account.status !== 'invited'
      ? accountExistsEmail({ to: email, name: account.name, link: `${app}/login`, resetLink: `${app}/forgot-password` })
      : signupCodeEmail({ to: email, name, code, link: `${app}${codeStep(otpId, next)}` });
  await mailQueue().add('send', mail, { jobId: `mail-signup-${otpId}-${Date.now()}`, ...CODE_FIRST });
}

// Step 1. The password is kept only as a hash until the code confirms the address.
export const startSignup = publicAction(SignupInput, async ({ name, email, password, next }) => {
  await limit('signup-ip', await clientIp(), 20, 15 * MINUTE);
  await limit('signup-email', email, 5, 15 * MINUTE);
  if (password.toLowerCase() === email) {
    throw new AppError('VALIDATION', 'Please correct the highlighted fields.', {
      password: ['Your password must not be your email address.'],
    });
  }
  await db();
  const code = newCode();
  const now = Date.now();
  const otp = await Otp.findOneAndUpdate(
    { email, purpose: 'signup' },
    {
      $set: {
        name,
        codeHash: codeHash(email, SIGNUP, code),
        passwordHash: await hashPassword(password),
        attempts: 0,
        sentAt: new Date(now),
        expiresAt: new Date(now + SIGNUP_ROW_MS),
      },
    },
    { upsert: true, returnDocument: 'after', projection: { _id: 1 } },
  ).lean();
  if (!otp) throw new AppError('INTERNAL', 'The code could not be saved. Try again.');
  await mailCode(String(otp._id), email, name, code, next);
  redirect(codeStep(String(otp._id), next));
});

// Step 2. Five tries a code, each counted before the check so parallel guesses share them. The right code makes the
// account (or finishes an invited one: the password is set and its workspaces are there) and signs the person in.
export const confirmSignup = publicAction(ConfirmSignupInput, async ({ otpId, code, next }) => {
  await limit('signup-verify-ip', await clientIp(), 30, 15 * MINUTE);
  await db();
  const otp = await Otp.findOneAndUpdate(
    {
      _id: otpId,
      purpose: 'signup',
      sentAt: { $gt: new Date(Date.now() - OTP_TTL_MS) },
      attempts: { $lt: OTP_TRIES },
    },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!otp?.passwordHash || !otp.name) {
    const spent = await Otp.exists({ _id: otpId, purpose: 'signup', attempts: { $gte: OTP_TRIES } });
    throw new AppError('CLOSED', spent ? 'There are no tries left for that code. Send a new one.' : EXPIRED);
  }
  const account = await User.findOne({ email: otp.email }, { status: 1 }).lean();
  if ((account && account.status !== 'invited') || !codeMatches(otp.codeHash, otp.email, SIGNUP, code)) {
    const left = OTP_TRIES - otp.attempts;
    throw new AppError('VALIDATION', 'That code is not right.', {
      code: [left > 0 ? `You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'No tries left. Send a new code.'],
    });
  }
  // Used once: a confirmation racing this one finds nothing.
  if (!(await Otp.findOneAndDelete({ _id: otp._id }, { projection: { _id: 1 } }).lean())) {
    throw new AppError('CLOSED', EXPIRED);
  }
  const now = new Date();
  let user: { _id: unknown; sessionVersion: number } | null;
  try {
    user = account
      ? await User.findOneAndUpdate(
          { _id: account._id, status: 'invited' },
          { $set: { passwordHash: otp.passwordHash, status: 'active', lastLoginAt: now }, $inc: { sessionVersion: 1 } },
          { returnDocument: 'after', projection: { sessionVersion: 1 } },
        ).lean()
      : await User.create({
          name: otp.name,
          email: otp.email,
          passwordHash: otp.passwordHash,
          status: 'active',
          lastLoginAt: now,
        });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    user = null;
  }
  if (!user) throw new AppError('CLOSED', 'This e-mail was registered meanwhile. Sign in instead.');
  const id = String(user._id);
  await writeAudit({
    actorId: id,
    action: account ? 'user.invitation_accepted' : 'user.signed_up',
    entity: 'user',
    entityId: id,
  });
  await signIn({ id, sessionVersion: user.sessionVersion });
  if (next && entersWorkspace(next)) return { next };
  // Someone with a workspace (an invited person) lands in it; anyone else is asked to name one (Home sends them there).
  redirect(next ?? (await landingOf(id)));
});

// "Send a new code": a minute after the last, with the name and password already given.
export const resendSignupCode = publicAction(ResendSignupInput, async ({ otpId, next }) => {
  await db();
  const otp = await Otp.findOne({ _id: otpId, purpose: 'signup' }, { email: 1, name: 1, sentAt: 1 }).lean();
  if (!otp?.name) throw new AppError('CLOSED', 'This sign-up has expired. Start again.');
  await limit('signup-email', otp.email, 5, 15 * MINUTE);
  if (otp.sentAt && Date.now() - otp.sentAt.getTime() < RESEND_AFTER_MS) {
    throw new AppError('RATE_LIMITED', 'Wait a minute after the last code before asking for another.');
  }
  const code = newCode();
  const now = Date.now();
  await Otp.updateOne(
    { _id: otp._id },
    {
      $set: {
        codeHash: codeHash(otp.email, SIGNUP, code),
        attempts: 0,
        sentAt: new Date(now),
        expiresAt: new Date(now + SIGNUP_ROW_MS),
      },
    },
  );
  await mailCode(otpId, otp.email, otp.name, code, next);
});

// Step 3, and the switcher's "Create a workspace" (T7): its Owner is whoever makes it; it starts as Individual, and
// becomes the one this browser works in through `/switch`, opened as a page load (a redirect from here would render Home
// in this request, which read the viewer before the workspace existed).
export const createWorkspace = action(
  { input: CreateWorkspaceInput, can: 'account' },
  async ({ name, uses }, viewer) => {
    // T7b: never from a workspace's address, where a person is only a student, nor for an account with no e-mail.
    if (viewer.learner || !viewer.email) throw new AppError('FORBIDDEN', 'Create a workspace on the main site.');
    await limit('workspace-create', viewer.id, 5, DAY);
    // M20b (TST-01): courses and tests, only courses, or only tests.
    const { slug } = await createWorkspaceFor(
      { id: viewer.id, name: viewer.name, email: viewer.email },
      name,
      'individual',
      viewer.id,
      uses,
    );
    return { next: `/switch?w=${slug}&next=%2Fhome` };
  },
);
