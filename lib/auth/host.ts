import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { classifyHost, normalizeHost, type HostKind } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

export type RequestHost = { host: string; kind: HostKind };

// M19 T7b (02 §8.5): the host the person typed. `x-forwarded-host` first, then `host`: the order Next uses to check a
// Server Action's origin, so the workspace and that check always read the same host. The proxy in front overwrites
// `x-forwarded-host` (03 §8.5). Null for a host that is neither the main site nor one of the addresses.
export const requestHost = cache(async (): Promise<RequestHost | null> => {
  const sent = await headers();
  const host = normalizeHost(sent.get('x-forwarded-host')?.split(',')[0] ?? sent.get('host'));
  if (!host) return null;
  const { APP_URL, SITE_DOMAIN } = env();
  const kind = classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN);
  return kind && { host, kind };
});
