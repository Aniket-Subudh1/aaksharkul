import { previewFor } from '@/lib/data/store-public';
import { presignDownload } from '@/lib/integrations/storage';

// M21 (STO-01): a free preview's video, for anyone, signed in or not. Only a published lesson marked as a preview,
// of a course on sale, is served: a 10-minute presigned GET (S6: no bytes through Next).
export async function GET(_request: Request, context: RouteContext<'/api/previews/[lessonId]'>): Promise<Response> {
  const file = await previewFor((await context.params).lessonId);
  if (!file) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: await presignDownload(file.fileKey, file.name), 'Cache-Control': 'public, max-age=300' },
  });
}
