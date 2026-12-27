import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { env } from '@/lib/env';
import { log } from '@/lib/log';

// M21 (STO-04, J2 step 6): the link of the payment page on the main site. Nobody is signed in there: the link is
// sealed, names one order of one workspace, and is good for half an hour. It opens no session.

const LINK_SEC = 30 * 60;
const ID = /^[a-f\d]{24}$/;
const PayLink = z.object({ purpose: z.literal('pay'), order: z.string().regex(ID), ws: z.string().regex(ID) });

export const sealPayLink = (orderId: string, workspaceId: string) =>
  sealData({ purpose: 'pay', order: orderId, ws: workspaceId }, { password: env().SESSION_PASSWORD, ttl: LINK_SEC });

// A link that is altered, not of this kind, or over half an hour old reads as null.
export async function openPayLink(seal: string): Promise<{ orderId: string; workspaceId: string } | null> {
  const data = await unsealData(seal, {
    password: env().SESSION_PASSWORD,
    ttl: LINK_SEC,
    onUnsealError: (reason, error) => {
      if (reason !== 'expired') log.warn('payment link rejected', { reason, error });
    },
  });
  const parsed = PayLink.safeParse(data);
  return parsed.success ? { orderId: parsed.data.order, workspaceId: parsed.data.ws } : null;
}
