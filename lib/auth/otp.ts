import 'server-only';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '@/lib/env';

// TP-03: a 6-digit email code. Only its keyed hash is stored, bound to the address and to what it was asked for (a
// guest's link id, a learner's workspace id, or SIGNUP), so a leaked database row neither reveals the code nor works for
// anything else: a code asked for at one workspace's address does nothing at another.
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_TRIES = 5;
// M19 (WSP-01): the key a sign-up's code is bound to, in place of a link's id. A sign-up's row stays an hour, so a new
// code can be sent without typing everything again, and a new code may be asked for a minute after the last.
export const SIGNUP = 'signup';
export const SIGNUP_ROW_MS = 60 * 60_000;
export const RESEND_AFTER_MS = 60_000;

const digest = (value: string) => createHmac('sha256', env().SESSION_PASSWORD).update(value).digest();

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function codeHash(email: string, contextId: string, code: string): string {
  return digest(`otp:${email}:${contextId}:${code}`).toString('hex');
}

export function codeMatches(hash: string, email: string, contextId: string, code: string): boolean {
  return timingSafeEqual(Buffer.from(hash, 'hex'), digest(`otp:${email}:${contextId}:${code}`));
}

// A link's access code, compared in constant time (both sides hashed, so their lengths match).
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(digest(`code:${a}`), digest(`code:${b}`));
}
