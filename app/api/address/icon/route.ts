import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool } from '@/lib/auth/host';
import { env } from '@/lib/env';

// M19 T7b (§7.11): the tab's icon at a workspace's address is its kind's building; `proxy.ts` sends the icons' paths
// here. An address nobody has shows ours.
export async function GET(): Promise<Response> {
  const place = await hostSchool();
  return Response.redirect(
    place
      ? workspaceUrl(place.school.slug, `/art/tile-${place.school.kind}.webp`)
      : new URL('/icon.png', env().APP_URL),
    302,
  );
}
