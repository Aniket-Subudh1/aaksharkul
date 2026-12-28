import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { db } from '@/lib/db';
import { resetEmail } from '@/lib/domain/email-templates';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { objectId } from '@/lib/schemas/common';
import { VideoTicket } from '@/lib/schemas/video';

// M07: `github` is the 10-minute state of linking a GitHub account (T4). M16 (MOB-03 on
// 26 Nov 2026): `github-app` is the same state started from the mobile app, whose browser has no LMS cookie.
const TTL_SEC = { reset: 30 * 60, invite: 7 * 24 * 60 * 60, github: 10 * 60, 'github-app': 10 * 60 } as const;
export type TokenPurpose = keyof typeof TTL_SEC;

const TokenData = z.object({
  uid: z.string(),
  sv: z.number().int(),
  purpose: z.enum(['reset', 'invite', 'github', 'github-app']),
  // T7b: a GitHub link started at a workspace's address finishes there, where the student's session is.
  slug: z.string().optional(),
});
export type TokenData = z.infer<typeof TokenData>;

export function createToken(data: TokenData): Promise<string> {
  return sealData(data, { password: env().SESSION_PASSWORD, ttl: TTL_SEC[data.purpose] });
}

// The page that sets a password accepts both token kinds, so an invitation and a reset share one link shape.
export async function passwordLink(data: TokenData): Promise<string> {
  const link = new URL('/reset-password', env().APP_URL);
  link.searchParams.set('token', await createToken(data));
  return link.href;
}

// Queues the reset email for one known user; callers decide who may ask and any rate limit.
export async function queueResetLink(user: { id: string; name: string; email: string; sessionVersion: number }) {
  const link = await passwordLink({ uid: user.id, sv: user.sessionVersion, purpose: 'reset' });
  await mailQueue().add('send', resetEmail({ to: user.email, name: user.name, link }), {
    jobId: `mail-reset-${user.id}-${Math.floor(Date.now() / 60_000)}`,
    ...CODE_FIRST,
  });
}

// An invalid, tampered or expired token is an expected outcome, reported as null.
async function open<S extends z.ZodType>(schema: S, token: string): Promise<z.infer<S> | null> {
  try {
    return schema.safeParse(await unsealData(token, { password: env().SESSION_PASSWORD })).data ?? null;
  } catch (error) {
    log.debug('token rejected', { error });
    return null;
  }
}

export async function readToken(token: string, purposes: readonly TokenPurpose[]): Promise<TokenData | null> {
  const data = await open(TokenData, token);
  return data && purposes.includes(data.purpose) ? data : null;
}

// Setting a password bumps sessionVersion, so a used (or superseded) link no longer matches its user.
export async function isTokenCurrent(data: TokenData): Promise<boolean> {
  await db();
  const user = await User.exists({ _id: data.uid, sessionVersion: data.sv, status: { $in: ['active', 'invited'] } });
  return user !== null;
}

// M22: a ticket that opens one lesson's video, for as long as its maker says.
export const sealVideoTicket = (ticket: VideoTicket, ttlSec: number): Promise<string> =>
  sealData(ticket, { password: env().SESSION_PASSWORD, ttl: ttlSec });

export const openVideoTicket = (sealed: string): Promise<VideoTicket | null> => open(VideoTicket, sealed);

// M23 (INS-06): the link in a reminder e-mail that stops them: it names one membership and signs nobody in. It has no
// end, as someone may press Unsubscribe in an old e-mail.
const StopTicket = z.object({ purpose: z.literal('reminders'), workspaceId: objectId, membershipId: objectId });

export const sealStop = (workspaceId: string, membershipId: string): Promise<string> =>
  sealData({ purpose: 'reminders', workspaceId, membershipId }, { password: env().SESSION_PASSWORD, ttl: 0 });

export const openStop = (sealed: string): Promise<z.infer<typeof StopTicket> | null> => open(StopTicket, sealed);
