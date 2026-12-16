import 'server-only';
import type { Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import type { School } from '@/lib/auth/host';
import { codeHash, codeMatches, newCode, OTP_TRIES, OTP_TTL_MS, RESEND_AFTER_MS, SIGNUP_ROW_MS } from '@/lib/auth/otp';
import { renameEverywhere } from '@/lib/auth/sign-in';
import { db, isDuplicateKey } from '@/lib/db';
import { learnerCodeEmail } from '@/lib/domain/email-templates';
import { addressUrl } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Otp } from '@/lib/models/otp';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { clientIp, limit, tally } from '@/lib/rate-limit';
import type { WorkspaceKind } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';

// M19 T7b (LRN-02, LRN-05, LRN-08; §8.9): a student signs in at a workspace's address with an e-mail and the code sent to
// it. Until the code is right, every e-mail gets the same answer, known, unknown or turned off, so the page never says who
// studies where. Used by the address's sign-in page and the student app; each signs in in its own way.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// A class shares one network: it may ask for this many codes a quarter-hour, and get this many wrong.
const CODES_PER_NETWORK = 300;
const WRONG_PER_NETWORK = 60;
// Codes an hour to people a workspace does not know yet: enough for a class's first day, too few to make the platform
// a way of mailing strangers.
export const NEW_PEOPLE_AN_HOUR: Record<WorkspaceKind, number> = { individual: 200, institute: 2000, university: 2000 };

export const codeStep = (otpId: string, next?: string) =>
  `/login?otp=${otpId}${next ? `&next=${encodeURIComponent(next)}` : ''}`;

// A code goes out unless the account is turned off, or the workspace has mailed too many strangers this hour.
async function mayMail(school: School, email: string): Promise<boolean> {
  const account = await User.findOne({ email }, { status: 1 }).lean();
  if (account?.status === 'disabled') return false;
  const known = account && (await withWorkspace(school.id, () => Membership.exists({ userId: account._id })));
  return Boolean(known) || (await tally('learner-code-new', school.id, HOUR)) <= NEW_PEOPLE_AN_HOUR[school.kind];
}

async function mailCode(school: School, otpId: string, email: string, code: string, next?: string): Promise<void> {
  if (!(await mayMail(school, email))) return;
  const { APP_URL, SITE_DOMAIN } = env();
  const link = addressUrl(school.slug, codeStep(otpId, next), APP_URL, SITE_DOMAIN);
  await mailQueue().add('send', learnerCodeEmail({ to: email, code, school, link }), {
    jobId: `mail-learner-${otpId}-${Date.now()}`,
    ...CODE_FIRST,
  });
}

// Past the hour's codes to strangers the code step says so to everyone, so it never tells who is known.
export async function codesBusy(school: School): Promise<boolean> {
  return (await tally('learner-code-new', school.id, HOUR, false)) > NEW_PEOPLE_AN_HOUR[school.kind];
}

// The code step's row: only the code's hash, bound to this workspace; a new code may follow a minute after the last.
export async function sendCode(school: School, email: string, shared: boolean, next?: string): Promise<string> {
  await limit('learner-code', email, 5, 15 * MINUTE);
  await limit('learner-code-ip', `${await clientIp()}:${school.id}`, CODES_PER_NETWORK, 15 * MINUTE);
  await db();
  const code = newCode();
  const now = Date.now();
  const otp = await Otp.findOneAndUpdate(
    { email, purpose: 'learner', contextId: school.id },
    {
      $set: {
        codeHash: codeHash(email, school.id, code),
        shared,
        attempts: 0,
        sentAt: new Date(now),
        expiresAt: new Date(now + SIGNUP_ROW_MS),
      },
    },
    { upsert: true, returnDocument: 'after', projection: { _id: 1 } },
  ).lean();
  if (!otp) throw new AppError('INTERNAL', 'The code could not be saved. Try again.');
  const otpId = String(otp._id);
  await mailCode(school, otpId, email, code, next);
  return otpId;
}

export async function resendCode(school: School, otpId: string, next?: string): Promise<void> {
  await db();
  const otp = await Otp.findOne(
    { _id: otpId, purpose: 'learner', contextId: school.id },
    { email: 1, sentAt: 1 },
  ).lean();
  if (!otp) throw new AppError('CLOSED', 'This sign-in has expired. Start again.');
  await limit('learner-code', otp.email, 5, 15 * MINUTE);
  if (otp.sentAt && Date.now() - otp.sentAt.getTime() < RESEND_AFTER_MS) {
    throw new AppError('RATE_LIMITED', 'Wait a minute after the last code before asking for another.');
  }
  const code = newCode();
  const now = Date.now();
  await Otp.updateOne(
    { _id: otp._id },
    {
      $set: {
        codeHash: codeHash(otp.email, school.id, code),
        attempts: 0,
        sentAt: new Date(now),
        expiresAt: new Date(now + SIGNUP_ROW_MS),
      },
    },
  );
  await mailCode(school, otpId, otp.email, code, next);
}

type Signed = { user: { id: string; sessionVersion: number }; shared: boolean };

// The right code, then, in order (§8.9): a turned-off account is refused; someone suspended, or not added where only
// added people may join, is told so; someone new gives their name with the code (the try is given back meanwhile);
// then the account is made or finished without a password, a student's membership is made where anyone may join, and
// the caller signs the person in.
export async function confirmCode(
  school: School,
  input: { otpId: string; code: string; name?: string },
): Promise<Signed | { needsName: true }> {
  const tries = await limit('learner-verify-ip', `${await clientIp()}:${school.id}`, WRONG_PER_NETWORK, 15 * MINUTE);
  await db();
  const otp = await Otp.findOneAndUpdate(
    {
      _id: input.otpId,
      purpose: 'learner',
      contextId: school.id,
      sentAt: { $gt: new Date(Date.now() - OTP_TTL_MS) },
      attempts: { $lt: OTP_TRIES },
    },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!otp) throw new AppError('CLOSED', 'This code has expired or had too many tries. Send a new one.');
  if (!codeMatches(otp.codeHash, otp.email, school.id, input.code)) {
    const left = OTP_TRIES - otp.attempts;
    throw new AppError('VALIDATION', 'That code is not right.', {
      code: [left > 0 ? `You have ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'No tries left. Send a new code.'],
    });
  }
  await tries.refund();
  const account = await User.findOne({ email: otp.email }, { status: 1, sessionVersion: 1 }).lean();
  const membership =
    account &&
    (await withWorkspace(school.id, () => Membership.findOne({ userId: account._id }, { status: 1 }).lean()));
  const refuse = async (message: string) => {
    await Otp.deleteOne({ _id: otp._id });
    return new AppError('FORBIDDEN', message);
  };
  if (account?.status === 'disabled') throw await refuse('This account has been turned off.');
  if (membership && membership.status !== 'active') {
    throw await refuse(`${school.name} has paused your access. Ask them about it.`);
  }
  if (!membership && school.joining === 'added') {
    throw await refuse(`You have not been added to ${school.name} yet. Ask them to add ${otp.email}.`);
  }
  if (account?.status !== 'active' && !input.name) {
    await Otp.updateOne({ _id: otp._id }, { $inc: { attempts: -1 } });
    return { needsName: true };
  }
  // Used once: a confirmation racing this one finds nothing.
  if (!(await Otp.findOneAndDelete({ _id: otp._id }, { projection: { _id: 1 } }).lean())) {
    throw new AppError('CLOSED', 'This code has expired or had too many tries. Send a new one.');
  }
  const user = await accountFor(otp.email, account, input.name);
  await withWorkspace(school.id, () => (membership ? markUsed(user.id) : join(user.id)));
  return { user, shared: otp.shared === true };
}

type Account = { _id: Types.ObjectId; status: string; sessionVersion: number };

// The account behind the e-mail: one in use is only marked as signed in; otherwise it is made now, or an invited one is
// finished, in both cases with the name typed and no password (people who teach set theirs on the main site).
async function accountFor(
  email: string,
  account: Account | null,
  name: string | undefined,
): Promise<{ id: string; sessionVersion: number }> {
  const now = new Date();
  if (account?.status === 'active') {
    await User.updateOne({ _id: account._id }, { $set: { lastLoginAt: now } });
    return { id: String(account._id), sessionVersion: account.sessionVersion };
  }
  if (!name) throw new AppError('VALIDATION', 'Please correct the highlighted fields.', { name: ['Enter your name.'] });
  if (account) {
    const done = await User.findOneAndUpdate(
      { _id: account._id, status: 'invited' },
      { $set: { status: 'active', name, lastLoginAt: now } },
      { returnDocument: 'after', projection: { sessionVersion: 1 } },
    ).lean();
    if (!done) throw new AppError('CLOSED', 'This account changed meanwhile. Sign in again.');
    const id = String(done._id);
    await renameEverywhere(id, name);
    await writeAudit({ actorId: id, action: 'user.invitation_accepted', entity: 'user', entityId: id });
    return { id, sessionVersion: done.sessionVersion };
  }
  try {
    const made = await User.create({ name, email, status: 'active', lastLoginAt: now });
    const id = String(made._id);
    await writeAudit({ actorId: id, action: 'user.signed_up', entity: 'user', entityId: id });
    return { id, sessionVersion: made.sessionVersion };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError('CLOSED', 'This e-mail was registered meanwhile. Send a new code.');
  }
}

async function markUsed(userId: string): Promise<void> {
  await Membership.updateOne({ userId }, { $set: { lastUsedAt: new Date() } });
}

// Where anyone may join, someone new to the workspace becomes one of its students.
async function join(userId: string): Promise<void> {
  const [student, user] = await Promise.all([
    Role.findOne({ preset: 'student' }, { _id: 1 }).lean(),
    User.findById(userId, { name: 1, email: 1 }).lean(),
  ]);
  if (!student || !user) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
  const added = await Membership.updateOne(
    { userId },
    {
      $set: { lastUsedAt: new Date() },
      $setOnInsert: { name: user.name, email: user.email, roleIds: [student._id], addedBy: userId },
    },
    { upsert: true },
  );
  if (added.upsertedCount === 0) return;
  await writeAudit({
    actorId: userId,
    action: 'member.add',
    entity: 'user',
    entityId: userId,
    after: { roleIds: [String(student._id)], joinedBy: 'code' },
  });
}
