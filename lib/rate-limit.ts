import 'server-only';
import { headers } from 'next/headers';
import { AppError } from '@/lib/errors';
import { redis } from '@/lib/queue';

// Returns `refund`: an attempt is counted before the check (so parallel guesses are limited) and a caller that
// limits failures only (login) gives the slot back on success.
export async function limit(name: string, subject: string, max: number, windowMs: number) {
  const key = `rl:${name}:${subject}:${Math.floor(Date.now() / windowMs)}`;
  const count = await redis().incr(key);
  if (count === 1) await redis().pexpire(key, windowMs);
  if (count > max) {
    const leftMs = windowMs - (Date.now() % windowMs);
    const minutes = Math.ceil(leftMs / 60_000);
    throw new AppError(
      'RATE_LIMITED',
      `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      undefined,
      Math.ceil(leftMs / 1000),
    );
  }
  return { refund: () => redis().multi().decr(key).pexpire(key, windowMs).exec() };
}

// Counts in the same windows as `limit` without refusing: the caller decides what a count over its limit means. `by`
// counts a whole list at once; 0 only reads, and a negative number takes back what was not used.
export async function tally(name: string, subject: string, windowMs: number, by = 1): Promise<number> {
  const key = `rl:${name}:${subject}:${Math.floor(Date.now() / windowMs)}`;
  if (by === 0) return Number((await redis().get(key)) ?? 0);
  const count = await redis().incrby(key, by);
  if (count === by) await redis().pexpire(key, windowMs);
  return count;
}

// Forgets this window's count of one subject.
export async function forget(name: string, subject: string, windowMs: number): Promise<void> {
  await redis().del(`rl:${name}:${subject}:${Math.floor(Date.now() / windowMs)}`);
}

// The load balancer overwrites X-Forwarded-For; Next fills it from the socket when it is absent.
export async function clientIp(): Promise<string> {
  return (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}
