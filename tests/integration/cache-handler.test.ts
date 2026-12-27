import { afterAll, describe, expect, it } from 'vitest';
import { areTagsExpired } from 'next/dist/server/lib/incremental-cache/tags-manifest.external';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { nearRedis } from '@/lib/queue';
import handler from '../../cache-handler.mjs';

// M21: what the worker or another web process expires is forgotten here too: the data kept by our handler, and the
// finished pages Next keeps itself, which it checks against its own list of tags (a page taken off sale is one).
afterAll(async () => {
  await nearRedis().quit();
});

const entry = (tag: string) => ({
  value: new Response('kept').body ?? new ReadableStream(),
  tags: [tag],
  stale: 300,
  timestamp: Date.now(),
  expire: 3_600,
  revalidate: 60,
});

describe('a tag expired elsewhere', () => {
  it('is forgotten by the data here and by the finished pages, and no other tag is', async () => {
    const [gone, stays] = [cacheTags.listing('gone'), cacheTags.listing('stays')];
    await handler.set('gone', Promise.resolve(entry(gone)));
    await handler.set('stays', Promise.resolve(entry(stays)));
    const made = Date.now();
    // The handler listens from its first use; the message is lost if it is sent before.
    await expect
      .poll(() =>
        nearRedis()
          .pubsub('NUMSUB', 'lms:cache:expired')
          .then(([, n]) => Number(n)),
      )
      .toBeGreaterThan(0);
    expect(areTagsExpired([gone], made - 1)).toBe(false);

    await expireTags([gone]);
    await expect.poll(() => areTagsExpired([gone], made - 1)).toBe(true);
    expect(await handler.get('gone', [])).toBeUndefined();
    expect(areTagsExpired([stays], made - 1)).toBe(false);
    expect(await handler.get('stays', [])).toBeDefined();
    // A page made after the change is good again.
    expect(areTagsExpired([gone], Date.now() + 1)).toBe(false);
  });
});
