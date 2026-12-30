import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { loadViewer, type Viewer } from '@/lib/auth/session';
import { workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { MOBILE_SESSION_SEC } from '@/lib/domain/session-age';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { Intake } from '@/lib/models/intake';
import { Device } from '@/lib/models/device';
import { Membership } from '@/lib/models/membership';
import { Program } from '@/lib/models/program';
import { User } from '@/lib/models/user';
import { nearRedis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';

// M16 (MOB-01): the student mobile app's session. A sealed bearer token instead of
// the browser's cookie; it lives 12 h (MOBILE_SESSION_SEC) and passes the same check (`loadViewer`: active account,
// current sessionVersion), so "Sign out everywhere" and a password change end it too. Signing out one device puts its
// `jti` on a Redis deny list until the token would have expired.

const TokenData = z.object({
  purpose: z.literal('mobile'),
  uid: z.string(),
  sv: z.number().int(),
  // M19: the workspace the app works in; another one needs another token (POST me/workspace).
  ws: z.string(),
  jti: z.string(),
  exp: z.number().int(),
});
export type MobileToken = z.infer<typeof TokenData>;

const revokedKey = (jti: string) => `mobile-revoked:${jti}`;

export type Me = {
  id: string;
  name: string;
  // T7b (LRN-07): a student who signs in with an ID and a PIN has no e-mail, and has `loginId`.
  email: string | null;
  loginId: string | null;
  rollNo: string | null;
  program: string | null;
  batch: string | null;
  section: string | null;
  github: { login: string } | null;
  workspace: { slug: string; name: string };
  // The workspaces the student learns in, the one used last first.
  workspaces: { slug: string; name: string }[];
};

export type MobileSession = { token: string; expiresAt: string; user: Me };

// Where an account may use the app: the workspaces it holds the Student role in.
export const learningWorkspaces = async (userId: string) => (await workspacesOf(userId)).filter((w) => w.learns);

// The account, with the details its workspace keeps about the student (M19: on the membership).
export async function getMe(viewer: Viewer): Promise<Me> {
  const workspace = viewer.workspace;
  if (!workspace) throw new Error(`signed-in user ${viewer.id} has no workspace`);
  await db();
  return withWorkspace(workspace.id, async () => {
    const [user, learning, member] = await Promise.all([
      User.findById(viewer.id, { 'github.login': 1 }).lean(),
      learningWorkspaces(viewer.id),
      Membership.findOne({ userId: viewer.id }, { rollNo: 1, programId: 1, intakeId: 1, section: 1 }).lean(),
    ]);
    const [program, intake] = await Promise.all([
      member?.programId ? Program.findById(member.programId, { code: 1, name: 1 }).lean() : null,
      member?.intakeId ? Intake.findById(member.intakeId, { name: 1 }).lean() : null,
    ]);
    return {
      id: viewer.id,
      name: viewer.name,
      email: viewer.email,
      loginId: viewer.membership?.loginId ?? null,
      rollNo: member?.rollNo ?? null,
      program: program ? `${program.code} · ${program.name}` : null,
      batch: intake?.name ?? null,
      section: member?.section ?? null,
      github: user?.github ? { login: user.github.login } : null,
      workspace: { slug: workspace.slug, name: workspace.name },
      workspaces: learning.map(({ slug, name }) => ({ slug, name })),
    };
  });
}

export async function startMobileSession(
  user: { id: string; sessionVersion: number },
  viewer: Viewer,
): Promise<MobileSession> {
  const exp = Date.now() + MOBILE_SESSION_SEC * 1000;
  if (!viewer.workspace) throw new Error(`signed-in user ${viewer.id} has no workspace`);
  const data: MobileToken = {
    purpose: 'mobile',
    uid: user.id,
    sv: user.sessionVersion,
    ws: viewer.workspace.id,
    jti: crypto.randomUUID(),
    exp,
  };
  const token = await sealData(data, { password: env().SESSION_PASSWORD, ttl: MOBILE_SESSION_SEC });
  return { token, expiresAt: new Date(exp).toISOString(), user: await getMe(viewer) };
}

// The signed-in student behind `Authorization: Bearer <token>`, or null. Only Students hold a mobile token, and an
// account that no longer holds the preset in its workspace is refused like a signed-out one.
export async function readMobileToken(header: string): Promise<{ viewer: Viewer; token: MobileToken } | null> {
  const sealed = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!sealed) return null;
  const parsed = TokenData.safeParse(
    await unsealData(sealed, {
      password: env().SESSION_PASSWORD,
      ttl: MOBILE_SESSION_SEC,
      onUnsealError: (reason, error) => {
        if (reason !== 'expired') log.warn('mobile token rejected', { reason, error });
      },
    }),
  );
  if (!parsed.success || parsed.data.exp <= Date.now()) return null;
  const token = parsed.data;
  if (await nearRedis().exists(revokedKey(token.jti))) return null;
  const viewer = await loadViewer(token.uid, token.sv, { ws: token.ws, learner: true });
  if (viewer?.workspace?.id !== token.ws || !viewer.membership?.presets.includes('student')) return null;
  return { viewer, token };
}

export async function revokeMobileToken(token: MobileToken): Promise<void> {
  const leftMs = token.exp - Date.now();
  if (leftMs > 0) await nearRedis().set(revokedKey(token.jti), '1', 'PX', leftMs);
  // MOB-08: a signed-out phone gets no more notifications.
  await Device.deleteMany({ jti: token.jti });
}

// MOB-08: this phone's push token, for this session. The app sends it on every start while signed in, so a phone that
// changes hands, signs in again or gets a new token is brought up to date; the row ends with the session.
export async function registerDevice(
  token: MobileToken,
  device: { pushToken: string; platform: 'ios' | 'android' },
): Promise<void> {
  await Device.updateOne(
    { token: device.pushToken },
    {
      $set: {
        userId: token.uid,
        platform: device.platform,
        jti: token.jti,
        sv: token.sv,
        expiresAt: new Date(token.exp),
      },
    },
    { upsert: true },
  );
}
