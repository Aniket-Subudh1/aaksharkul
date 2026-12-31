import { workspaceUrl } from '@/lib/auth/address';
import { sealArrival } from '@/lib/auth/arrival';
import { getViewer } from '@/lib/auth/session';
import { marketLink } from '@/lib/data/store-public';
import { env } from '@/lib/env';

// M21 (STO-07, J3): where a card of the marketplace leads. It notes, sealed, that the marketplace brought this
// browser, and opens the page on its workspace's own address; someone signed in here arrives signed in there (the
// hop, M19 §8.10). A page that is not on sale leads back to the marketplace.
export async function GET(_request: Request, context: RouteContext<'/explore/go/[listingId]'>): Promise<Response> {
  const to = await marketLink((await context.params).listingId);
  if (!to) return Response.redirect(new URL('/explore', env().APP_URL), 302);
  const page = `/c/${to.page}?m=${encodeURIComponent(await sealArrival(to.workspaceId, Date.now()))}`;
  const path = (await getViewer()) ? `/hop?next=${encodeURIComponent(page)}` : page;
  return Response.redirect(workspaceUrl({ slug: to.workspace, domain: to.domain }, path), 302);
}
