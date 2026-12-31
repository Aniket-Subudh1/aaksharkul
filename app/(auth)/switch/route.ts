import { workspaceUrl } from '@/lib/auth/address';
import { requestHost } from '@/lib/auth/host';
import { getViewer, setWorkspace } from '@/lib/auth/session';
import { enterWorkspace, workspacesOf } from '@/lib/data/workspaces';
import { env } from '@/lib/env';
import { NextPath } from '@/lib/schemas/auth';

// M19 (§7.2, J6): `/switch?w=<address>&next=<path>` makes that workspace the one this browser works in and opens `next`
// (a path on this site; Home otherwise). It answers with a redirect, so the page opens in a request of its own, which
// reads the viewer in the workspace just entered. Not a member: the page that says so. T7b: it runs on the main site; a
// workspace where the person only studies is at its own address, reached through the hop (§8.10).
export async function GET(request: Request): Promise<Response> {
  const asked = new URL(request.url);
  const slug = asked.searchParams.get('w') ?? '';
  const parsed = NextPath.safeParse(asked.searchParams.get('next'));
  const next = parsed.success ? parsed.data : '/home';
  const to = (path: string) => Response.redirect(new URL(path, env().APP_URL), 303);
  if ((await requestHost())?.kind.at !== 'main') return to(`${asked.pathname}${asked.search}`);
  const viewer = await getViewer();
  if (!viewer) return to(`/login?next=${encodeURIComponent(`${asked.pathname}${asked.search}`)}`);
  const entered = await enterWorkspace(viewer.id, slug);
  if (!entered || !('id' in entered)) return to(`/not-a-member?w=${encodeURIComponent(slug)}`);
  const there = (await workspacesOf(viewer.id)).find((w) => w.id === entered.id);
  if (there && !there.listed) {
    return Response.redirect(workspaceUrl(there, `/hop?next=${encodeURIComponent(next)}`), 303);
  }
  await setWorkspace(entered.id);
  return to(next);
}
