import 'server-only';
import type { ClientSession } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { signIn } from '@/lib/auth/session';
import { queueResetLink, readToken } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';
import { clientIp, limit } from '@/lib/rate-limit';
import { acrossWorkspaces } from '@/lib/tenancy';

const MINUTE = 60_000;

// Checking an email and password, for the sign-in page, a test link's page (M04b) and the mobile app (M16, MOB-01).
// Failures are limited per address and per email, whichever of them asks; a success gives its slot back. A candidate
// has no password, so this never accepts one.
export async function checkPassword(email: string, password: string): Promise<{ id: string; sessionVersion: number }> {
  const attempts = [
    await limit('login-ip', await clientIp(), 30, 15 * MINUTE),
    await limit('login', email, 5, 15 * MINUTE),
  ];
  await db();
  const user = await User.findOne({ email, status: 'active' }, { passwordHash: 1, sessionVersion: 1 }).lean();
  if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, password))) {
    throw new AppError('UNAUTHENTICATED', 'Email or password is incorrect.');
  }
  await Promise.all(attempts.map((a) => a.refund()));
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
  return { id: String(user._id), sessionVersion: user.sessionVersion };
}

// Answers the account's id.
export async function passwordSignIn(email: string, password: string): Promise<string> {
  const user = await checkPassword(email, password);
  await signIn(user);
  return user.id;
}

// "Forgot password" from the sign-in page and from the mobile app (M16, MOB-02), rate-limited. Neither says whether an
// account got a link (M19 §11).
export async function requestResetLink(email: string): Promise<void> {
  await limit('reset-ip', await clientIp(), 20, 60 * MINUTE);
  await limit('reset', email, 3, 60 * MINUTE);
  await db();
  const user = await User.findOne(
    { email, status: { $in: ['active', 'invited'] } },
    { name: 1, email: 1, sessionVersion: 1 },
  ).lean();
  if (!user) return;
  await queueResetLink({ id: String(user._id), name: user.name, email, sessionVersion: user.sessionVersion });
}

// The workspaces keep a copy of the name and the e-mail for their lists (M19 §5.2); an account's own are its memberships
// everywhere.
export async function copyToMemberships(
  userId: string,
  changed: { name: string } | { email: string },
  session?: ClientSession,
): Promise<void> {
  await acrossWorkspaces(() => Membership.updateMany({ userId }, { $set: changed }, { session }));
}

// Sets a password from a reset or invitation link (the page and, M16 MOB-02, the mobile app) and activates an invited
// account. M19 (J3): the invitation's page also asks the person's name, which replaces the one whoever invited them
// typed, on the account and on each of its memberships; without one (the mobile app) the name stays. Null when the link
// has expired or was used.
export async function setPasswordWithToken(
  token: string,
  password: string,
  name?: string,
): Promise<{ id: string; sessionVersion: number } | null> {
  const data = await readToken(token, ['reset', 'invite']);
  if (!data) return null;
  await db();
  const pending = { _id: data.uid, sessionVersion: data.sv, status: { $in: ['active', 'invited'] as const } };
  const user = await User.findOne(pending, { email: 1, status: 1 }).lean();
  if (!user) return null;
  if (password.toLowerCase() === user.email)
    throw new AppError('VALIDATION', 'Your password must not be your email address.');
  // Conditional on the token's sessionVersion, so a link works once even when two requests race.
  const updated = await User.findOneAndUpdate(
    pending,
    {
      $set: { passwordHash: await hashPassword(password), status: 'active', ...(name ? { name } : {}) },
      $inc: { sessionVersion: 1 },
    },
    { projection: { sessionVersion: 1 }, returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  if (name) await copyToMemberships(data.uid, { name });
  await writeAudit({
    actorId: data.uid,
    action: 'user.password_changed',
    entity: 'user',
    entityId: data.uid,
    before: { status: user.status },
    after: { status: 'active' },
  });
  return { id: data.uid, sessionVersion: updated.sessionVersion };
}
