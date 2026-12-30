import 'server-only';
import { isValidObjectId } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { viewerHas } from '@/lib/auth/modules';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { maskEmail } from '@/lib/domain/test-links';
import { githubConfigured } from '@/lib/integrations/github';
import { Intake } from '@/lib/models/intake';
import { Otp } from '@/lib/models/otp';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';

// M19 (WSP-01, J1): a sign-up waiting for its code, for the page's second step. The address is half hidden, as anyone
// with the page's address can open it. Null once it is gone: confirmed, or an hour after the last code.
export async function getPendingSignup(otpId: string): Promise<{ email: string } | null> {
  if (!isValidObjectId(otpId)) return null;
  await db();
  const otp = await Otp.findOne({ _id: otpId, purpose: 'signup', expiresAt: { $gt: new Date() } }, { email: 1 }).lean();
  return otp && { email: maskEmail(otp.email) };
}

export type GithubLink = { ready: boolean; login: string | null; linkedAt: Date | null };

// M07 T4 (P5): the viewer's linked GitHub account, by which their commits in a project repository count as theirs.
export async function getGithubLink(): Promise<GithubLink> {
  const viewer = await requireViewer('account');
  await db();
  const user = await User.findById(viewer.id, { github: 1 }).lean();
  return { ready: githubConfigured(), login: user?.github?.login ?? null, linkedAt: user?.github?.linkedAt ?? null };
}

// M21 (STO-20, D23): for a learner at a workspace's address who gave a phone number: its last four digits, and
// whether this workspace may see it. Null for anyone else, and for an account with no number.
export async function getPhoneSharing(): Promise<{ ending: string; shared: boolean; school: string } | null> {
  const viewer = await requireViewer('account');
  if (!viewer.learner || !viewer.workspace) return null;
  await db();
  const [user, membership] = await Promise.all([
    User.findById(viewer.id, { phone: 1 }).lean(),
    Membership.findOne({ userId: viewer.id }, { phoneShared: 1 }).lean(),
  ]);
  if (!user?.phone || !membership) return null;
  return { ending: user.phone.slice(-4), shared: membership.phoneShared, school: viewer.workspace.name };
}

// M24 (UNI-01, UNI-06): what a university keeps about the viewer as its student, their APAAR id in full: it is their
// own. Null for anyone else.
export async function getOwnPlace(): Promise<{
  rollNo: string | null;
  batch: string | null;
  apaarId: string | null;
} | null> {
  const viewer = await requireViewer('account');
  if (!viewerHas(viewer, 'structure') || !viewer.membership?.presets.includes('student')) return null;
  await db();
  const member = await Membership.findOne(
    { userId: viewer.id },
    { rollNo: 1, intakeId: 1, section: 1, apaarId: 1 },
  ).lean();
  if (!member) return null;
  const intake = member.intakeId ? await Intake.findById(member.intakeId, { name: 1 }).lean() : null;
  return {
    rollNo: member.rollNo ?? null,
    batch: intake && [intake.name, member.section].filter(Boolean).join(' '),
    apaarId: member.apaarId ?? null,
  };
}

// The learner's own tick: whether the workspace they are at may see their phone number. Off until they say so.
export async function sharePhoneHere(viewer: Viewer, share: boolean): Promise<void> {
  if (!viewer.learner || !viewer.workspace) throw new AppError('NOT_FOUND', 'Open this at your school’s address.');
  await db();
  await Membership.updateOne({ userId: viewer.id }, { $set: { phoneShared: share } });
}

// The account's own writes, from the Profile page and (M16, MOB-01) the mobile app. Callers pass the signed-in
// viewer; each returns what the caller needs to keep this device signed in.

// Ends every other session; the new sessionVersion lets the caller re-sign this one.
export async function changeOwnPassword(viewer: Viewer, current: string, password: string): Promise<number> {
  if (password.toLowerCase() === viewer.email) {
    throw new AppError('VALIDATION', 'Your password must not be your email address.');
  }
  await db();
  const user = await User.findById(viewer.id, { passwordHash: 1 }).lean();
  if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, current))) {
    throw new AppError('VALIDATION', 'Your current password is incorrect.');
  }
  const updated = await User.findByIdAndUpdate(
    viewer.id,
    { $set: { passwordHash: await hashPassword(password) }, $inc: { sessionVersion: 1 } },
    { projection: { sessionVersion: 1 }, returnDocument: 'after' },
  ).lean();
  if (!updated) throw new AppError('NOT_FOUND', 'Your account no longer exists.');
  await writeAudit({ actorId: viewer.id, action: 'user.password_changed', entity: 'user', entityId: viewer.id });
  return updated.sessionVersion;
}

export async function revokeOwnSessions(viewer: Viewer): Promise<void> {
  await db();
  await User.updateOne({ _id: viewer.id }, { $inc: { sessionVersion: 1 } });
  await writeAudit({ actorId: viewer.id, action: 'user.sessions_revoked', entity: 'user', entityId: viewer.id });
}

export async function unlinkOwnGithub(viewer: Viewer): Promise<void> {
  await db();
  const user = await User.findByIdAndUpdate(viewer.id, { $unset: { github: 1 } }, { projection: { github: 1 } }).lean();
  if (user?.github) {
    await writeAudit({
      actorId: viewer.id,
      action: 'user.github_unlinked',
      entity: 'user',
      entityId: viewer.id,
      before: { login: user.github.login },
    });
  }
}
