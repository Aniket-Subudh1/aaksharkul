import { requestHost } from '@/lib/auth/host';
import { sitePictureAt } from '@/lib/data/sites';
import { presignDownload } from '@/lib/integrations/storage';

// M25 (SIT-04): a picture of the landing page published at this address, for anyone. Only a picture the published
// page uses is served, by the file's own id: a 10-minute presigned GET, which a browser may ask for again after five
// (S6: no bytes through Next).
export async function GET(_request: Request, context: RouteContext<'/api/address/picture/[id]'>): Promise<Response> {
  const place = await requestHost();
  const key = place?.kind.at === 'address' ? await sitePictureAt(place.kind.slug, (await context.params).id) : null;
  if (!key) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: await presignDownload(key, 'picture'), 'Cache-Control': 'public, max-age=300' },
  });
}
