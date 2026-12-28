import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Types } from 'mongoose';
import { openVideoTicket, sealVideoTicket } from '@/lib/auth/tokens';
import { getLesson } from '@/lib/data/content';
import { getPlayback, keepPlaying, playlistOf, startPlayback } from '@/lib/data/video';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Setting } from '@/lib/models/setting';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { nearRedis, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { enroll, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID, viewerOf } from '../factories';

beforeAll(async () => {
  await Promise.all([Lesson.createIndexes(), VideoPackage.createIndexes()]);
});
afterAll(async () => {
  await Promise.all([nearRedis().quit(), redis().quit()]);
});

const pack = (fileKey: string, ladder: 'v1' | 'v1hd' = 'v1') => ({
  fileKey,
  ladder,
  prefix: `${fileKey}-hls-${ladder}/`,
  master: '#EXTM3U\n240p.m3u8\n',
  rungs: [{ name: '240p', text: '#EXTINF:6,\n240p-0.m4s\n' }],
  bytes: 100,
});

describe('what is kept of a video', () => {
  it('has one package for a file and a ladder in a workspace, which no other workspace sees', async () => {
    await VideoPackage.create(pack('a/one.mp4'));
    await VideoPackage.create(pack('a/one.mp4', 'v1hd'));
    await expect(VideoPackage.create(pack('a/one.mp4'))).rejects.toMatchObject({ code: 11000 });
    await withWorkspace(String(newId()), async () => {
      expect(await VideoPackage.countDocuments({ fileKey: 'a/one.mp4' })).toBe(0);
      await VideoPackage.create(pack('a/one.mp4'));
    });
    expect(await VideoPackage.countDocuments({ fileKey: 'a/one.mp4' })).toBe(2);
  });

  it('finds the lessons that hold a file through their index', async () => {
    const lesson = { offeringId: newId(), moduleId: newId(), title: 'Motion' };
    const stream = { ladder: 'v1', status: 'pending' } as const;
    await Lesson.create({ ...lesson, order: 1, kind: 'video', fileKey: 'a/one.mp4', stream });
    await Lesson.create({ ...lesson, order: 2, kind: 'video', fileKey: 'a/two.mp4' });
    await Lesson.create({ ...lesson, order: 3, kind: 'link', url: 'https://example.test' });
    const plan = JSON.stringify(await Lesson.find({ kind: 'video', fileKey: 'a/one.mp4' }).explain('queryPlanner'));
    expect(plan).toContain('"indexName":"workspaceId_1_fileKey_1_set"');
    // The hourly look (`packageSweep`), with 720p on.
    const waiting = { 'stream.status': 'pending' } as const;
    const without = { 'stream.status': 'ready', 'stream.ladder': { $ne: 'v1hd' } } as const;
    const looked = Lesson.find({ kind: 'video', $or: [waiting, without] });
    const sweep = JSON.stringify(await looked.explain('queryPlanner'));
    expect(sweep).toContain('"indexName":"workspaceId_1_kind_1_stream.status_1_stream.ladder_1"');
    expect(sweep).not.toContain('COLLSCAN');
    expect((await Lesson.findOne({ fileKey: 'a/one.mp4' }).lean())?.stream).toEqual({
      ladder: 'v1',
      status: 'pending',
      heights: [],
    });
    expect((await Lesson.findOne({ fileKey: 'a/two.mp4' }).lean())?.stream).toBeUndefined();
  });
});

async function classOf() {
  const [teacher, student] = await Promise.all([
    makeUser({ presets: ['teacher'] }),
    makeUser({ presets: ['student'] }),
  ]);
  const run = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  await enroll(run._id, student._id);
  return { teacher, student, run };
}
const video = (offeringId: Types.ObjectId, over: Record<string, unknown> = {}) =>
  Lesson.create({
    ...{ offeringId, moduleId: newId(), order: 1, kind: 'video', title: 'Motion', published: true, durationSec: 60 },
    ...{ fileKey: `a/${newId()}.mp4`, stream: { ladder: 'v1', status: 'ready', heights: [240, 360] }, ...over },
  });

describe('who may play a video (VID-03, VID-06)', () => {
  it('is its teacher, an enrolled student once it is published, and nobody else', async () => {
    const { teacher, student, run } = await classOf();
    const [teaches, learns, outside] = await Promise.all(
      [teacher, student, await makeUser({ presets: ['student'] })].map(viewerOf),
    );
    const { _id, fileKey } = await video(run._id, { published: false });
    const id = String(_id);
    const stream = { workspaceId: TEST_WORKSPACE_ID, fileKey, ladder: 'v1', heights: [240, 360], durationSec: 60 };
    expect(await getPlayback(teaches, id)).toEqual({ ...stream, as: 'staff' });
    expect(await getPlayback(learns, id)).toBeNull();
    await Lesson.updateOne({ _id }, { $set: { published: true } });
    expect(await getPlayback(learns, id)).toEqual({ ...stream, as: 'learner' });
    expect(await getPlayback(outside, id)).toBeNull();
    expect(await getPlayback(null, id)).toBeNull();
    expect(await getPlayback(learns, 'nonsense')).toBeNull();

    // Taken down by the platform; its paid time over; not made yet.
    const { matchedCount } = await Lesson.updateOne(
      { _id },
      { $set: { hiddenByPlatform: { reason: 'x', at: new Date() } } },
    );
    expect([matchedCount, await getPlayback(learns, id)]).toEqual([1, null]);
    await Lesson.updateOne({ _id }, { $unset: { hiddenByPlatform: 1 } });
    await Enrollment.updateOne({ studentId: student._id }, { $set: { accessUntil: new Date(Date.now() - 1000) } });
    expect(await getPlayback(learns, id)).toBeNull();
    await Enrollment.updateOne({ studentId: student._id }, { $unset: { accessUntil: 1 } });
    expect(await getPlayback(learns, id)).toMatchObject({ as: 'learner' });
    await Lesson.updateOne({ _id }, { $set: { 'stream.status': 'pending' } });
    expect(await getPlayback(teaches, id)).toBeNull();
  });

  it('is nobody of another workspace, whose lists are its own too', async () => {
    const owner = await User.create({ name: 'Ravi Owner', email: `ravi.${newId()}@example.test`, status: 'active' });
    const other = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email ?? '' },
      'Ravi Chemistry',
    );
    const { student, run } = await classOf();
    const theirs = await withWorkspace(other.id, () => video(run._id));
    const mine = await video(run._id);
    await VideoPackage.create(pack(mine.fileKey ?? ''));
    expect(await getPlayback(await viewerOf(student), String(theirs._id))).toBeNull();
    expect(await getPlayback(await viewerOf(owner), String(mine._id))).toBeNull();
    const here = { workspaceId: TEST_WORKSPACE_ID, fileKey: mine.fileKey ?? '', ladder: 'v1' } as const;
    expect(await playlistOf(here, 'master')).toEqual({
      prefix: `${mine.fileKey}-hls-v1/`,
      text: '#EXTM3U\n240p.m3u8\n',
    });
    expect((await playlistOf(here, '240p'))?.text).toContain('240p-0.m4s');
    expect(await playlistOf(here, '720p')).toBeNull();
    expect(await playlistOf({ ...here, workspaceId: other.id }, 'master')).toBeNull();
  });

  it('is anyone while it is the free preview of a course on sale, and a student of it as a student', async () => {
    const { student, run } = await classOf();
    const { _id } = await video(run._id, { preview: true });
    const id = String(_id);
    expect(await getPlayback(null, id)).toBeNull();
    const page = await Listing.create({
      ...{ itemId: run._id, offeringId: run._id, courseId: run.courseId, slug: `motion-${newId()}`, title: 'Physics' },
      ...{ pricing: 'paid', price: 49_900, status: 'published', publishedAt: new Date() },
    });
    expect(await getPlayback(null, id)).toMatchObject({ as: 'preview', workspaceId: TEST_WORKSPACE_ID });
    const outside = await viewerOf(await makeUser({ presets: ['student'] }));
    expect(await getPlayback(outside, id)).toMatchObject({ as: 'preview' });
    expect(await getPlayback(await viewerOf(student), id)).toMatchObject({ as: 'learner' });
    await Listing.updateOne({ _id: page._id }, { $set: { status: 'removed' } });
    expect(await getPlayback(outside, id)).toBeNull();
  });

  it('shows a student their own name and number over it, and their teacher nothing', async () => {
    const { teacher, student, run } = await classOf();
    const { _id } = await video(run._id);
    await User.updateOne({ _id: student._id }, { $set: { phone: '919876543210' } });
    await signInAs(student);
    expect((await getLesson(String(run._id), String(_id))).watermark).toBe(`${student.name} · +919876543210`);
    await signInAs(teacher);
    expect((await getLesson(String(run._id), String(_id))).watermark).toBeNull();
  });
});

describe('a ticket', () => {
  const ticket = {
    ...({ purpose: 'video-media', lessonId: String(newId()), ladder: 'v1', pid: crypto.randomUUID() } as const),
    session: { uid: String(newId()), sv: 1, ws: TEST_WORKSPACE_ID },
  };
  it('opens as it was made, not once changed, and not once its time is over', async () => {
    const sealed = await sealVideoTicket(ticket, 600);
    expect(await openVideoTicket(sealed)).toEqual(ticket);
    expect(sealed).not.toContain(ticket.lessonId);
    expect(await openVideoTicket(`${sealed.slice(0, -4)}AAAA`)).toBeNull();
    expect(await openVideoTicket('nonsense')).toBeNull();
    // A minute is allowed for clocks that differ.
    expect(await openVideoTicket(await sealVideoTicket(ticket, -61))).toBeNull();
  });
});

describe('devices at once (VID-05)', () => {
  let user: string;
  const id = () => crypto.randomUUID();
  // Two in the same millisecond have no order.
  const start = async (pid: string, ws = TEST_WORKSPACE_ID) => {
    await new Promise((done) => setTimeout(done, 2));
    return startPlayback(ws, user, pid);
  };
  // As if nothing was heard from it for a minute and a half.
  const silence = (pid: string) => nearRedis().del(`vp:hb:${pid}`);
  beforeEach(() => {
    user = String(newId());
  });

  it('stops the one that started first when a third starts', async () => {
    const [phone, laptop, tablet] = [id(), id(), id()];
    for (const pid of [phone, laptop]) expect(await start(pid)).toBe('ok');
    expect(await keepPlaying(phone)).toBe('ok');
    expect(await start(tablet)).toBe('ok');
    expect(await Promise.all([phone, laptop, tablet].map(keepPlaying))).toEqual(['stopped', 'ok', 'ok']);
    // It cannot come back under the same name, and starting anew takes the oldest one's place.
    expect(await start(phone)).toBe('stopped');
    expect(await start(id())).toBe('ok');
    expect(await Promise.all([laptop, tablet].map(keepPlaying))).toEqual(['stopped', 'ok']);
  });

  it('gives the place of one that fell silent away, and counts it as the newest when it goes on', async () => {
    const [phone, laptop, tablet] = [id(), id(), id()];
    await start(phone);
    await start(laptop);
    await silence(phone);
    await start(tablet);
    expect(await keepPlaying(laptop)).toBe('ok');
    expect(await keepPlaying(phone)).toBe('ok');
    expect(await Promise.all([laptop, tablet, phone].map(keepPlaying))).toEqual(['stopped', 'ok', 'ok']);
  });

  it('counts the same playback once when it loads its lists again, in its own place', async () => {
    const [phone, laptop] = [id(), id()];
    await start(phone);
    await start(laptop);
    await start(phone);
    await start(id());
    expect(await Promise.all([phone, laptop].map(keepPlaying))).toEqual(['stopped', 'ok']);
  });

  it('follows the workspace’s own number, and never counts another workspace’s videos', async () => {
    const value = { devicesAtOnce: 1, hd: false };
    await Setting.create({ key: 'video', value, updatedBy: newId() });
    const [phone, laptop, there] = [id(), id(), id()];
    await start(phone);
    const other = String(newId());
    await start(there, other);
    expect(await keepPlaying(phone)).toBe('ok');
    await start(laptop);
    expect(await Promise.all([phone, laptop, there].map(keepPlaying))).toEqual(['stopped', 'ok', 'ok']);
    await Setting.deleteMany({ key: 'video' });
  });

  it('keeps nothing for ever, and lets a playback nobody knows go on', async () => {
    const pid = id();
    await start(pid);
    const near = nearRedis();
    const lives = await Promise.all(
      [`vp:${TEST_WORKSPACE_ID}:${user}`, `vp:of:${pid}`, `vp:hb:${pid}`].map((k) => near.ttl(k)),
    );
    expect(lives.map((sec) => sec > 0)).toEqual([true, true, true]);
    expect(lives[2]).toBeLessThanOrEqual(90);
    expect(await keepPlaying(id())).toBe('ok');
  });
});
