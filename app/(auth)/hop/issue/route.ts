import { workspaceUrl } from '@/lib/auth/address';
import { HopState, sealHop } from '@/lib/auth/hop';
import { requestHost, schoolOf } from '@/lib/auth/host';
import { opensSalePage } from '@/lib/auth/learner-sign-in';
import { getViewer, session } from '@/lib/auth/session';
import { enterWorkspace } from '@/lib/data/workspaces';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { limit } from '@/lib/rate-limit';
import { NextPath } from '@/lib/schemas/auth';

// M19 T7b (§8.10, step 2), on the main site: someone signed in here, and an active member of the workspace `to` names,
// gets a token for its address that lives a minute. M21 (J3): so does someone who is not a member yet and is going to
// a page on sale there: the address makes them one of its students as it lets them in. The way back is built from the workspace's own slug, never from the
// request, so this sends nobody to another site.
export async function GET(request: Request): Promise<Response> {
  const main = (path: string) => Response.redirect(new URL(path, env().APP_URL), 303);
  if ((await requestHost())?.kind.at !== 'main') return main('/login');
  const asked = new URL(request.url);
  const to = asked.searchParams.get('to') ?? '';
  const state = HopState.safeParse(asked.searchParams.get('state'));
  const next = NextPath.safeParse(asked.searchParams.get('next'));
  const viewer = await getViewer();
  const { sv } = await session();
  if (!viewer || sv === undefined) return main(`/login?next=${encodeURIComponent(`${asked.pathname}${asked.search}`)}`);
  if (!state.success) return main('/learning');
  try {
    await limit('hop', viewer.id, 60, 60 * 60_000);
  } catch (error) {
    if (error instanceof AppError && error.code === 'RATE_LIMITED') return new Response(error.message, { status: 429 });
    throw error;
  }
  const entered = await enterWorkspace(viewer.id, to);
  const member = entered !== null && 'id' in entered;
  const school = entered && !member && next.success ? await schoolOf(to) : null;
  const buying = school !== null && next.success && (await opensSalePage(school.id, next.data));
  if (!member && !buying) return main(`/not-a-member?w=${encodeURIComponent(to)}`);
  const token = await sealHop({
    uid: viewer.id,
    sv,
    slug: to,
    state: state.data,
    next: next.success ? next.data : '/home',
  });
  const there = (await schoolOf(to)) ?? { slug: to };
  return Response.redirect(workspaceUrl(there, `/hop/finish?token=${encodeURIComponent(token)}`), 303);
}
