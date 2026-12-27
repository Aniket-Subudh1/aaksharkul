import { coverFor } from '@/lib/data/store-public';
import { presignDownload } from '@/lib/integrations/storage';

// M21 (STO-02): the picture on a card or a page that sells, for anyone. Only the cover of a page on sale is served:
// a 10-minute presigned GET, which a browser may ask for again after five (S6: no bytes through Next).
export async function GET(_request: Request, context: RouteContext<'/api/covers/[listingId]'>): Promise<Response> {
  const key = await coverFor((await context.params).listingId);
  if (!key) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: await presignDownload(key, 'cover'), 'Cache-Control': 'public, max-age=300' },
  });
}
