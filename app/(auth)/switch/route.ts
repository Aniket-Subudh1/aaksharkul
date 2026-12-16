import { getViewer, setWorkspace } from '@/lib/auth/session';
import { enterWorkspace } from '@/lib/data/workspaces';
import { env } from '@/lib/env';
import { NextPath } from '@/lib/schemas/auth';

// M19 (§7.2, J6): `/switch?w=<address>&next=<path>` makes that workspace the one this browser works in and opens `next`
// (a path on this site; Home otherwise). It answers with a redirect, so the page opens in a request of its own, which
// reads the viewer in the workspace just entered. Not a member: the page that says so.
export async function GET(request: Request): Promise<Response> {
  const asked = new URL(request.url);
  const slug = asked.searchParams.get('w') ?? '';
  const next = NextPath.safeParse(asked.searchParams.get('next'));
  const to = (path: string) => Response.redirect(new URL(path, env().APP_URL), 303);
  const viewer = await getViewer();
  if (!viewer) return to(`/login?next=${encodeURIComponent(`${asked.pathname}${asked.search}`)}`);
  const entered = await enterWorkspace(viewer.id, slug);
  if (!entered || !('id' in entered)) return to(`/not-a-member?w=${encodeURIComponent(slug)}`);
  await setWorkspace(entered.id);
  return to(next.success ? next.data : '/home');
}
