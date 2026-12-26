import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/queue', () => ({ redis: () => ({}), nearRedis: () => ({}) }));

describe('cache tags', () => {
  it('speaks on the channel and under the keys the cache handler listens to', async () => {
    const app = await import('@/lib/cache-tags');
    const handler = await import('../cache-handler.mjs');
    expect(app.CHANNEL).toBe(handler.CHANNEL);
    expect(app.TAG_KEY).toBe(handler.TAG_KEY);
    expect(app.TAG_TTL_SECONDS).toBe(handler.TAG_TTL_SECONDS);
    expect(app.BROWSER_ONLY).toBe(handler.BROWSER_ONLY);
  });
});
