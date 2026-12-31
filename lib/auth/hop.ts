import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { hostCookie } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { log } from '@/lib/log';
import { nearRedis } from '@/lib/queue';

// M19 T7b (LRN-06, §8.10): the hop takes someone signed in on the main site to a workspace's address, signed in there,
// with nothing typed. The address sets a random state in a cookie of its own; the main site seals who it is for, that
// address and that state for a minute; the address checks all three and lets each token in once.

const HOP_SEC = 60;
const STATE_SEC = 10 * 60;
const SPENT_MS = 2 * 60_000;

export const hopCookie = () => ({
  name: hostCookie('lms_hop', env().APP_URL),
  options: {
    httpOnly: true,
    secure: new URL(env().APP_URL).protocol === 'https:',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: STATE_SEC,
  },
});

export const HopState = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const newHopState = () => randomBytes(16).toString('base64url');

const Hop = z.object({
  purpose: z.literal('hop'),
  uid: z.string(),
  sv: z.number().int(),
  slug: z.string(),
  state: HopState,
  next: z.string(),
  jti: z.string(),
  // When it was issued (ms): the seal allows a minute of clock skew past its own time to live, so the minute is kept
  // here, exactly.
  at: z.number().int(),
});
export type Hop = z.infer<typeof Hop>;

export function sealHop(hop: Omit<Hop, 'purpose' | 'jti' | 'at'>): Promise<string> {
  return sealData(
    { ...hop, purpose: 'hop', jti: randomUUID(), at: Date.now() },
    { password: env().SESSION_PASSWORD, ttl: HOP_SEC },
  );
}

// A token that is altered, not a hop's, or more than a minute old reads as null.
export async function openHop(token: string): Promise<Hop | null> {
  const data = await unsealData(token, {
    password: env().SESSION_PASSWORD,
    ttl: HOP_SEC,
    onUnsealError: (reason, error) => {
      if (reason !== 'expired') log.warn('hop token rejected', { reason, error });
    },
  });
  const parsed = Hop.safeParse(data);
  return parsed.success && Date.now() - parsed.data.at <= HOP_SEC * 1000 ? parsed.data : null;
}

// True the first time a token is used, false after: a link that leaks lets nobody in a second time.
export async function spendHop(jti: string): Promise<boolean> {
  return (await nearRedis().set(`hop:${jti}`, '1', 'PX', SPENT_MS, 'NX')) === 'OK';
}
