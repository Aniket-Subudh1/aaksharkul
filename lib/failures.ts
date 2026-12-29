import 'server-only';
import { log } from '@/lib/log';
import { nearRedis } from '@/lib/queue';

// M26 (LCH-03): how many errors of ours there were, by the minute, for the platform's alerts. What a person did
// wrong (an `AppError`) is not one.

const MINUTES = 5;
const keyOf = (minute: number) => `failures:${minute}`;
const minuteNow = () => Math.floor(Date.now() / 60_000);

// The request has failed already: that it could not be counted changes nothing for whoever made it.
export async function countFailure(): Promise<void> {
  const key = keyOf(minuteNow());
  await nearRedis()
    .multi()
    .incr(key)
    .expire(key, (MINUTES + 1) * 60)
    .exec()
    .catch((error: unknown) => log.warn('an error was not counted', { error }));
}

export async function failuresLately(): Promise<number> {
  const now = minuteNow();
  const counts = await nearRedis().mget(Array.from({ length: MINUTES }, (_, i) => keyOf(now - i)));
  return counts.reduce((sum, count) => sum + Number(count ?? 0), 0);
}
