import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { isValidObjectId, type ClientSession } from 'mongoose';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { writeAudit } from '@/lib/audit';
import { codeHash, codeMatches, newCode, OTP_TRIES, OTP_TTL_MS } from '@/lib/auth/otp';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { signIn } from '@/lib/auth/session';
import { queueResetLink, readToken } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { deviceCodeEmail } from '@/lib/domain/email-templates';
import { activeOn } from '@/lib/domain/membership';
import { grantsOf } from '@/lib/domain/permissions';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Otp } from '@/lib/models/otp';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { clientIp, limit } from '@/lib/rate-limit';
import { acrossWorkspaces } from '@/lib/tenancy';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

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

// Answers the account's id once signed in. M19 T9 (WSP-19, §8.12): someone with the most power on a browser we have
// not seen is not signed in yet: a code goes to their e-mail, and the answer is the code's id.
export async function passwordSignIn(email: string, password: string): Promise<{ id: string } | { otpId: string }> {
  const user = await checkPassword(email, password);
  if ((await holdsMost(user.id)) && !(await knowsBrowser(user, Date.now()))) {
    return { otpId: await sendDeviceCode(user.id, email) };
  }
  await signIn(user);
  return { id: user.id };
}

// A platform role, or in a workspace that is not suspended the Owner or Admin preset or a role that may change the bank
// account. 'platform' remembers a browser for 12 hours, the others for 180 days.
export async function holdsMost(userId: string): Promise<'platform' | 'workspace' | null> {
  await db();
  const account = await User.findById(userId, { platformRoles: 1 }).lean();
  if ((account?.platformRoles ?? []).length > 0) return 'platform';
  const memberships = await acrossWorkspaces(() =>
    Membership.find({ userId, ...activeOn(new Date()) }, { workspaceId: 1, roleIds: 1 }).lean(),
  );
  if (memberships.length === 0) return null;
  const [open, roles] = await Promise.all([
    Workspace.find({ _id: { $in: memberships.map((m) => m.workspaceId) }, status: 'active' }, { _id: 1 }).lean(),
    acrossWorkspaces(() =>
      Role.find(
        { _id: { $in: memberships.flatMap((m) => m.roleIds) } },
        { workspaceId: 1, preset: 1, permissions: 1 },
      ).lean(),
    ),
  ]);
  const active = new Set(open.map((w) => String(w._id)));
  const strong = (role: (typeof roles)[number]) =>
    role.preset === 'owner' || role.preset === 'admin' || grantsOf([role]).has('store.payouts');
  return roles.some((role) => active.has(String(role.workspaceId)) && strong(role)) ? 'workspace' : null;
}

// The browsers where such an account typed its code, sealed in one cookie: for each account its id, the sessionVersion
// it was at (a new password forgets every browser) and until when. At most five accounts.
const KNOWN = 'lms_known';
const KNOWN_SEC = 180 * 24 * 60 * 60;
const Known = z.object({
  list: z.array(z.object({ u: z.string(), v: z.number().int(), until: z.number().int() })).max(5),
});
type KnownList = z.infer<typeof Known>['list'];

async function knownList(now: number): Promise<KnownList> {
  const sealed = (await cookies()).get(KNOWN)?.value;
  if (!sealed) return [];
  // A cookie that was changed, or sealed with an older key, unseals to nothing.
  const read = Known.safeParse(await unsealData(sealed, { password: env().SESSION_PASSWORD, ttl: KNOWN_SEC }));
  return read.success ? read.data.list.filter((k) => k.until > now) : [];
}

async function knowsBrowser(user: { id: string; sessionVersion: number }, now: number): Promise<boolean> {
  return (await knownList(now)).some((k) => k.u === user.id && k.v === user.sessionVersion);
}

async function rememberBrowser(user: { id: string; sessionVersion: number }, forMs: number, now: number) {
  const list = [
    ...(await knownList(now)).filter((k) => k.u !== user.id),
    { u: user.id, v: user.sessionVersion, until: now + forMs },
  ].slice(-5);
  (await cookies()).set(KNOWN, await sealData({ list }, { password: env().SESSION_PASSWORD, ttl: KNOWN_SEC }), {
    httpOnly: true,
    secure: new URL(env().APP_URL).protocol === 'https:',
    sameSite: 'lax',
    path: '/',
    maxAge: KNOWN_SEC,
  });
}

async function sendDeviceCode(userId: string, email: string): Promise<string> {
  await limit('device', userId, 5, 15 * MINUTE);
  const account = await User.findById(userId, { name: 1 }).lean();
  const code = newCode();
  const now = Date.now();
  const otp = await Otp.findOneAndUpdate(
    { email, purpose: 'device', contextId: userId },
    {
      $set: {
        name: account?.name ?? email,
        codeHash: codeHash(email, userId, code),
        attempts: 0,
        sentAt: new Date(now),
        expiresAt: new Date(now + OTP_TTL_MS),
      },
    },
    { upsert: true, returnDocument: 'after', projection: { _id: 1 } },
  ).lean();
  if (!otp) throw new AppError('INTERNAL', 'The code could not be saved. Try again.');
  const otpId = String(otp._id);
  const mail = deviceCodeEmail({
    to: email,
    name: account?.name ?? email,
    code,
    link: new URL(`/login/code?otp=${otpId}`, env().APP_URL).href,
  });
  await mailQueue().add('send', mail, { jobId: `mail-device-${otpId}-${now}`, ...CODE_FIRST });
  return otpId;
}

// The code waiting on this page: to whom it went, for "we sent a code to a•••@example.com".
export async function pendingDevice(otpId: string): Promise<{ email: string } | null> {
  if (!isValidObjectId(otpId)) return null;
  await db();
  const otp = await Otp.findOne({ _id: otpId, purpose: 'device', expiresAt: { $gt: new Date() } }, { email: 1 }).lean();
  return otp && { email: otp.email };
}

// Five tries, each counted before the check so parallel guesses share them; used once. The right code signs in and
// remembers this browser. Answers the account's id.
export async function confirmDeviceCode(otpId: string, code: string): Promise<string> {
  await limit('device-verify-ip', await clientIp(), 30, 15 * MINUTE);
  await db();
  const otp = await Otp.findOneAndUpdate(
    { _id: otpId, purpose: 'device', expiresAt: { $gt: new Date() }, attempts: { $lt: OTP_TRIES } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  const expired = 'This code has expired. Sign in again for a new one.';
  if (!otp?.contextId) {
    const spent = await Otp.exists({ _id: otpId, purpose: 'device', attempts: { $gte: OTP_TRIES } });
    throw new AppError(
      'CLOSED',
      spent ? 'There are no tries left for that code. Sign in again for a new one.' : expired,
    );
  }
  const userId = String(otp.contextId);
  if (!codeMatches(otp.codeHash, otp.email, userId, code)) {
    const left = OTP_TRIES - otp.attempts;
    throw new AppError('VALIDATION', 'That code is not right.', {
      code: [left > 0 ? `You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'No tries left. Sign in again.'],
    });
  }
  if (!(await Otp.findOneAndDelete({ _id: otp._id }, { projection: { _id: 1 } }).lean())) {
    throw new AppError('CLOSED', expired);
  }
  const account = await User.findOne({ _id: userId, status: 'active' }, { sessionVersion: 1 }).lean();
  if (!account) throw new AppError('CLOSED', expired);
  const user = { id: userId, sessionVersion: account.sessionVersion };
  const now = Date.now();
  await rememberBrowser(user, (await holdsMost(userId)) === 'platform' ? 12 * HOUR : 180 * DAY, now);
  await signIn(user);
  return userId;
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
  changed: { name: string } | { email: string; bouncedAt: null },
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
