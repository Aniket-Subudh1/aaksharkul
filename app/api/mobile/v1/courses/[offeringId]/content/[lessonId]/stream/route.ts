import { sealVideoTicket } from '@/lib/auth/tokens';
import { getLesson } from '@/lib/data/content';
import { getSettings } from '@/lib/data/settings';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { studentRoute } from '@/lib/mobile/route';

const START_SEC = 5 * 60;

// M22 (VID-03, VID-04, VID-05): what the app plays a video from, asked for each time Play is pressed: the address of its
// lists, which opens within five minutes, the playback's id for "still playing", and the text that moves over it. The
// device is counted when the address is opened, not here.
export const GET = studentRoute(async ({ token }, _request, { offeringId, lessonId }) => {
  const [{ stream, watermark }, { devicesAtOnce }] = await Promise.all([
    getLesson(offeringId, lessonId),
    getSettings('video'),
  ]);
  if (stream?.status !== 'ready') throw new AppError('NOT_FOUND', 'Not found.');
  const playbackId = crypto.randomUUID();
  const session = { uid: token.uid, sv: token.sv, ws: token.ws };
  const ticket = await sealVideoTicket({ purpose: 'video-start', lessonId, pid: playbackId, session }, START_SEC);
  const url = new URL(`/api/video/${lessonId}/master.m3u8`, env().APP_URL);
  url.searchParams.set('t', ticket);
  return Response.json({ url: url.href, playbackId, watermark, heights: stream.heights, devicesAtOnce });
});
