import { z } from 'zod';
import { keepPlaying } from '@/lib/data/video';

// M22 (VID-05, VID-11): "still playing", every half minute from every video a learner plays, and whether another device
// took its place. It costs one trip to the Redis beside the server, and asks for no session: the playback's id is its
// own, and says nothing to anyone else.
export async function POST(request: Request): Promise<Response> {
  const playbackId = z.uuid().safeParse(new URL(request.url).searchParams.get('p'));
  if (!playbackId.success) return new Response(null, { status: 400 });
  return Response.json({ playback: await keepPlaying(playbackId.data) }, { headers: { 'Cache-Control': 'no-store' } });
}
