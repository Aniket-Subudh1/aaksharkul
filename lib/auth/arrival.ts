import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { hostCookie } from '@/lib/domain/hosts';
import { env } from '@/lib/env';
import { log } from '@/lib/log';

// M21 (STO-07, D13): the marketplace brought this browser to a workspace's address. A card's link carries a sealed
// note of which workspace and when, good for an hour; the address keeps it in a cookie of its own, sealed again, and
// the checkout reads it to tell a marketplace sale from the workspace's own. It says nothing about the person, and
// forging it could only move the fee between the platform and the workspace: so it is a cookie of that host alone,
// which no other site under a workspace's own domain can replace.

const LINK_SEC = 60 * 60;
// The longest the own-link window may be set to (`rules.linkDays`); the rule itself counts the days.
const KEPT_SEC = 90 * 24 * 60 * 60;

const Arrival = z.object({
  purpose: z.literal('market'),
  ws: z.string().regex(/^[a-f\d]{24}$/),
  at: z.number().int(),
});

export const arrivalCookie = () => ({
  name: hostCookie('aak_market', env().APP_URL),
  options: {
    httpOnly: true,
    secure: new URL(env().APP_URL).protocol === 'https:',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: KEPT_SEC,
  },
});

const seal = (ws: string, at: number, ttl: number) =>
  sealData({ purpose: 'market', ws, at }, { password: env().SESSION_PASSWORD, ttl });

// A note that is altered, not of this kind, or past its time reads as null.
async function open(token: string, ttl: number): Promise<{ ws: string; at: number } | null> {
  const data = await unsealData(token, {
    password: env().SESSION_PASSWORD,
    ttl,
    onUnsealError: (reason, error) => {
      if (reason !== 'expired') log.warn('marketplace arrival rejected', { reason, error });
    },
  });
  const parsed = Arrival.safeParse(data);
  return parsed.success ? { ws: parsed.data.ws, at: parsed.data.at } : null;
}

// For the link of a marketplace card.
export const sealArrival = (workspaceId: string, now: number) => seal(workspaceId, now, LINK_SEC);

// The cookie's value for a link's note, or null for a note that is not ours or is over an hour old.
export async function keepArrival(link: string): Promise<string | null> {
  const arrival = await open(link, LINK_SEC);
  return arrival && seal(arrival.ws, arrival.at, KEPT_SEC);
}

// When the marketplace brought this browser to this workspace, from the cookie's value; null if it never did.
export async function readArrival(kept: string | undefined, workspaceId: string): Promise<Date | null> {
  const arrival = kept ? await open(kept, KEPT_SEC) : null;
  return arrival && arrival.ws === workspaceId ? new Date(arrival.at) : null;
}
