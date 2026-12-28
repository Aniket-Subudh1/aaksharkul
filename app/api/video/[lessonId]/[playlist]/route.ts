import { z } from 'zod';
import { getViewer, loadViewer, type Viewer } from '@/lib/auth/session';
import { openVideoTicket, sealVideoTicket } from '@/lib/auth/tokens';
import { getPlayback, keepPlaying, playlistOf, startPlayback } from '@/lib/data/video';
import { playlistEntries, rewritePlaylist, segmentExpirySec } from '@/lib/domain/video';
import { AppError } from '@/lib/errors';
import { presignMany } from '@/lib/integrations/storage';
import { clientIp, limit } from '@/lib/rate-limit';
import { objectId } from '@/lib/schemas/common';
import type { VideoTicket } from '@/lib/schemas/video';

// M22 (VID-01, VID-03, VID-06): the lists a video is played from, for `hls.js`, a phone's own player and the student
// app. `master.m3u8` names the qualities, each by a sealed ticket to its own list (`480p.m3u8`), which names the pieces
// by links to storage that end a little after each would be watched. No bytes of a video pass through here, and the
// file a teacher uploaded is never named.

const Params = z.object({ lessonId: objectId, playlist: z.string().regex(/^(?:master|\d{2,4}p)\.m3u8$/) });
const Query = z.object({
  // The id the web's player gave its playback; the app's ticket to start; the ticket to a quality's list.
  p: z.uuid().optional(),
  t: z.string().max(2000).optional(),
  k: z.string().max(2000).optional(),
});

const refuse = (status: 400 | 403 | 404) => new Response(null, { status });
const list = (text: string) =>
  new Response(text, {
    headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'private, no-store' },
  });

// The app's learner by the check every session passes, and only in the workspace the ticket was made in.
async function viewerOf({ session }: Pick<VideoTicket, 'session'>): Promise<Viewer | null> {
  if (!session) return getViewer();
  const viewer = await loadViewer(session.uid, session.sv, { ws: session.ws, learner: true });
  return viewer?.workspace?.id === session.ws ? viewer : null;
}

// Whoever is signed out counts by their network, which on mobile data many share.
const count = async (name: string, viewer: Viewer | null, max: number) =>
  limit(name, viewer?.id ?? (await clientIp()), viewer ? max : 10 * max, 10 * 60_000);

async function qualities(lessonId: string, { p, t }: z.infer<typeof Query>): Promise<Response> {
  const ticket = t ? await openVideoTicket(t) : null;
  if (t && (ticket?.purpose !== 'video-start' || ticket.lessonId !== lessonId)) return refuse(403);
  const viewer = await viewerOf(ticket ?? {});
  await count('video-start', viewer, 60);
  const playback = await getPlayback(viewer, lessonId);
  if (!playback) return refuse(404);
  const pid = playback.as === 'learner' ? (ticket?.pid ?? p) : undefined;
  if (viewer && playback.as === 'learner') {
    if (!pid) return refuse(400);
    if ((await startPlayback(playback.workspaceId, viewer.id, pid)) === 'stopped') return refuse(403);
  }
  const master = await playlistOf(playback, 'master');
  if (!master) return refuse(404);
  const { ladder, durationSec } = playback;
  const media = { purpose: 'video-media', lessonId, ladder, pid, session: ticket?.session } as const;
  const k = await sealVideoTicket(media, segmentExpirySec(durationSec));
  return list(rewritePlaylist(master.text, (uri) => `${uri}?k=${encodeURIComponent(k)}`));
}

async function pieces(lessonId: string, quality: string, { k }: z.infer<typeof Query>): Promise<Response> {
  const ticket = k ? await openVideoTicket(k) : null;
  if (ticket?.purpose !== 'video-media' || ticket.lessonId !== lessonId) return refuse(403);
  const viewer = await viewerOf(ticket);
  await count('video-playlist', viewer, 300);
  const playback = await getPlayback(viewer, lessonId);
  if (!playback) return refuse(404);
  // A learner's list counts as hearing from the device it plays on.
  if (playback.as === 'learner' && (!ticket.pid || (await keepPlaying(ticket.pid)) === 'stopped')) return refuse(403);
  const found = await playlistOf({ ...playback, ladder: ticket.ladder }, quality);
  if (!found) return refuse(404);
  const entries = playlistEntries(found.text);
  const last = entries.at(-1)?.startSec ?? 0;
  // The file that opens a quality holds no picture and may be asked for again at any moment.
  const links = await presignMany(
    entries.map(({ uri, startSec, endSec }) => ({
      key: found.prefix + uri,
      expiresIn: segmentExpirySec(endSec === 0 ? last : startSec),
    })),
  );
  const linkOf = new Map(entries.map(({ uri }, i) => [uri, links[i]]));
  return list(rewritePlaylist(found.text, (uri) => linkOf.get(uri) ?? uri));
}

export async function GET(
  request: Request,
  context: RouteContext<'/api/video/[lessonId]/[playlist]'>,
): Promise<Response> {
  const params = Params.safeParse(await context.params);
  if (!params.success) return refuse(404);
  const query = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return refuse(400);
  const { lessonId, playlist } = params.data;
  const name = playlist.slice(0, -'.m3u8'.length);
  try {
    return await (name === 'master' ? qualities(lessonId, query.data) : pieces(lessonId, name, query.data));
  } catch (error) {
    if (error instanceof AppError && error.code === 'RATE_LIMITED') return new Response(null, { status: 429 });
    throw error;
  }
}
