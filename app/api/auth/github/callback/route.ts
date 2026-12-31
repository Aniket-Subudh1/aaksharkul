import { writeAudit } from '@/lib/audit';
import { workspaceUrl } from '@/lib/auth/address';
import { requestHost, schoolOf } from '@/lib/auth/host';
import { getViewer } from '@/lib/auth/session';
import { readToken } from '@/lib/auth/tokens';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { exchangeOAuthCode } from '@/lib/integrations/github';
import { log } from '@/lib/log';
import { User } from '@/lib/models/user';

// M07 T4: GitHub sends the user back here with a code and the state startGithubLink sealed. The state must name
// this browser's user at their current session version; the account's id and login are kept, unless another LMS user
// has already linked that account. T7b: GitHub knows only the main site; a link started at a workspace's address (the
// state names it) is passed on there, where the student is signed in, and ends on that address's profile.
export async function GET(request: Request): Promise<Response> {
  const asked = new URL(request.url);
  const params = asked.searchParams;
  const code = params.get('code');
  const state = await readToken(params.get('state') ?? '', ['github', 'github-app']);
  const place = await requestHost();
  const slug = state?.purpose === 'github' ? state.slug : undefined;
  // The workspace as a link names it: on its own domain while it has one.
  const there = slug ? ((await schoolOf(slug)) ?? { slug }) : null;
  if (there && place?.kind.at === 'main') {
    return Response.redirect(workspaceUrl(there, `${asked.pathname}${asked.search}`), 302);
  }
  const back = (result: 'linked' | 'taken' | 'failed') =>
    Response.redirect(
      there ? workspaceUrl(there, `/profile?github=${result}`) : new URL(`/profile?github=${result}`, env().APP_URL),
      302,
    );
  if (slug && (place?.kind.at !== 'address' || place.kind.slug !== slug)) return back('failed');
  // M16 (MOB-03): a link started in the mobile app comes back in a browser without
  // the LMS cookie, so its sealed state alone names the student (still checked against their sessionVersion below).
  let userId: string;
  if (state?.purpose === 'github-app') {
    userId = state.uid;
  } else {
    const viewer = await getViewer();
    if (!viewer) return Response.redirect(new URL('/login', env().APP_URL), 302);
    userId = viewer.id;
  }
  if (!code || !state || state.uid !== userId) return back('failed');
  await db();
  const user = await User.findById(userId, { sessionVersion: 1 }).lean();
  if (!user || user.sessionVersion !== state.sv) return back('failed');
  let account: { id: number; login: string };
  try {
    account = await exchangeOAuthCode(code);
  } catch (error) {
    log.warn('github link failed', { userId, error });
    return back('failed');
  }
  if (await User.exists({ 'github.id': account.id, _id: { $ne: userId } })) return back('taken');
  await User.updateOne({ _id: userId }, { $set: { github: { ...account, linkedAt: new Date() } } });
  await writeAudit({
    actorId: userId,
    action: 'user.github_linked',
    entity: 'user',
    entityId: userId,
    after: { login: account.login },
  });
  return back('linked');
}
