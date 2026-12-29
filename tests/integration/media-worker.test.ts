import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QueueEvents } from 'bullmq';
import ffmpegPath from 'ffmpeg-static';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheTags, TAG_KEY } from '@/lib/cache-tags';
import { env } from '@/lib/env';
import { parseProbe } from '@/lib/domain/video';
import { Lesson } from '@/lib/models/lesson';
import { Notification } from '@/lib/models/notification';
import { Setting } from '@/lib/models/setting';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, mediaQueue, nearRedis, queuePackage, redis } from '@/lib/queue';
import { SETTINGS } from '@/lib/schemas/settings';
import type { VideoLadder } from '@/lib/schemas/video';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import { startMediaWorker } from '@/worker/jobs/media';
import { newId, TEST_WORKSPACE_ID } from '../factories';

const objects = new Map<string, Buffer>();
const deleted: string[] = [];
let downloads = 0;
let onUpload: ((key: string) => Promise<void>) | undefined;

vi.mock('@/lib/integrations/storage', () => ({
  downloadToFile: async (key: string, path: string) => {
    downloads += 1;
    const file = objects.get(key);
    if (!file) throw new Error(`Missing object ${key}`);
    await writeFile(path, file);
  },
  uploadFromFile: async (key: string, path: string) => {
    objects.set(key, await readFile(path));
    await onUpload?.(key);
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
    for (const key of keys) objects.delete(key);
  },
}));

let media: ReturnType<typeof startMediaWorker>;
let compute: ReturnType<typeof startComputeWorker>;
let events: QueueEvents;
let computeEvents: QueueEvents;

function tool(args: string[]): string {
  if (!ffmpegPath) throw new Error('ffmpeg-static is unavailable');
  const { status, stderr } = spawnSync(ffmpegPath, args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(stderr);
  return stderr;
}

function inFolder<T>(work: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'lms-test-'));
  try {
    return work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const clip = (size: string, seconds: number, sound = true) =>
  inFolder((dir) => {
    const path = join(dir, 'clip.mp4');
    tool([
      ...['-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30`],
      ...(sound ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:a', 'aac'] : []),
      ...['-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path],
    ]);
    return readFileSync(path);
  });

// White paper as an iPhone films it: ten bits, for bright screens (HLG), where white is three quarters of the way up.
const paper = () =>
  inFolder((dir) => {
    const path = join(dir, 'clip.mov');
    tool([
      ...['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xBFBFBF:size=640x360:rate=30', '-t', '7', '-vf'],
      'format=yuv420p10le,setparams=range=tv:colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67',
      ...['-c:v', 'libx264', '-preset', 'ultrafast', path],
    ]);
    return readFileSync(path);
  });

const piece = (key: string) => objects.get(key) ?? Buffer.alloc(0);

// What the tool prints of a picture, or of the file that opens a quality and one piece of it, decoded as a player would.
const printed = (...keys: string[]) =>
  inFolder((dir) => {
    const path = join(dir, 'piece.mp4');
    writeFileSync(path, Buffer.concat(keys.map(piece)));
    return tool(['-hide_banner', '-i', path, '-vf', 'showinfo', '-f', 'null', '-']);
  });

const decode = (...keys: string[]) => parseProbe(printed(...keys));

const keyOf = (name: string, userId = newId()) =>
  `${TEST_WORKSPACE_ID}/lesson-video/${newId()}/${userId}/${name}-${newId()}.mp4`;

async function addLesson(fileKey: string, over: Partial<Parameters<typeof Lesson.create>[0]> = {}) {
  return Lesson.create({
    ...{ offeringId: newId(), moduleId: newId(), order: 1, kind: 'video', title: 'Lecture', published: true },
    ...{ fileKey, fileName: 'a.mp4', contentType: 'video/mp4', size: 1, durationSec: 13 },
    stream: { ladder: 'v1', status: 'pending' },
    ...over,
  });
}

async function make(fileKey: string, ladder: VideoLadder = 'v1', attempts = 1) {
  const job = await mediaQueue().add('packageLesson', { fileKey, ladder }, { attempts });
  await job.waitUntilFinished(events);
}

const lessonOf = (id: unknown) => Lesson.findById(id).lean();
const packages = (fileKey: string) => VideoPackage.find({ fileKey }).sort({ ladder: 1 }).lean();
const piecesOf = (fileKey: string) =>
  [...objects.keys()].filter((key) => key.startsWith(fileKey.slice(0, -4) + '-hls'));

beforeAll(async () => {
  await Promise.all([Lesson.createIndexes(), VideoPackage.createIndexes()]);
  media = startMediaWorker(env().REDIS_URL);
  compute = startComputeWorker(env().REDIS_URL);
  const connection = () => new Redis(env().REDIS_URL, { maxRetriesPerRequest: null });
  events = new QueueEvents('media', { connection: connection() });
  computeEvents = new QueueEvents('compute', { connection: connection() });
  await Promise.all([events.waitUntilReady(), computeEvents.waitUntilReady()]);
});

beforeEach(() => {
  objects.clear();
  deleted.length = 0;
  downloads = 0;
  onUpload = undefined;
});

afterAll(async () => {
  await Promise.all([media.close(), compute.close(), events.close(), computeEvents.close()]);
  await Promise.all([mediaQueue().close(), computeQueue().close(), mailQueue().close()]);
  await Promise.all([redis().quit(), nearRedis().quit()]);
});

describe('a video made into pieces (VID-01)', () => {
  it('cuts a lecture into four qualities of six seconds, keeps a frame, and leaves the original as it is', async () => {
    const fileKey = keyOf('lecture');
    const original = clip('1280x720', 13);
    objects.set(fileKey, original);
    const lesson = await addLesson(fileKey);
    await make(fileKey, 'v1hd');

    expect((await lessonOf(lesson._id))?.stream).toEqual({
      ladder: 'v1hd',
      status: 'ready',
      heights: [240, 360, 480, 720],
    });
    const [pack] = await packages(fileKey);
    expect(pack.prefix).toBe(`${fileKey.slice(0, -4)}-hls-v1hd/`);
    expect([...pack.master.matchAll(/BANDWIDTH=(\d+)/g)].map((match) => match[1])).toEqual([
      ...['275000', '495000', '737000', '1540000'],
    ]);
    const names = [240, 360, 480, 720].flatMap((h, i) => [
      ...[`init_${i}.mp4`, `${h}p-0.m4s`, `${h}p-1.m4s`, `${h}p-2.m4s`],
    ]);
    expect(piecesOf(fileKey).sort()).toEqual(names.map((name) => pack.prefix + name).sort());
    expect(pack.bytes).toBe(piecesOf(fileKey).reduce((sum, key) => sum + piece(key).length, 0));
    // The second piece opens on its own: a quality can change there.
    expect(decode(`${pack.prefix}init_0.mp4`, `${pack.prefix}240p-1.m4s`)).toEqual({
      ...{ width: 426, height: 240, audio: true, hdr: false },
    });
    expect(decode(`${pack.prefix}init_3.mp4`, `${pack.prefix}720p-2.m4s`)).toMatchObject({ width: 1280, height: 720 });

    const frameKey = (await lessonOf(lesson._id))?.frameKey ?? '';
    expect(frameKey).toBe(fileKey.replace('.mp4', '-frame.jpg'));
    expect(piece(frameKey).subarray(0, 2).toString('hex')).toBe('ffd8');
    // 01 D36: the original stays, untouched, for as long as a lesson holds it.
    expect(piece(fileKey)).toEqual(original);
    expect(deleted).toEqual([]);
    // The page is told by the worker beside the site, which alone reaches the marks of its cache.
    const mark = `${TAG_KEY}${cacheTags.content(String(lesson.offeringId))}`;
    await vi.waitFor(async () => expect(await nearRedis().exists(mark)).toBe(1));
  });

  it('keeps a portrait video upright and a silent one silent, in three qualities without 720p', async () => {
    const fileKey = keyOf('phone');
    objects.set(fileKey, clip('720x1280', 3, false));
    const lesson = await addLesson(fileKey);
    await make(fileKey);
    expect((await lessonOf(lesson._id))?.stream).toMatchObject({ status: 'ready', heights: [240, 360, 480] });
    const { prefix } = (await packages(fileKey))[0];
    expect(decode(`${prefix}init_2.mp4`, `${prefix}480p-0.m4s`)).toEqual({
      ...{ width: 480, height: 854, audio: false, hdr: false },
    });
  });

  // M22b (VID-12): brightness as the tool prints it, the mean of the picture's first plane. Unconverted it would be 180.
  it('shows what an iPhone filmed for bright screens in the colours of any screen, its picture too', async () => {
    const fileKey = keyOf('iphone');
    objects.set(fileKey, paper());
    const lesson = await addLesson(fileKey, { durationSec: 7 });
    await make(fileKey);
    const { prefix } = (await packages(fileKey))[0];
    const brightness = (text: string) => Number(/mean:\[(\d+)/.exec(text)?.[1]);
    for (const [i, height] of [240, 360].entries()) {
      const text = printed(`${prefix}init_${i}.mp4`, `${prefix}${height}p-0.m4s`);
      expect(text).toMatch(/Stream #0:0.*: Video: h264.*, yuv420p\(tv, bt709/);
      // White paper is 238 of 255, which is 220 on a video's scale of 16 to 235.
      expect(brightness(text)).toBeCloseTo(220, -0.5);
    }
    // A photograph's scale is 0 to 255.
    expect(brightness(printed((await lessonOf(lesson._id))?.frameKey ?? ''))).toBeCloseTo(238, -0.5);
  });

  it('never makes a small video larger', async () => {
    const fileKey = keyOf('small');
    objects.set(fileKey, clip('320x180', 2));
    const lesson = await addLesson(fileKey, { durationSec: 2 });
    await make(fileKey, 'v1hd');
    expect((await lessonOf(lesson._id))?.stream?.heights).toEqual([180]);
    expect(piecesOf(fileKey)).toHaveLength(2);
  });

  // M20 (T18): the notice that can publish the lesson.
  it('tells whoever uploaded it when a draft’s video is ready, and nobody when it is published already', async () => {
    const userId = newId();
    const small = clip('320x180', 2);
    const [draftKey, outKey] = [keyOf('draft', userId), keyOf('out', userId)];
    objects.set(draftKey, small).set(outKey, small);
    const draft = await addLesson(draftKey, { title: 'Past tense', published: false });
    await addLesson(outKey);
    await make(draftKey);
    await make(outKey);
    const told = await Notification.find({ userId }).lean();
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({
      kind: 'video.ready',
      title: 'Past tense is ready to watch.',
      href: `/courses/${String(draft.offeringId)}/content/${String(draft._id)}`,
    });
    expect(String(told[0].lessonId)).toBe(String(draft._id));
  });

  it('readies every lesson that holds the file, by one package', async () => {
    const fileKey = keyOf('shared');
    objects.set(fileKey, clip('320x180', 2));
    const both = [await addLesson(fileKey), await addLesson(fileKey, { order: 2 })];
    await make(fileKey);
    for (const { _id } of both) expect((await lessonOf(_id))?.stream?.status).toBe('ready');
    expect(await packages(fileKey)).toHaveLength(1);
  });
});

describe('what can go wrong', () => {
  it('says so on the lesson after the last try, and leaves the original alone', async () => {
    const fileKey = keyOf('corrupt');
    objects.set(fileKey, Buffer.from('not a real mp4'));
    const lesson = await addLesson(fileKey);
    await expect(make(fileKey)).rejects.toThrow();
    await vi.waitFor(async () => expect((await lessonOf(lesson._id))?.stream?.status).toBe('failed'));
    expect(objects.has(fileKey)).toBe(true);
    expect(await packages(fileKey)).toEqual([]);
  });

  it('does nothing for a video that was replaced before its turn', async () => {
    const old = keyOf('old');
    const lesson = await addLesson(keyOf('current'));
    await make(old);
    expect(downloads).toBe(0);
    expect((await lessonOf(lesson._id))?.stream?.status).toBe('pending');
  });

  it('takes away what it made for a video replaced while it worked', async () => {
    const fileKey = keyOf('replaced');
    const current = keyOf('current');
    objects.set(fileKey, clip('320x180', 2));
    const lesson = await addLesson(fileKey);
    onUpload = async (key) => {
      if (key.endsWith('.m4s')) await Lesson.updateOne({ _id: lesson._id }, { $set: { fileKey: current } });
    };
    await make(fileKey);
    expect([piecesOf(fileKey), await packages(fileKey)]).toEqual([[], []]);
    expect((await lessonOf(lesson._id))?.stream?.status).toBe('pending');
  });

  it('finishes what a stopped worker had made, without making it again', async () => {
    const fileKey = keyOf('stopped');
    const lesson = await addLesson(fileKey);
    const rungs = [{ name: '240p', text: '#EXTINF:6,\n240p-0.m4s\n' }];
    await VideoPackage.create({ fileKey, ladder: 'v1', prefix: 'p/', master: '#EXTM3U', rungs, bytes: 1 });
    await make(fileKey);
    expect(downloads).toBe(0);
    // Its picture too, as the lesson may be a new one for a file that was sent before (M22b).
    expect(await lessonOf(lesson._id)).toMatchObject({
      frameKey: fileKey.replace('.mp4', '-frame.jpg'),
      stream: { ladder: 'v1', status: 'ready', heights: [240] },
    });
  });

  // M22b (VID-13): nobody would find them again, and they would be paid for every month.
  it('leaves no piece behind when they cannot all be stored, and makes them all at the next try', async () => {
    const fileKey = keyOf('halfway');
    objects.set(fileKey, clip('320x180', 13));
    const lesson = await addLesson(fileKey);
    let stored = 0;
    onUpload = async (key) => {
      if (key.endsWith('.m4s') && ++stored === 2) throw new Error('The store is not answering.');
    };
    await expect(make(fileKey)).rejects.toThrow('The store is not answering.');
    expect(stored).toBeGreaterThan(2);
    expect([piecesOf(fileKey), await packages(fileKey)]).toEqual([[], []]);
    onUpload = undefined;
    await Lesson.updateOne({ _id: lesson._id }, { $set: { 'stream.status': 'pending' } });
    await make(fileKey);
    expect((await lessonOf(lesson._id))?.stream?.status).toBe('ready');
    expect(piecesOf(fileKey)).toHaveLength(4);
  });
});

const setHd = (hd: boolean) =>
  Setting.updateOne(
    { key: 'video' },
    { $set: { value: SETTINGS.video.schema.parse({ hd }), updatedBy: newId() } },
    { upsert: true },
  );
const sweep = async () => {
  const job = await computeQueue().add('packageSweep', {});
  await job.waitUntilFinished(computeEvents);
};
const queued = async () => (await mediaQueue().getJobs(['waiting', 'prioritized'])).map((job) => job.id ?? '').sort();

describe('the hourly look for videos to make (VID-07)', () => {
  const idOf = (fileKey: string, ladder: VideoLadder) => `pack-${fileKey.split('/').at(-1)?.slice(0, -4)}-${ladder}`;

  beforeEach(async () => {
    await Lesson.deleteMany({});
    await media.pause();
    await mediaQueue().drain(true);
  });

  it('queues what waits without a job once, behind new uploads, and leaves what is ready or failed', async () => {
    const [lost, ready, failed, upload] = [keyOf('lost'), keyOf('ready'), keyOf('failed'), keyOf('upload')];
    await addLesson(lost);
    await addLesson(ready, { stream: { ladder: 'v1', status: 'ready', heights: [240] } });
    await addLesson(failed, { stream: { ladder: 'v1', status: 'failed' } });
    // Another workspace's is its own to queue.
    const other = await Workspace.create({
      ...{ name: 'Other', slug: `other-${newId()}`, kind: 'individual', status: 'active' },
      ...{ modules: ['core', 'courses'], ownerId: newId(), createdBy: newId() },
    });
    const theirs = keyOf('theirs');
    await withWorkspace(String(other._id), () => addLesson(theirs));
    await sweep();
    expect(await queued()).toEqual([idOf(lost, 'v1')]);
    await sweep();
    expect(await queued()).toHaveLength(1);

    await queuePackage({ fileKey: upload, ladder: 'v1' });
    const order: string[] = [];
    const note = ({ jobId }: { jobId: string }) => order.push(jobId);
    events.on('active', note);
    media.resume();
    await vi.waitFor(() => expect(order).toEqual([idOf(upload, 'v1'), idOf(lost, 'v1')]));
    events.off('active', note);
    await withWorkspace(String(other._id), sweep);
    await vi.waitFor(async () => expect(await mediaQueue().getJob(idOf(theirs, 'v1'))).toBeTruthy());
  });

  it('queues a video again whose job ended while it still waited', async () => {
    const fileKey = keyOf('ended');
    media.resume();
    await queuePackage({ fileKey, ladder: 'v1' });
    await vi.waitFor(async () =>
      expect(await (await mediaQueue().getJob(idOf(fileKey, 'v1')))?.isCompleted()).toBe(true),
    );
    await media.pause();
    await addLesson(fileKey);
    await sweep();
    expect(await queued()).toEqual([idOf(fileKey, 'v1')]);
    media.resume();
  });

  // M22b: the same file chosen again after its making failed, which the teacher was asked to do.
  it('tries a failed one again for a lesson just made, and not for one that plays by another ladder', async () => {
    const fileKey = keyOf('failed-once');
    objects.set(fileKey, Buffer.from('not a real mp4'));
    await addLesson(fileKey);
    await mediaQueue().add('packageLesson', { fileKey, ladder: 'v1' }, { jobId: idOf(fileKey, 'v1'), attempts: 1 });
    media.resume();
    const state = async () => (await mediaQueue().getJob(idOf(fileKey, 'v1')))?.getState();
    await vi.waitFor(async () => expect(await state()).toBe('failed'), { timeout: 5_000 });
    await media.pause();
    await queuePackage({ fileKey, ladder: 'v1' }, { waiting: false });
    expect(await state()).toBe('failed');
    await queuePackage({ fileKey, ladder: 'v1' });
    expect(await state()).toBe('waiting');
    await mediaQueue().drain(true);
    media.resume();
  });

  it('makes a ready video again once 720p is turned on, which plays as it is until then', async () => {
    const fileKey = keyOf('again');
    objects.set(fileKey, clip('1280x720', 2));
    const lesson = await addLesson(fileKey, { published: false });
    media.resume();
    await make(fileKey);
    const old = piecesOf(fileKey);
    await media.pause();
    await sweep();
    expect(await queued()).toEqual([]);
    await setHd(true);
    await sweep();
    expect(await queued()).toEqual([idOf(fileKey, 'v1hd')]);
    expect((await lessonOf(lesson._id))?.stream).toMatchObject({ ladder: 'v1', status: 'ready' });
    media.resume();
    await vi.waitFor(
      async () => expect((await lessonOf(lesson._id))?.stream).toMatchObject({ ladder: 'v1hd', status: 'ready' }),
      { timeout: 10_000 },
    );
    await setHd(false);
    // Told once, the first time; the old package goes later, by a job of its own, and the original stays for the next
    // time the video is made.
    await vi.waitFor(async () => expect(await mediaQueue().getDelayedCount()).toBe(1));
    expect(objects.has(fileKey)).toBe(true);
    expect(await Notification.countDocuments({ lessonId: lesson._id })).toBe(1);

    const [cleanup] = await mediaQueue().getDelayed();
    await cleanup.promote();
    await cleanup.waitUntilFinished(events);
    expect(deleted.sort()).toEqual(old.sort());
    expect((await packages(fileKey)).map(({ ladder }) => ladder)).toEqual(['v1hd']);

    await Lesson.deleteOne({ _id: lesson._id });
    const last = await mediaQueue().add('deletePackage', { fileKey });
    await last.waitUntilFinished(events);
    expect([piecesOf(fileKey), await packages(fileKey)]).toEqual([[], []]);
  });
});
