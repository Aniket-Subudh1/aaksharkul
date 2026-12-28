import { previewFor } from '@/lib/data/store-public';
import { presignDownload } from '@/lib/integrations/storage';

// M22: the picture a free preview shows before it plays, for anyone, as a cover is (/api/covers). Every other lesson's
// is a file of its course (/api/files).
export async function GET(
  _request: Request,
  context: RouteContext<'/api/video/[lessonId]/picture'>,
): Promise<Response> {
  const picture = (await previewFor((await context.params).lessonId))?.picture;
  if (!picture) return new Response(null, { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: await presignDownload(picture, 'lesson.jpg'), 'Cache-Control': 'public, max-age=300' },
  });
}
