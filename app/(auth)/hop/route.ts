import { cookies } from 'next/headers';
import { workspaceUrl } from '@/lib/auth/address';
import { hopCookie, newHopState } from '@/lib/auth/hop';
import { hereUrl, requestHost, schoolOf } from '@/lib/auth/host';
import { getViewer } from '@/lib/auth/session';
import { env } from '@/lib/env';
import { NextPath } from '@/lib/schemas/auth';

// M19 T7b (§8.10, step 1), on a workspace's address: someone already signed in here goes on to `next`; anyone else is
// sent to the main site to be recognised, with a state that only this browser holds.
export async function GET(request: Request): Promise<Response> {
  const place = await requestHost();
  if (place?.kind.at !== 'address') return Response.redirect(new URL('/login', env().APP_URL), 303);
  const { slug } = place.kind;
  const asked = NextPath.safeParse(new URL(request.url).searchParams.get('next'));
  const next = asked.success ? asked.data : '/home';
  // M25 (SIT-03): a hop begun at the address of a workspace that has its own domain begins there, so that the state
  // this browser holds and the session it gets are of one host.
  const school = await schoolOf(slug);
  if (school?.domain && school.domain !== place.host) {
    return Response.redirect(workspaceUrl(school, `/hop?next=${encodeURIComponent(next)}`), 308);
  }
  if (await getViewer()) return Response.redirect(hereUrl(place, next), 303);
  const state = newHopState();
  const cookie = hopCookie();
  (await cookies()).set(cookie.name, state, cookie.options);
  const issue = new URL('/hop/issue', env().APP_URL);
  issue.search = new URLSearchParams({ to: slug, state, next }).toString();
  return Response.redirect(issue, 303);
}
