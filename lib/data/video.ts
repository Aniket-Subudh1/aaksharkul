import 'server-only';
import { isValidObjectId } from 'mongoose';
import { accessEnded, contentRole } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { getSettings } from '@/lib/data/settings';
import { previewFor } from '@/lib/data/store-public';
import { db } from '@/lib/db';
import { playbacksToStop, watermarkText } from '@/lib/domain/video';
import { log } from '@/lib/log';
import { Lesson } from '@/lib/models/lesson';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { nearRedis } from '@/lib/queue';
import type { VideoLadder } from '@/lib/schemas/video';
import { withWorkspace } from '@/lib/tenancy';

// M22: what a viewer may play of a lesson's video, and as whom. The device limit and the watermark are a learner's.
export type Playback = {
  workspaceId: string;
  as: 'learner' | 'staff' | 'preview';
  fileKey: string;
  ladder: VideoLadder;
  heights: number[];
  durationSec: number;
};

const whatPlays = (
  fileKey: string,
  { ladder, heights }: { ladder: VideoLadder; heights: number[] },
  durationSec?: number | null,
) => ({ fileKey, ladder, heights, durationSec: durationSec ?? 0 });

// In the viewer's own workspace, by the part they have in the course; null for whoever has none.
async function ownPlayback(viewer: Viewer, workspaceId: string, lessonId: string): Promise<Playback | null> {
  await db();
  const lesson = await Lesson.findOne(
    { _id: lessonId, kind: 'video' },
    { offeringId: 1, published: 1, hiddenByPlatform: 1, fileKey: 1, stream: 1, durationSec: 1 },
  ).lean();
  if (!lesson?.fileKey || lesson.stream?.status !== 'ready') return null;
  const offeringId = String(lesson.offeringId);
  const role = await contentRole(viewer, offeringId);
  if (!role) return null;
  const learns = role === 'learn';
  if (learns && (!lesson.published || lesson.hiddenByPlatform || (await accessEnded(viewer.id, offeringId))))
    return null;
  return {
    workspaceId,
    as: learns ? 'learner' : 'staff',
    ...whatPlays(lesson.fileKey, lesson.stream, lesson.durationSec),
  };
}

// VID-03: asked for every list a player loads, so access that ends, a lesson taken back and a video not ready yet stop
// the next one. Otherwise a free preview of a course on sale (M21), signed in or not, in whatever workspace it is.
export async function getPlayback(viewer: Viewer | null, lessonId: string): Promise<Playback | null> {
  if (!isValidObjectId(lessonId)) return null;
  const workspaceId = viewer?.workspace?.id;
  const own = workspaceId && (await withWorkspace(workspaceId, () => ownPlayback(viewer, workspaceId, lessonId)));
  if (own) return own;
  const free = await previewFor(lessonId);
  if (free?.stream?.status !== 'ready') return null;
  return { workspaceId: free.workspaceId, as: 'preview', ...whatPlays(free.fileKey, free.stream, free.durationSec) };
}

// One list of a package, as the video tool wrote it: the qualities (`master`), or the pieces of one of them.
export async function playlistOf(
  { workspaceId, fileKey, ladder }: Pick<Playback, 'workspaceId' | 'fileKey' | 'ladder'>,
  name: string,
): Promise<{ prefix: string; text: string } | null> {
  const wanted = name === 'master' ? { master: 1 } : { rungs: { $elemMatch: { name } } };
  const found = await withWorkspace(workspaceId, () =>
    VideoPackage.findOne({ fileKey, ladder }, { prefix: 1, ...wanted }).lean(),
  );
  // A quality it does not have leaves the field out altogether.
  const text = name === 'master' ? found?.master : found?.rungs?.[0]?.text;
  return found && text ? { prefix: found.prefix, text } : null;
}

// VID-04: what moves over the picture. The number is the viewer's own, shown to them alone, so whether they share it with
// the workspace does not matter here.
export async function watermarkOf(viewer: Viewer): Promise<string> {
  await db();
  const user = await User.findById(viewer.id, { phone: 1 }).lean();
  const phone = user?.phone && `+${user.phone}`;
  return watermarkText({ name: viewer.name, phone, email: viewer.email, loginId: viewer.membership?.loginId });
}

// VID-05: the videos an account plays at this moment, in the Redis beside the server. `vp:<workspace>:<user>` holds each
// by when it started, `vp:of:<playback>` whose it is and its limit, `vp:hb:<playback>` that it was heard from within
// three calls, and `vp:stop:<playback>` that another device took its place.
const HEARD_SEC = 90;
const KEPT_SEC = 12 * 60 * 60;
type Owner = { workspaceId: string; userId: string; limit: number };
export type Standing = 'ok' | 'stopped';

// The device that starts last always plays. One that was silent for a while starts again as the newest.
async function join({ workspaceId, userId, limit }: Owner, playbackId: string): Promise<Standing> {
  const redis = nearRedis();
  const all = `vp:${workspaceId}:${userId}`;
  const [stopped, scored] = await Promise.all([
    redis.exists(`vp:stop:${playbackId}`),
    redis.zrange(all, 0, '-1', 'WITHSCORES'),
  ]);
  if (stopped) return 'stopped';
  const started = new Map<string, number>();
  for (let i = 0; i < scored.length; i += 2) started.set(scored[i], Number(scored[i + 1]));
  const ids = [...new Set([...started.keys(), playbackId])];
  const heard = await redis.mget(ids.map((id) => `vp:hb:${id}`));
  const members = ids.map((id, i) => ({ id, startedAt: started.get(id) ?? 0, alive: heard[i] !== null }));
  const { remove, stop } = playbacksToStop(members, limit, playbackId);
  const goesOn = started.has(playbackId) && members.some(({ id, alive }) => id === playbackId && alive);

  const batch = redis.multi();
  if (!goesOn) batch.zadd(all, String(Date.now()), playbackId);
  const gone = [...remove, ...stop];
  if (gone.length > 0) batch.zrem(all, ...gone);
  for (const id of stop) batch.set(`vp:stop:${id}`, '1', 'EX', KEPT_SEC);
  batch.set(`vp:of:${playbackId}`, `${workspaceId}:${userId}:${limit}`, 'EX', KEPT_SEC);
  batch.set(`vp:hb:${playbackId}`, '1', 'EX', HEARD_SEC);
  batch.expire(all, KEPT_SEC);
  await batch.exec();
  for (const id of stop) log.info('video.stopped', { workspaceId, userId, playbackId: id });
  return 'ok';
}

export async function startPlayback(workspaceId: string, userId: string, playbackId: string): Promise<Standing> {
  const { devicesAtOnce } = await withWorkspace(workspaceId, () => getSettings('video'));
  return join({ workspaceId, userId, limit: devicesAtOnce }, playbackId);
}

// VID-11: every half minute from every video that plays, so it asks no session and no database: only whoever was given
// the playback's id, a number nobody can guess, can name it. One that is no longer known was started half a day ago, and
// needs new links before it can go on.
export async function keepPlaying(playbackId: string): Promise<Standing> {
  const redis = nearRedis();
  const [stopped, owner, heard] = await Promise.all([
    redis.exists(`vp:stop:${playbackId}`),
    redis.get(`vp:of:${playbackId}`),
    redis.expire(`vp:hb:${playbackId}`, HEARD_SEC),
  ]);
  if (stopped) return 'stopped';
  if (heard || !owner) return 'ok';
  const [workspaceId, userId, limit] = owner.split(':');
  return join({ workspaceId, userId, limit: Number(limit) }, playbackId);
}
