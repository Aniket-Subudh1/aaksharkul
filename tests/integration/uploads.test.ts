import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import mongoose, { type Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUpload } from '@/app/(app)/actions';
import { createLesson, deleteLesson } from '@/app/(app)/courses/[offeringId]/content/actions';
import { POST } from '@/app/api/uploads/route';
import { setWorkspace } from '@/lib/auth/session';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { listStopped } from '@/lib/data/uploads';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Lesson } from '@/lib/models/lesson';
import { Offering } from '@/lib/models/offering';
import { Upload } from '@/lib/models/upload';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, mediaQueue, nearRedis, redis } from '@/lib/queue';
import { startComputeWorker } from '@/worker/jobs/compute';
import { form, makeOffering, makeUpload, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M22b (VID-12, VID-13): a lesson's video in parts, from the first to the lesson that takes it, and what becomes of one
// that no lesson takes. The store here keeps the rules that R2 was seen to keep: a link lets through its own part
// alone, at exactly its size; a part sent again takes the place of the one before; and an upload that was joined,
// dropped or left for a week is not known. The browser suite sends to a real store.
const { files, sending, store } = vi.hoisted(() => {
  const files = new Map<string, number>();
  const sending = new Map<string, { key: string; parts: Map<number, number> }>();
  type Part = { part: number; bytes: number };
  const named = (key: string, id: string) => {
    const one = sending.get(id);
    return one?.key === key ? one : null;
  };
  let count = 0;
  const store = {
    presignUpload: async (key: string) => `https://storage.test/put/${key}`,
    startParts: async (key: string) => {
      const id = `u${++count}`;
      sending.set(id, { key, parts: new Map() });
      return id;
    },
    presignParts: async (key: string, id: string, parts: readonly Part[]) =>
      parts.map(({ part, bytes }) => `https://storage.test/${key}?id=${id}&part=${part}&bytes=${bytes}`),
    listParts: async (key: string, id: string) => {
      const one = named(key, id);
      return one && [...one.parts].map(([part, bytes]) => ({ part, bytes, tag: `"${part}"` }));
    },
    joinParts: async (key: string, id: string, parts: readonly Part[]) => {
      if (!named(key, id)) throw new Error('NoSuchUpload');
      sending.delete(id);
      files.set(
        key,
        parts.reduce((sum, { bytes }) => sum + bytes, 0),
      );
    },
    dropParts: async (key: string, id: string) => void (named(key, id) && sending.delete(id)),
    headSize: async (key: string) => files.get(key) ?? null,
    deleteObjects: async (keys: string[]) => keys.forEach((key) => files.delete(key)),
  };
  return { files, sending, store };
});
vi.mock('@/lib/integrations/storage', () => store);

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const DAY = 86_400_000;
// Three parts: 16,777,216 twice and the last 6,445,568 bytes.
const SIZE = 40_000_000;
let worker: ReturnType<typeof startComputeWorker>;
let events: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all([Upload.createIndexes(), Lesson.createIndexes(), Offering.createCollection()]);
  worker = startComputeWorker(env().REDIS_URL);
  events = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await events.waitUntilReady();
});

beforeEach(() => {
  files.clear();
  sending.clear();
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await Promise.all([computeQueue().close(), mailQueue().close(), mediaQueue().close()]);
  await redis().quit();
});

async function world() {
  const [teacher, colleague, student] = await Promise.all([
    makeUser({ presets: ['teacher'] }),
    makeUser({ presets: ['teacher'] }),
    makeUser({ presets: ['student'] }),
  ]);
  const offering = await makeOffering({ facultyIds: [teacher._id, colleague._id], status: 'active' });
  const moduleId = newId();
  await Offering.updateOne({ _id: offering._id }, { $push: { modules: { _id: moduleId, title: 'Unit 1', order: 1 } } });
  await signInAs(teacher);
  return { teacher, colleague, student, offering, offeringId: String(offering._id), moduleId };
}
type World = Awaited<ReturnType<typeof world>>;

const ask = async (body: unknown) => {
  const answer = await POST(
    new Request('http://localhost:3000/api/uploads', { method: 'POST', body: JSON.stringify(body) }),
  );
  return { status: answer.status, ...(await answer.json()) };
};
const start = (offeringId: string, over: Record<string, unknown> = {}) =>
  ask({
    ...{ step: 'start', offeringId, fileName: 'Lecture 3.mov', contentType: 'video/quicktime', size: SIZE },
    ...{ mark: 'a'.repeat(64), ...over },
  });
const links = (key: string, parts: number[]) => ask({ step: 'links', key, parts });
const finish = (key: string) => ask({ step: 'finish', key });
const drop = (key: string) => ask({ step: 'drop', key });

// What the browser does with a link; `bytes` where it sends another number of them than the link was made for.
function put(url: string, bytes?: number): number {
  const said = new URL(url).searchParams;
  const signed = Number(said.get('bytes'));
  const one = sending.get(said.get('id') ?? '');
  if (!one) return 404;
  if ((bytes ?? signed) !== signed) return 403;
  one.parts.set(Number(said.get('part')), signed);
  return 200;
}
const send = async (key: string, parts: number[]) =>
  (await links(key, parts)).urls.map((url: string) => put(url)) as number[];
async function whole(offeringId: string, over: Record<string, unknown> = {}): Promise<string> {
  const { key, left } = await start(offeringId, over);
  if (left.length > 0) await send(key, left);
  await finish(key);
  return key;
}
const recordOf = (key: string) => Upload.findOne({ key }).lean();
// The store joined the parts, and the server stopped before it could write that down.
async function joinedUnnoted(key: string) {
  const uploadId = (await recordOf(key))?.uploadId ?? '';
  await store.joinParts(key, uploadId, (await store.listParts(key, uploadId)) ?? []);
}

describe('a video sent in parts (VID-12)', () => {
  it('is a file only once the store has every part, each at its size', async () => {
    const w = await world();
    const { status, key, left } = await start(w.offeringId);
    expect([status, left]).toEqual([200, [1, 2, 3]]);
    expect(key).toMatch(
      new RegExp(`^${TEST_WORKSPACE_ID}/lesson-video/${w.offeringId}/${w.teacher._id}/[\\w-]+\\.mov$`),
    );
    const { urls } = await links(key, [1, 2, 3]);
    expect(urls.map((url: string) => new URL(url).searchParams.get('bytes'))).toEqual([
      ...['16777216', '16777216', '6445568'],
    ]);
    // A byte too few is refused by the store, so a cut-off part is never taken for a whole one.
    expect([put(urls[0]), put(urls[1]), put(urls[2], 6_445_567)]).toEqual([200, 200, 403]);
    expect(await finish(key)).toEqual({ status: 200, key, left: [3] });
    expect([files.has(key), (await recordOf(key))?.wholeAt]).toEqual([false, null]);

    expect(await send(key, [3])).toEqual([200]);
    expect(await finish(key)).toEqual({ status: 200, key, left: [] });
    expect(files.get(key)).toBe(SIZE);
    const record = await recordOf(key);
    expect(record).toMatchObject({
      ...{ contentType: 'video/quicktime', size: SIZE, fileName: 'Lecture 3.mov', uploadId: null, takenAt: null },
      wholeAt: expect.any(Date),
    });
    // Its answer was lost on the way, so the browser asks again: the same answer, and nothing done twice.
    expect(await finish(key)).toEqual({ status: 200, key, left: [] });
    expect((await recordOf(key))?.wholeAt).toEqual(record?.wholeAt);
  });

  it('goes on from the parts that are there, and sends nothing of a file it has', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    await send(key, [1, 3]);
    // The page was closed; the same file is chosen again, under another name.
    expect(await start(w.offeringId, { fileName: 'Copy of Lecture 3.mov' })).toEqual({ status: 200, key, left: [2] });
    // A part of another size than it should have does not count.
    [...sending.values()][0].parts.set(1, 5);
    expect((await start(w.offeringId)).left).toEqual([1, 2]);
    await send(key, [1, 2]);
    await finish(key);
    expect(await start(w.offeringId)).toEqual({ status: 200, key, left: [] });
    expect(await Upload.countDocuments({ offeringId: w.offering._id })).toBe(1);

    // Another file is another upload; so is the same one from somebody else, or for another course.
    const other = await makeOffering({ facultyIds: [w.teacher._id], status: 'active' });
    const more = [await start(w.offeringId, { mark: 'b'.repeat(64) }), await start(String(other._id))];
    await signInAs(w.colleague);
    more.push(await start(w.offeringId));
    expect(new Set([key, ...more.map((one) => one.key)]).size).toBe(4);
    expect(more.map((one) => one.left)).toEqual(Array(3).fill([1, 2, 3]));
  });

  it('starts over where the store let go of the parts, and knows a file whose last answer was lost', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    await send(key, [1, 2]);
    sending.clear();
    expect(await start(w.offeringId)).toEqual({ status: 200, key, left: [1, 2, 3] });
    await send(key, [1, 2, 3]);
    await joinedUnnoted(key);
    expect(await start(w.offeringId)).toEqual({ status: 200, key, left: [] });
    expect(await finish(key)).toEqual({ status: 200, key, left: [] });
    expect(await recordOf(key)).toMatchObject({ uploadId: null, wholeAt: expect.any(Date) });
  });

  it('is one upload when two tabs begin the same file at the same moment', async () => {
    const w = await world();
    const both = await Promise.all([start(w.offeringId), start(w.offeringId), start(w.offeringId)]);
    expect(new Set(both.map((one) => one.key)).size).toBe(1);
    expect(both.map((one) => one.left)).toEqual(Array(3).fill([1, 2, 3]));
    expect([sending.size, await Upload.countDocuments({ offeringId: w.offering._id })]).toEqual([1, 1]);
  });

  it('is forgotten when it is taken off the list, unless it is whole', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    await send(key, [1]);
    expect(await drop(key)).toEqual({ status: 200 });
    expect([sending.size, await recordOf(key)]).toEqual([0, null]);
    expect(await links(key, [2])).toEqual({
      ...{ status: 404, message: 'This upload is no longer here. Choose the file again.' },
    });
    expect(await drop(key)).toMatchObject({ status: 404 });
    const done = await whole(w.offeringId);
    expect(await drop(done)).toEqual({ status: 200 });
    expect([files.has(done), (await recordOf(done))?.takenAt]).toEqual([true, null]);
    // Joined a moment before, with our note of that lost: the file is there, so it keeps its record.
    const joined = await start(w.offeringId, { mark: 'b'.repeat(64) });
    await send(joined.key, joined.left);
    await joinedUnnoted(joined.key);
    expect(await drop(joined.key)).toEqual({ status: 200 });
    expect(files.has(joined.key)).toBe(true);
    expect(await recordOf(joined.key)).toMatchObject({ uploadId: null, wholeAt: expect.any(Date), takenAt: null });
  });

  it('is only for whoever builds the course, and only their own', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    await signInAs(w.colleague);
    for (const step of [links(key, [1]), finish(key), drop(key)]) {
      expect(await step).toEqual({ status: 404, message: 'This upload is no longer here. Choose the file again.' });
    }
    await signInAs(w.student);
    await expect(start(w.offeringId)).rejects.toMatchObject(NOT_FOUND);
    // A teacher taken off the course cannot go on with theirs.
    await Offering.updateOne({ _id: w.offering._id }, { $pull: { facultyIds: w.teacher._id } });
    await signInAs(w.teacher);
    for (const step of [() => links(key, [1]), () => finish(key), () => drop(key)]) {
      await expect(step()).rejects.toMatchObject(NOT_FOUND);
    }
    expect(sending.size).toBe(1);
    switchBrowser(new Map());
    expect(await start(w.offeringId)).toEqual({ status: 401, message: 'Please sign in again.' });
  });

  it('says so when the person went to another workspace meanwhile', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    const elsewhere = await makeUser({ presets: ['teacher'] });
    const made = await createWorkspaceFor(
      { id: String(elsewhere._id), name: elsewhere.name, email: 'elsewhere@example.test' },
      'Elsewhere',
      'individual',
    );
    await signInAs(elsewhere);
    await setWorkspace(made.id);
    for (const step of [links(key, [1]), finish(key), drop(key)]) {
      expect(await step).toEqual({
        status: 409,
        message: 'This video is for another workspace. Go back to that workspace, then press Retry.',
      });
    }
  });

  it('refuses another kind of file, one that is too large and a step it does not know', async () => {
    const w = await world();
    expect(await start(w.offeringId, { contentType: 'video/x-msvideo' })).toEqual({
      status: 400,
      message: 'This file type cannot be uploaded here. Choose a MP4, MOV or WebM video file.',
    });
    expect(await start(w.offeringId, { size: 10_000_000_001 })).toEqual({
      ...{ status: 400, message: 'This file is larger than 10 GB.' },
    });
    const { key } = await start(w.offeringId);
    for (const body of [{ step: 'join', key }, { step: 'links', key, parts: [] }, { step: 'start' }, null]) {
      expect(await ask(body)).toEqual({ status: 400, message: 'This file cannot be uploaded. Choose it again.' });
    }
    // There is no fourth part of three.
    expect(await links(key, [3, 4])).toMatchObject({ status: 404 });
    expect(sending.size).toBe(1);
    // The other way in, for small files, takes no video.
    const video = { purpose: 'lesson-video' as const, contextId: w.offeringId, fileName: 'a.mp4', size: 9 };
    expect(await createUpload({ ...video, contentType: 'video/mp4' })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('counts a file once in the workspace’s uploads of the day, and leaves nothing of one that does not fit', async () => {
    const w = await world();
    const key = `rl:upload-day:${TEST_WORKSPACE_ID}:${Math.floor(Date.now() / DAY)}`;
    try {
      await nearRedis().set(key, 45_000_000_000);
      expect(await start(w.offeringId, { size: 6_000_000_000 })).toEqual({
        status: 429,
        message: 'This file does not fit in today’s uploads: 45 GB of 50 GB are used. Try again tomorrow.',
      });
      expect([sending.size, await Upload.countDocuments({ offeringId: w.offering._id })]).toEqual([0, 0]);
      for (let i = 0; i < 3; i++) await start(w.offeringId, { size: 5_000_000_000 });
      expect(Number(await nearRedis().get(key))).toBe(50_000_000_000);
    } finally {
      await nearRedis().del(key);
    }
  });
});

const lessonFrom = (w: World, key: string) =>
  createLesson(
    form({
      ...{ offeringId: w.offeringId, moduleId: String(w.moduleId), kind: 'video', title: 'Lecture', description: '' },
      // What the browser says of the type and the size is not believed.
      'video[]': JSON.stringify({ key, fileName: 'Week 3.mov', contentType: 'video/mp4', size: 7, durationSec: 60 }),
    }),
  );

describe('a lesson takes a video', () => {
  it('only once it is whole, with the type and the size the store has', async () => {
    const w = await world();
    const { key } = await start(w.offeringId);
    await send(key, [1, 2, 3]);
    const again = { ok: false, code: 'VALIDATION', fieldErrors: { 'video[]': ['Upload the file again.'] } };
    expect(await lessonFrom(w, key)).toMatchObject(again);
    await finish(key);
    expect(await lessonFrom(w, key)).toMatchObject({ ok: true });
    expect(await Lesson.find({ offeringId: w.offering._id }).lean()).toMatchObject([
      { fileKey: key, fileName: 'Week 3.mov', contentType: 'video/quicktime', size: SIZE, durationSec: 60 },
    ]);
    expect((await recordOf(key))?.takenAt).toEqual(expect.any(Date));

    // Nobody else's, and not one for another course.
    await signInAs(w.colleague);
    expect(await lessonFrom(w, key)).toMatchObject(again);
    const other = await makeOffering({ facultyIds: [w.teacher._id], status: 'active' });
    const theirs = await makeUpload({ offeringId: other._id, userId: w.teacher._id });
    await signInAs(w.teacher);
    expect(await lessonFrom(w, theirs.key)).toMatchObject(again);
    expect(await Lesson.countDocuments({ offeringId: w.offering._id })).toBe(1);
  });
});

const sweep = async () => (await computeQueue().add('uploadSweep', {})).waitUntilFinished(events);
const release = async (key: string) =>
  (await computeQueue().add('releaseFiles', { keys: [key] })).waitUntilFinished(events);
async function tenMinutesLater() {
  for (const job of await computeQueue().getDelayed()) {
    if (job.name !== 'releaseFiles') continue;
    await job.promote();
    await job.waitUntilFinished(events);
  }
}
// A video the store has, or is being sent, since so many days.
async function aged(w: World, days: { began: number; whole?: number; taken?: number }) {
  const ago = (n: number) => new Date(Date.now() - n * DAY);
  const uploadId = days.whole === undefined ? await store.startParts('') : null;
  const upload = await makeUpload({
    ...{ offeringId: w.offering._id, userId: w.teacher._id, startedAt: ago(days.began), uploadId },
    wholeAt: days.whole === undefined ? null : ago(days.whole),
    takenAt: days.taken === undefined ? null : ago(days.taken),
  });
  const open = uploadId && sending.get(uploadId);
  if (open) open.key = upload.key;
  else files.set(upload.key, upload.size);
  return upload.key;
}
const lessonOn = (w: World, fileKey: string) =>
  Lesson.create({
    ...{ offeringId: w.offering._id, moduleId: w.moduleId, order: 1, kind: 'video', title: 'Lecture', fileKey },
    ...{ fileName: 'a.mp4', contentType: 'video/mp4', size: 5_000, durationSec: 60, published: false },
  });
const recorded = async (keys: string[]) =>
  (await Upload.find({ key: { $in: keys } }, { key: 1 }).lean()).map(({ key }) => key).toSorted();

describe('what no lesson took (VID-13)', () => {
  beforeEach(async () => {
    await Promise.all([Upload.deleteMany({}), Lesson.deleteMany({})]);
    await computeQueue().drain(true);
  });

  it('goes: a part of a file after a week, a whole one after two days', async () => {
    const w = await world();
    const old = await aged(w, { began: 8 });
    const going = await aged(w, { began: 6 });
    const unused = await aged(w, { began: 4, whole: 3 });
    const slow = await aged(w, { began: 4, whole: 1 });
    const used = await aged(w, { began: 40, whole: 40, taken: 40 });
    await lessonOn(w, used);
    await sweep();
    expect([...sending.values()].map(({ key }) => key)).toEqual([going]);
    // The whole one waits ten minutes more, as every file that is let go, and the lessons are asked then.
    expect(files.has(unused)).toBe(true);
    await tenMinutesLater();
    expect([...files.keys()].toSorted()).toEqual([slow, used].toSorted());
    expect(await recorded([old, going, unused, slow, used])).toEqual([going, slow, used].toSorted());
  });

  it('is found also when it was joined and our own note of that was lost', async () => {
    const w = await world();
    const key = await aged(w, { began: 8 });
    sending.clear();
    files.set(key, 5_000);
    await sweep();
    // Whole from now on, so it has its two days like any other.
    expect(await Upload.findOne({ key }).lean()).toMatchObject({ uploadId: null, wholeAt: expect.any(Date) });
    await tenMinutesLater();
    expect(files.has(key)).toBe(true);
    await Upload.updateOne({ key }, { $set: { wholeAt: new Date(Date.now() - 3 * DAY) } });
    await sweep();
    await tenMinutesLater();
    expect([files.has(key), await recorded([key])]).toEqual([false, []]);
  });

  it('stays if a lesson holds it, whatever its record says', async () => {
    const w = await world();
    const held = await aged(w, { began: 9, whole: 9 });
    await lessonOn(w, held);
    await sweep();
    await tenMinutesLater();
    expect([files.has(held), await recorded([held])]).toEqual([true, [held]]);
  });

  it('stays if a lesson is taking it at that moment', async () => {
    const w = await world();
    const key = await aged(w, { began: 9, whole: 9 });
    const session = await mongoose.startSession();
    session.startTransaction();
    await Upload.updateOne({ key }, { $set: { takenAt: new Date() } }, { session });
    // The lessons do not show the new one yet, and the record is in its hands until it is saved.
    const cleared = release(key);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await session.commitTransaction();
    await session.endSession();
    await cleared;
    expect([files.has(key), await recorded([key])]).toEqual([true, [key]]);
  });

  it('goes with its record once the lesson that took it is deleted, and the next try finishes the first', async () => {
    const w = await world();
    const key = await whole(w.offeringId);
    await lessonFrom(w, key);
    const lesson = await Lesson.findOne({ fileKey: key }).lean();
    const ids = { offeringId: w.offeringId, lessonId: String(lesson?._id) };
    expect(await deleteLesson(form(ids))).toMatchObject({ ok: true });
    await tenMinutesLater();
    expect([files.has(key), await recordOf(key)]).toEqual([false, null]);
    // The same file again is a new upload.
    expect((await start(w.offeringId)).key).not.toBe(key);
    // A job that stopped between the record and the file.
    files.set(key, SIZE);
    await release(key);
    expect(files.has(key)).toBe(false);
  });

  // Storage is paid for whatever a workspace uses.
  it('goes also in a workspace that turned its courses off', async () => {
    const w = await world();
    const key = await aged(w, { began: 9, whole: 9 });
    const stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: ['core'] } });
    try {
      await sweep();
      await tenMinutesLater();
      expect(files.has(key)).toBe(false);
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    }
  });
});

describe('the uploads that stopped', () => {
  it('are shown to whoever began them, for the week the store keeps them', async () => {
    const w = await world();
    const mine = { offeringId: w.offering._id, userId: w.teacher._id, wholeAt: null, uploadId: 'x' };
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    const [first, second] = [ago(3), ago(1)];
    await makeUpload({ ...mine, startedAt: first, fileName: 'One.mp4', size: 10 });
    await makeUpload({ ...mine, startedAt: second, fileName: 'Two.mov', size: 20 });
    await makeUpload({ ...mine, startedAt: ago(7) });
    await makeUpload({ ...mine, userId: w.colleague._id });
    await makeUpload({ offeringId: w.offering._id, userId: w.teacher._id });
    expect(await listStopped(w.offeringId)).toMatchObject([
      { name: 'Two.mov', size: 20, until: new Date(second.getTime() + 7 * DAY) },
      { name: 'One.mp4', size: 10, until: new Date(first.getTime() + 7 * DAY) },
    ]);
    await signInAs(w.student);
    await expect(listStopped(w.offeringId)).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('the store’s records', () => {
  it('are found on an index', async () => {
    const id: Types.ObjectId = newId();
    for (const [query, index] of [
      [Upload.find({ key: 'a' }), 'workspaceId_1_key_1'],
      [Upload.find({ offeringId: id, userId: id, wholeAt: null }), 'workspaceId_1_offeringId_1_userId_1_mark_1'],
      [Upload.find({ takenAt: null, startedAt: { $lt: new Date() } }), 'workspaceId_1_takenAt_1_startedAt_1'],
    ] as const) {
      const [chosen] = JSON.stringify(await query.explain('queryPlanner')).split('"rejectedPlans"');
      expect(chosen).toContain(`"indexName":"${index}"`);
    }
  });
});
