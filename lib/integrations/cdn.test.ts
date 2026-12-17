import { afterEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({
  CLOUDFLARE_ZONE_ID: 'zone-1' as string | undefined,
  CLOUDFLARE_API_TOKEN: 'token-1' as string | undefined,
}));
vi.mock('@/lib/env', () => ({ env: () => settings }));

const { clearEdge } = await import('./cdn');

function answer(status: number, body: unknown) {
  // A new answer for every request: a body is read once.
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));
}
const ok = { success: true, errors: [], messages: [], result: { id: 'p1' } };

afterEach(() => {
  vi.restoreAllMocks();
  settings.CLOUDFLARE_ZONE_ID = 'zone-1';
  settings.CLOUDFLARE_API_TOKEN = 'token-1';
});

describe('clearEdge', () => {
  it('asks Cloudflare to purge the zone by tag, with the token', async () => {
    const fetch = answer(200, ok);
    expect(await clearEdge(['deploy'])).toBe('cleared');
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.cloudflare.com/client/v4/zones/zone-1/purge_cache');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token-1');
    expect(JSON.parse(String(init?.body))).toEqual({ tags: ['deploy'] });
  });

  it('sends at most 100 tags a request', async () => {
    const fetch = answer(200, ok);
    await clearEdge(Array.from({ length: 150 }, (_, i) => `t${i}`));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).tags).toHaveLength(50);
  });

  it('sends nothing without the zone and the token', async () => {
    const fetch = answer(200, ok);
    settings.CLOUDFLARE_API_TOKEN = undefined;
    expect(await clearEdge(['deploy'])).toBe('not set up');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('throws when Cloudflare refuses, also inside a 200', async () => {
    answer(403, { success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null });
    await expect(clearEdge(['deploy'])).rejects.toThrow('403 10000 Authentication error');
    answer(200, { success: false, errors: [{ code: 1016, message: 'some tags were rejected' }], result: null });
    await expect(clearEdge(['deploy'])).rejects.toThrow('1016');
  });
});
