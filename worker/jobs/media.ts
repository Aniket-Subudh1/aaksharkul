import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { constants, setPriority, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, type Job } from 'bullmq';
import ffmpegPath from 'ffmpeg-static';
import { Redis } from 'ioredis';
import { cacheTags } from '@/lib/cache-tags';
import { notify } from '@/lib/data/notify';
import { frameAtSec, frameKeyOf, parseKey } from '@/lib/domain/uploads';
import { packageArgs, packageKeys, packagePrefix, parseProbe, PLAIN_COLOURS, rungsFor } from '@/lib/domain/video';
import { deleteObjects, downloadToFile, uploadFromFile } from '@/lib/integrations/storage';
import { log } from '@/lib/log';
import { Lesson, type LessonDoc } from '@/lib/models/lesson';
import { VideoPackage } from '@/lib/models/video-package';
import { queueExpireTags, queuePackageCleanup, type MediaData, type MediaName } from '@/lib/queue';
import { DeletePackageJob, PackageLessonJob } from '@/lib/schemas/jobs';
import { inJobWorkspace } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';

const UPLOADS_AT_ONCE = 8;

// The thumbnail: one frame, 640 px wide, a tenth into the video (M03b). What the tool prints on the way says how large
// the picture is, whether there is sound and what its colours are.
const FRAME_ARGS = (input: string, output: string, atSec: number, filter = 'showinfo,scale=640:-2') => [
  ...['-hide_banner', '-loglevel', 'info', '-y', '-ss', String(atSec), '-i', input],
  ...['-frames:v', '1', '-vf', filter, '-q:v', '4', output],
];

// Answers what the tool printed. It takes a processor for as long as the video lasts and more, so it runs behind
// everything else on its machine.
function ffmpeg(args: string[]): Promise<string> {
  const binary = ffmpegPath;
  if (!binary) return Promise.reject(new Error('ffmpeg-static has no binary for this platform.'));
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_LOW);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-40_000);
    });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(stderr) : reject(new Error(stderr.trim().slice(-4000) || `ffmpeg exited with ${code}`)),
    );
  });
}

// M18 T2: the lesson tree is cached, and a job here changes what it shows of a lesson: its frame, its state.
const refreshPages = (lessons: { offeringId: unknown }[]) =>
  queueExpireTags([...new Set(lessons.map(({ offeringId }) => cacheTags.content(String(offeringId))))]);

// Every write goes to the lessons that hold the file the job was made for. If the teacher replaced the video meanwhile
// there is none, and the answer is empty.
async function keep(fileKey: string, fields: Partial<Pick<LessonDoc, 'frameKey' | 'stream'>>) {
  const holds = { kind: 'video', fileKey } as const;
  await Lesson.updateMany(holds, { $set: fields });
  const lessons = await Lesson.find(holds, { offeringId: 1, title: 1, published: 1 }).limit(100).lean();
  await refreshPages(lessons);
  return lessons;
}

// A draft whose video is ready is told to whoever uploaded it, with the way to publish it.
async function tellUploader(fileKey: string, lessons: Awaited<ReturnType<typeof keep>>) {
  const owner = parseKey(fileKey);
  const lesson = lessons.find((one) => !one.published);
  if (!owner || !lesson) return;
  const lessonId = String(lesson._id);
  const name = lesson.title.length > 120 ? `${lesson.title.slice(0, 119)}…` : lesson.title;
  await notify([owner.userId], {
    kind: 'video.ready',
    title: `${name} is ready to watch.`,
    href: `/courses/${String(lesson.offeringId)}/content/${lessonId}`,
    lessonId,
  });
}

// The thumbnail first, as it is quick; then every quality in one pass, whose pieces go beside the original.
async function makePackage({ fileKey, ladder }: PackageLessonJob, durationSec: number) {
  const dir = await mkdtemp(join(tmpdir(), 'lms-video-'));
  try {
    const [input, frame, pieces] = [join(dir, 'original'), join(dir, 'frame.jpg'), join(dir, 'pieces')];
    await Promise.all([mkdir(pieces), downloadToFile(fileKey, input)]);
    const atSec = frameAtSec(durationSec);
    const probe = parseProbe(await ffmpeg(FRAME_ARGS(input, frame, atSec)));
    if (!probe) throw new Error('There is no picture in this file.');
    const { width, height, audio, hdr } = probe;
    if (hdr) await ffmpeg(FRAME_ARGS(input, frame, atSec, `scale=640:-2,${PLAIN_COLOURS}`));
    const frameKey = frameKeyOf(fileKey);
    await uploadFromFile(frameKey, frame, 'image/jpeg');
    if ((await keep(fileKey, { frameKey })).length === 0) return void (await deleteObjects([frameKey]));

    const heights = rungsFor(width, height, ladder);
    await ffmpeg(packageArgs({ input, dir: pieces, rungs: heights, portrait: height > width, audio, hdr }));
    const read = (name: string) => readFile(join(pieces, name), 'utf8');
    const prefix = packagePrefix(fileKey, ladder);
    const master = await read('master.m3u8');
    const rungs = await Promise.all(heights.map(async (h) => ({ name: `${h}p`, text: await read(`${h}p.m3u8`) })));
    const keys = packageKeys({ prefix, rungs });
    let bytes = 0;
    try {
      for (let i = 0; i < keys.length; i += UPLOADS_AT_ONCE) {
        const some = keys.slice(i, i + UPLOADS_AT_ONCE).map(async (key) => {
          const piece = join(pieces, key.slice(prefix.length));
          await uploadFromFile(key, piece, 'video/mp4');
          return (await stat(piece)).size;
        });
        // All of them have ended, one way or the other, before any is cleared away.
        await Promise.allSettled(some);
        bytes += (await Promise.all(some)).reduce((sum, size) => sum + size, 0);
      }
      await VideoPackage.create({ fileKey, ladder, prefix, master, rungs, bytes });
    } catch (error) {
      // M22b (VID-13): the next try, if there is one, makes them all again.
      if (!(await VideoPackage.exists({ fileKey, ladder }))) await deleteObjects(keys);
      throw error;
    }
    return { prefix, rungs };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// M22 (VID-01): the lessons play the new package only once it is whole; until then they wait, or play the one they had.
// A try that comes after a crash finds what was made and only finishes, as does one for a file that was sent before.
async function packageLesson(job: PackageLessonJob): Promise<void> {
  const { fileKey, ladder } = job;
  const lesson = await Lesson.findOne({ kind: 'video', fileKey }, { durationSec: 1 }).lean();
  if (!lesson) return;
  const made =
    (await VideoPackage.findOne({ fileKey, ladder }, { prefix: 1, rungs: 1 }).lean()) ??
    (await makePackage(job, lesson.durationSec ?? 0));
  if (!made) return;
  const heights = made.rungs.map(({ name }) => Number.parseInt(name, 10));
  const lessons = await keep(fileKey, { frameKey: frameKeyOf(fileKey), stream: { ladder, status: 'ready', heights } });
  if (lessons.length === 0) {
    await deleteObjects(packageKeys(made));
    await VideoPackage.deleteOne({ fileKey, ladder });
    return;
  }
  // A video made again was told the first time. Its original stays where it was uploaded, for as long as a lesson holds
  // it (01 D36): it is what the video is made from again.
  if (await VideoPackage.exists({ fileKey, ladder: { $ne: ladder } })) return queuePackageCleanup(fileKey);
  await tellUploader(fileKey, lessons);
}

// What lessons play, or wait for, stays; every other package of the file goes, its pieces first.
async function deletePackage({ fileKey }: DeletePackageJob): Promise<void> {
  const played = await Lesson.distinct('stream.ladder', { kind: 'video', fileKey });
  for (const old of await VideoPackage.find({ fileKey, ladder: { $nin: played } }).lean()) {
    await deleteObjects(packageKeys(old));
    await VideoPackage.deleteOne({ _id: old._id });
  }
}

type MediaWorkerJob = Job<MediaData, void, MediaName>;

const run = (job: MediaWorkerJob) =>
  runInWorkspace(job.name, job.data, () =>
    job.name === 'deletePackage'
      ? deletePackage(DeletePackageJob.parse(job.data))
      : packageLesson(PackageLessonJob.parse(job.data)),
  );

export function startMediaWorker(redisUrl: string): Worker<MediaData, void, MediaName> {
  const worker = new Worker<MediaData, void, MediaName>('media', run, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
    // One video at a time: it takes all the processor there is.
    concurrency: 1,
    // A deploy stops a worker in the middle of a video, which the next one starts again; several may come in a row.
    maxStalledCount: 5,
  });
  worker.on('failed', (job, error) => {
    log.error('job failed', { queue: 'media', id: job?.id, attemptsMade: job?.attemptsMade, error });
    const payload = PackageLessonJob.safeParse(job?.data);
    if (!job || !payload.success || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    // After the last try the teacher is asked for another file; a video that plays by another ladder keeps playing.
    const { fileKey } = payload.data;
    inJobWorkspace(job.data, async () => {
      const waiting = { kind: 'video', fileKey, 'stream.status': 'pending' } as const;
      const lessons = await Lesson.find(waiting, { offeringId: 1 }).limit(100).lean();
      await Lesson.updateMany(waiting, { $set: { 'stream.status': 'failed' } });
      await refreshPages(lessons);
    }).catch((cause: unknown) => log.error('video failure not recorded', { fileKey, error: cause }));
  });
  return worker;
}
