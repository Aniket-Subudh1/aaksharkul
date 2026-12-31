import 'server-only';
import mongoose, { isValidObjectId } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { workspaceUrl } from '@/lib/auth/address';
import { codeHash, codeMatches, newCode, OTP_TRIES, OTP_TTL_MS } from '@/lib/auth/otp';
import { verifyPassword } from '@/lib/auth/password';
import type { Viewer } from '@/lib/auth/session';
import { copyToMemberships } from '@/lib/auth/sign-in';
import { db, isDuplicateKey } from '@/lib/db';
import { emailChangedEmail, emailCodeEmail, type School } from '@/lib/domain/email-templates';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Otp } from '@/lib/models/otp';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';

// M19 T8 (WSP-17, J16): someone changes the e-mail of their own account, from Profile. Whoever has a password gives it,
// on the main site; whoever signs in with codes confirms the old address as well as the new one; a student with only an
// ID adds their first. Nothing changes until the new address has answered with its code, and the page never says
// beforehand that an e-mail is someone's.

const HOUR = 60 * 60_000;

// What Profile asks for: the password, a code at each address, one code, or nothing here.
export type EmailEdit = 'password' | 'codes' | 'first' | 'main-site';

export async function emailEditOf(viewer: Viewer): Promise<EmailEdit> {
  await db();
  const account = await User.findById(viewer.id, { passwordHash: 1 }).lean();
  if (account?.passwordHash) return viewer.learner ? 'main-site' : 'password';
  return viewer.email ? 'codes' : 'first';
}

const taken = (viewer: Viewer) =>
  new AppError(
    'CONFLICT',
    `This e-mail is already in use.${viewer.learner && viewer.workspace ? ` Ask ${viewer.workspace.name} to move you to it.` : ''}`,
  );

const mailLook = (viewer: Viewer, path: string): { link: string; school?: School } =>
  viewer.learner && viewer.workspace
    ? {
        school: {
          name: viewer.workspace.name,
          kind: viewer.workspace.kind,
          ownName: viewer.workspace.modules.includes('site'),
        },
        link: workspaceUrl(viewer.workspace, path),
      }
    : { link: new URL(path, env().APP_URL).href };

export async function startEmailChange(
  viewer: Viewer,
  { email, password }: { email: string; password?: string },
): Promise<string> {
  const how = await emailEditOf(viewer);
  if (how === 'main-site') {
    throw new AppError('FORBIDDEN', 'Change your e-mail on the main site, where you sign in with your password.');
  }
  await limit('email-change', viewer.id, 5, HOUR);
  const invalid = (fieldErrors: Record<string, string[]>) =>
    new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);
  if (email === viewer.email) throw invalid({ email: ['This is your e-mail already.'] });
  if (how === 'password') {
    const account = await User.findById(viewer.id, { passwordHash: 1 }).lean();
    if (!password || !account?.passwordHash || !(await verifyPassword(account.passwordHash, password))) {
      throw invalid({ password: ['That is not your password.'] });
    }
  }
  const code = newCode();
  const oldCode = how === 'codes' && viewer.email ? newCode() : null;
  const now = Date.now();
  const fields = {
    name: viewer.name,
    codeHash: codeHash(email, viewer.id, code),
    attempts: 0,
    sentAt: new Date(now),
    expiresAt: new Date(now + OTP_TTL_MS),
  };
  const otp = await Otp.findOneAndUpdate(
    { email, purpose: 'email', contextId: viewer.id },
    oldCode && viewer.email
      ? { $set: { ...fields, oldCodeHash: codeHash(viewer.email, viewer.id, oldCode) } }
      : { $set: fields, $unset: { oldCodeHash: 1 } },
    { upsert: true, returnDocument: 'after', projection: { _id: 1 } },
  ).lean();
  if (!otp) throw new AppError('INTERNAL', 'The code could not be saved. Try again.');
  const otpId = String(otp._id);
  const look = { name: viewer.name, ...mailLook(viewer, `/profile?new=code&change=${otpId}`) };
  const mails = [emailCodeEmail({ to: email, code, newEmail: email, ...look })];
  if (oldCode && viewer.email)
    mails.push(emailCodeEmail({ to: viewer.email, code: oldCode, newEmail: email, ...look }));
  for (const [i, mail] of mails.entries()) {
    await mailQueue().add('send', mail, { jobId: `mail-email-${otpId}-${i}-${now}`, ...CODE_FIRST });
  }
  return otpId;
}

// The change waiting for its codes, for the page's second step; the viewer's own only.
export async function pendingEmailChange(
  viewer: Viewer,
  otpId: string,
): Promise<{ id: string; email: string; oldEmail: string | null } | null> {
  if (!isValidObjectId(otpId)) return null;
  await db();
  const otp = await Otp.findOne(
    { _id: otpId, purpose: 'email', contextId: viewer.id, expiresAt: { $gt: new Date() } },
    { email: 1, oldCodeHash: 1 },
  ).lean();
  return otp && { id: otpId, email: otp.email, oldEmail: otp.oldCodeHash ? viewer.email : null };
}

// Five tries, counted before the check. Every other sign-in ends, as after a new password: a reset link already sent to
// the old address must not work. Answers the version this browser goes on with.
export async function confirmEmailChange(
  viewer: Viewer,
  input: { otpId: string; code: string; oldCode?: string },
): Promise<number> {
  await db();
  const otp = await Otp.findOneAndUpdate(
    {
      _id: input.otpId,
      purpose: 'email',
      contextId: viewer.id,
      expiresAt: { $gt: new Date() },
      attempts: { $lt: OTP_TRIES },
    },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!otp) throw new AppError('CLOSED', 'The code has expired or had too many tries. Start again.');
  const wrong = {
    ...(!codeMatches(otp.codeHash, otp.email, viewer.id, input.code) && { code: ['That code is not right.'] }),
    ...(otp.oldCodeHash &&
      !(input.oldCode && viewer.email && codeMatches(otp.oldCodeHash, viewer.email, viewer.id, input.oldCode)) && {
        oldCode: ['That code is not right.'],
      }),
  };
  if (Object.keys(wrong).length > 0) {
    const left = OTP_TRIES - otp.attempts;
    throw new AppError(
      'VALIDATION',
      left > 0 ? `You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'No tries left. Start again.',
      wrong,
    );
  }
  if (await User.exists({ email: otp.email })) throw taken(viewer);
  let sessionVersion: number;
  try {
    sessionVersion = await mongoose.connection.transaction(async (session) => {
      const account = await User.findOneAndUpdate(
        { _id: viewer.id },
        { $set: { email: otp.email }, $inc: { sessionVersion: 1 } },
        { session, returnDocument: 'after', projection: { sessionVersion: 1 } },
      ).lean();
      if (!account) throw new AppError('NOT_FOUND', 'Your account no longer exists.');
      await copyToMemberships(viewer.id, { email: otp.email, bouncedAt: null }, session);
      await Otp.deleteMany({ purpose: 'email', contextId: viewer.id }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'user.email_changed',
          entity: 'user',
          entityId: viewer.id,
          before: { email: viewer.email },
          after: { email: otp.email },
        },
        session,
      );
      return account.sessionVersion;
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw taken(viewer);
  }
  if (viewer.email) {
    const told = { to: viewer.email, name: viewer.name, newEmail: otp.email, ...mailLook(viewer, '/profile') };
    await mailQueue().add('send', emailChangedEmail(told), {
      jobId: `mail-email-told-${input.otpId}`,
      ...CODE_FIRST,
    });
  }
  return sessionVersion;
}
