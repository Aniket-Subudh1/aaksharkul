import { workspaceUrl } from '@/lib/auth/address';
import { hostSchool } from '@/lib/auth/host';
import { env } from '@/lib/env';

// M19 T7b (§7.11): the tab's icon at a workspace's address is its kind's building; `proxy.ts` sends the icons' paths
// here. An address nobody has shows ours. Kept for a day, by Cloudflare too: a test's page asks our server for nothing
// (M20c).
export async function GET(): Promise<Response> {
  const place = await hostSchool();
  const Location = place
    ? workspaceUrl(place.school.slug, `/art/tile-${place.school.kind}.webp`)
    : new URL('/icon.png', env().APP_URL).href;
  return new Response(null, { status: 302, headers: { Location, 'Cache-Control': 'public, max-age=86400' } });
}
