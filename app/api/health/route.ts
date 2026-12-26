import { connection } from 'next/server';
import { db } from '@/lib/db';
import { log } from '@/lib/log';
import { nearRedis, redis } from '@/lib/queue';

const TIMEOUT_MS = 2000;

// `ms` is the check's round trip, so one request shows how far this process is from each store (M18).
async function status(part: string, check: () => Promise<unknown>): Promise<{ state: 'up' | 'down'; ms: number }> {
  let timer: NodeJS.Timeout | undefined;
  const started = performance.now();
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
      }),
    ]);
    return { state: 'up', ms: Math.round(performance.now() - started) };
  } catch (error) {
    log.warn('health check failed', { part, error });
    return { state: 'down', ms: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  await connection();
  const [mongo, cache, near] = await Promise.all([
    status('mongo', async () => {
      const database = (await db()).connection.db;
      if (!database) throw new Error('no database handle');
      await database.admin().ping();
    }),
    status('redis', () => redis().ping()),
    // The Redis a click waits for (M18b); the same one as above where no other is named.
    status('near redis', () => nearRedis().ping()),
  ]);
  const ok = mongo.state === 'up' && cache.state === 'up' && near.state === 'up';
  return Response.json(
    {
      ok,
      mongo: mongo.state,
      redis: cache.state,
      nearRedis: near.state,
      mongoMs: mongo.ms,
      redisMs: cache.ms,
      nearRedisMs: near.ms,
    },
    { status: ok ? 200 : 503 },
  );
}
