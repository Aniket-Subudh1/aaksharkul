import { connection } from 'next/server';
import { addressClosed, domainKnown, movedTo, schoolOf } from '@/lib/auth/host';
import { classifyHost, normalizeHost } from '@/lib/domain/hosts';
import { env } from '@/lib/env';

// M19 T7b (Q12): the server's Caddy asks here before it fetches a certificate for an address it has not served yet
// (on-demand TLS under the wildcard record), so a certificate is only ever asked for a workspace that exists, a
// suspended one included (J14 says it is closed). M25: and for a workspace's own domain, from the moment its record at
// the domain's provider was seen right. Any other name is refused and costs nothing.
//
// The server asks on this machine, by its number. A request that came by a name of the site, an address or a
// workspace's domain is somebody else's, and learns nothing of which names are on their way.
export async function GET(request: Request): Promise<Response> {
  await connection();
  const { APP_URL, SITE_DOMAIN } = env();
  const main = new URL(APP_URL).hostname;
  const by = normalizeHost(request.headers.get('x-forwarded-host')?.split(',')[0] ?? request.headers.get('host'));
  if (by && classifyHost(by, main, SITE_DOMAIN)) return new Response(null, { status: 404 });
  const host = normalizeHost(new URL(request.url).searchParams.get('domain'));
  const place = host && classifyHost(host, main, SITE_DOMAIN);
  if (place?.at === 'own') return new Response(null, { status: (await domainKnown(place.host)) ? 200 : 404 });
  if (!place || place.at !== 'address') return new Response(null, { status: 404 });
  const known =
    (await schoolOf(place.slug)) !== null ||
    (await addressClosed(place.slug)) ||
    // M20: an old address still leads to the new one for 90 days, so it keeps its certificate.
    (await movedTo(place.slug, new Date())) !== null;
  return new Response(null, { status: known ? 200 : 404 });
}
