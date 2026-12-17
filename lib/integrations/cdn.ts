import 'server-only';
import { z } from 'zod';
import { env } from '@/lib/env';
import { log } from '@/lib/log';

// M19b (EDG-03, 02 §6.5): Cloudflare's cache in front of the main site. Next cannot clear a CDN, so this does, by the
// `Cache-Tag` a cacheable response carries: one tag clears every copy, whatever its query string. Cloudflare advises
// clearing by tag or file rather than everything, which would also drop the build's files that never change.
// developers.cloudflare.com/api/resources/cache/methods/purge/: up to 100 tags a request on every plan.
const API = 'https://api.cloudflare.com/client/v4/zones';
export const EDGE_TAGS_PER_REQUEST = 100;

const Answer = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })),
});

// Without a zone and a token (a development machine) nothing is cached at an edge, so nothing is sent. A refusal
// throws, so the deploy or the job that asked is seen to fail.
export async function clearEdge(tags: string[]): Promise<'cleared' | 'not set up'> {
  const { CLOUDFLARE_ZONE_ID: zone, CLOUDFLARE_API_TOKEN: token } = env();
  if (!zone || !token) {
    log.info('edge not set up: nothing cleared', { tags });
    return 'not set up';
  }
  for (let at = 0; at < tags.length; at += EDGE_TAGS_PER_REQUEST) {
    const response = await fetch(`${API}/${zone}/purge_cache`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ tags: tags.slice(at, at + EDGE_TAGS_PER_REQUEST) }),
    });
    const answer = Answer.safeParse(await response.json().catch(() => null));
    if (!response.ok || !answer.success || !answer.data.success) {
      const errors = answer.success ? answer.data.errors.map((e) => `${e.code} ${e.message}`).join('; ') : '';
      throw new Error(`Cloudflare refused to clear the edge: ${response.status} ${errors}`);
    }
  }
  return 'cleared';
}
