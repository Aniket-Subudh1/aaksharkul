import { cookies } from 'next/headers';
import { workspaceUrl } from '@/lib/auth/address';
import { hopCookie, newHopState } from '@/lib/auth/hop';
import { requestHost } from '@/lib/auth/host';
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
  if (await getViewer()) return Response.redirect(workspaceUrl(slug, next), 303);
  const state = newHopState();
  const cookie = hopCookie();
  (await cookies()).set(cookie.name, state, cookie.options);
  const issue = new URL('/hop/issue', env().APP_URL);
  issue.search = new URLSearchParams({ to: slug, state, next }).toString();
  return Response.redirect(issue, 303);
}
