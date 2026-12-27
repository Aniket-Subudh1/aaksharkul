import { cookies } from 'next/headers';
import { workspaceUrl } from '@/lib/auth/address';
import { hopCookie, openHop, spendHop } from '@/lib/auth/hop';
import { requestHost, schoolOf } from '@/lib/auth/host';
import { joinForSale } from '@/lib/auth/learner-sign-in';
import { sameSecret } from '@/lib/auth/otp';
import { loadViewer, signInAt } from '@/lib/auth/session';
import { env } from '@/lib/env';

// M19 T7b (§8.10, step 3), on the address: the token opens, names this address, carries the state this browser holds
// (so nobody is signed in as someone else by a link they were sent), and has not been used. Then the session here, and
// on to `next`. Anything wrong ends at this address's sign-in, with no word about why.
export async function GET(request: Request): Promise<Response> {
  const place = await requestHost();
  if (place?.kind.at !== 'address') return Response.redirect(new URL('/login', env().APP_URL), 303);
  const { slug } = place.kind;
  const jar = await cookies();
  const cookie = hopCookie();
  const held = jar.get(cookie.name)?.value;
  jar.set(cookie.name, '', { ...cookie.options, maxAge: 0 });
  const hop = await openHop(new URL(request.url).searchParams.get('token') ?? '');
  const mine = hop !== null && hop.slug === slug && held !== undefined && sameSecret(hop.state, held);
  // M21 (J3): whoever comes for a page on sale and is not of this workspace yet becomes one of its students.
  const school = mine ? await schoolOf(slug) : null;
  if (mine && school) await joinForSale(school.id, hop.uid, hop.next);
  const ok = mine && (await loadViewer(hop.uid, hop.sv, { slug })) !== null && (await spendHop(hop.jti));
  if (!ok) return Response.redirect(workspaceUrl(slug, '/login'), 303);
  await signInAt({ id: hop.uid, sessionVersion: hop.sv }, { host: place.host, shared: false });
  return Response.redirect(workspaceUrl(slug, hop.next), 303);
}
