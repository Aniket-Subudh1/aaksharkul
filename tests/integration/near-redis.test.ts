import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, it } from 'vitest';

// M18b (SPD-05, AC-M18b-04): what a click needs of Redis goes to the one beside the server, and the queues' Redis is
// not asked. The near one is this Redis's database 9: emptied here, so never one a part of the suite works in.
const NEAR = 'redis://localhost:6379/9';
// Named before the settings are read, which the shared setup does when it connects.
process.env.REDIS_FAST_URL = NEAR;
let near: Redis;
let far: Redis;

beforeAll(async () => {
  near = new Redis(NEAR);
  far = new Redis(process.env.REDIS_URL ?? '');
  await near.flushdb();
});

afterAll(async () => {
  // The files after this one share its process: they count on the queues' Redis again.
  delete process.env.REDIS_FAST_URL;
  await near.flushdb();
  await Promise.all([near.quit(), far.quit()]);
});

it('keeps counts, marks, spent links and sign-outs beside the server', async () => {
  const { limit } = await import('@/lib/rate-limit');
  const { expireTags, TAG_KEY } = await import('@/lib/cache-tags');
  const { spendHop } = await import('@/lib/auth/hop');
  const { revokeMobileToken } = await import('@/lib/mobile/session');
  const jti = `near-${Date.now()}`;

  await limit('near-test', jti, 5, 60_000);
  await expireTags([`tag-${jti}`]);
  expect(await spendHop(jti)).toBe(true);
  expect(await spendHop(jti)).toBe(false);
  await revokeMobileToken({
    purpose: 'mobile',
    uid: 'a'.repeat(24),
    sv: 0,
    ws: 'b'.repeat(24),
    jti,
    exp: Date.now() + 60_000,
  });

  const names = [`${TAG_KEY}tag-${jti}`, `hop:${jti}`, `mobile-revoked:${jti}`];
  expect(await near.exists(...names)).toBe(3);
  expect(await near.keys(`rl:near-test:${jti}:*`)).toHaveLength(1);
  expect(await far.exists(...names)).toBe(0);
  expect(await far.keys(`rl:near-test:${jti}:*`)).toEqual([]);
});
