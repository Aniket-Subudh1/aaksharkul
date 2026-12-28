import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/video/[lessonId]/[playlist]/route';
import { POST } from '@/app/api/video/playing/route';
import { openVideoTicket, sealVideoTicket } from '@/lib/auth/tokens';
import { playlistEntries } from '@/lib/domain/video';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { nearRedis, redis } from '@/lib/queue';
import type { VideoLadder } from '@/lib/schemas/video';
import { enroll, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M22 (VID-01, VID-03, VID-05, VID-06): the lists a player loads, as it loads them.

beforeAll(async () => {
  await Promise.all([Lesson.createIndexes(), VideoPackage.createIndexes()]);
});
afterAll(async () => {
  await Promise.all([nearRedis().quit(), redis().quit()]);
});

const rung = (name: string, i: number) => ({
  name,
  text: [
    ...['#EXTM3U', `#EXT-X-MAP:URI="init_${i}.mp4"`, '#EXTINF:6.000000,', `${name}-0.m4s`],
    ...['#EXTINF:6.000000,', `${name}-1.m4s`, '#EXTINF:3.000000,', `${name}-2.m4s`, '#EXT-X-ENDLIST', ''],
  ].join('\n'),
});
const pack = (fileKey: string, ladder: VideoLadder, names: string[]) =>
  VideoPackage.create({
    ...{ fileKey, ladder, prefix: `${fileKey.replace('.mp4', '')}-hls-${ladder}/`, bytes: 100 },
    master: ['#EXTM3U', ...names.flatMap((name) => ['#EXT-X-STREAM-INF:BANDWIDTH=1', `${name}.m3u8`]), ''].join('\n'),
    rungs: names.map(rung),
  });

async function world(over: Record<string, unknown> = {}) {
  const [teacher, student] = await Promise.all([
    makeUser({ presets: ['teacher'] }),
    makeUser({ presets: ['student'] }),
  ]);
  const run = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  await enroll(run._id, student._id);
  const fileKey = `ws/lesson-video/${newId()}.mp4`;
  const lesson = await Lesson.create({
    ...{ offeringId: run._id, moduleId: newId(), order: 1, kind: 'video', title: 'Motion', published: true },
    ...{ durationSec: 15, fileKey, stream: { ladder: 'v1', status: 'ready', heights: [240, 360] }, ...over },
  });
  await pack(fileKey, 'v1', ['240p', '360p']);
  return { teacher, student, run, lesson, fileKey, id: String(lesson._id) };
}

const ask = (lessonId: string, address: string) => {
  const [playlist] = address.split('?');
  return GET(new Request(`http://localhost:3000/api/video/${lessonId}/${address}`), {
    params: Promise.resolve({ lessonId, playlist }),
  });
};
const start = (lessonId: string, p: string = crypto.randomUUID()) => ask(lessonId, `master.m3u8?p=${p}`);
// The address of each quality's list, as the player reads it from the first.
const qualities = async (answer: Response) => playlistEntries(await answer.text()).map(({ uri }) => uri);
const nobody = () => switchBrowser(new Map());
const playing = async (p: string) => {
  const answer = await POST(new Request(`http://localhost:3000/api/video/playing?p=${p}`, { method: 'POST' }));
  return answer.ok ? (await answer.json()).playback : answer.status;
};
const sell = (run: { _id: Types.ObjectId; courseId: Types.ObjectId }) =>
  Listing.create({
    ...{ itemId: run._id, offeringId: run._id, courseId: run.courseId, slug: `motion-${newId()}`, title: 'Physics' },
    ...{ pricing: 'paid', price: 49_900, status: 'published', publishedAt: new Date() },
  });

describe('GET /api/video/[lessonId]/[playlist]', () => {
  it('gives a student the qualities, then each one’s pieces by links that end one after another', async () => {
    const { student, id, fileKey } = await world();
    await signInAs(student);
    const master = await start(id);
    expect([master.status, master.headers.get('content-type'), master.headers.get('cache-control')]).toEqual([
      ...[200, 'application/vnd.apple.mpegurl', 'private, no-store'],
    ]);
    const [low, high] = await qualities(master);
    expect([low.split('?')[0], high.split('?')[0]]).toEqual(['240p.m3u8', '360p.m3u8']);

    const answer = await ask(id, high);
    expect([answer.status, answer.headers.get('cache-control')]).toEqual([200, 'private, no-store']);
    const text = await answer.text();
    const links = playlistEntries(text).map(({ uri }) => new URL(uri));
    const folder = `${fileKey.replace('.mp4', '')}-hls-v1/`;
    expect(links.map((link) => link.pathname.split(folder)[1])).toEqual([
      ...['init_1.mp4', '360p-0.m4s', '360p-1.m4s', '360p-2.m4s'],
    ]);
    // The opening file lives as long as the last piece: 600 + 12 × 4 / 3.
    expect(links.map((link) => link.searchParams.get('X-Amz-Expires'))).toEqual(['616', '600', '608', '616']);
    expect(links.every((link) => link.searchParams.has('X-Amz-Signature'))).toBe(true);
    // The teacher's own file is named nowhere (VID-06).
    expect(text).not.toContain(fileKey);
    expect(text).toContain('#EXT-X-ENDLIST');
  });

  it('is not found for whoever may not play it, a list it has not, and an address made up', async () => {
    const { student, id } = await world();
    const outside = await makeUser({ presets: ['student'] });
    nobody();
    expect((await start(id)).status).toBe(404);
    await signInAs(outside);
    expect((await start(id)).status).toBe(404);
    await signInAs(student);
    const [low] = await qualities(await start(id));
    expect((await ask(id, low.replace('240p', '720p'))).status).toBe(404);
    for (const address of ['240p.mp4', '../x.m3u8', 'master.m3u8x']) expect((await ask(id, address)).status).toBe(404);
    expect((await ask('nonsense', 'master.m3u8')).status).toBe(404);
    // A student's player must name itself, or the limit could not count it.
    expect((await ask(id, 'master.m3u8')).status).toBe(400);
    expect((await ask(id, 'master.m3u8?p=1')).status).toBe(400);
  });

  it('asks again who is watching at every list, whatever the ticket', async () => {
    const { student, id } = await world();
    const other = await world();
    await signInAs(student);
    const [low] = await qualities(await start(id));
    expect((await ask(id, low)).status).toBe(200);
    expect((await ask(id, '240p.m3u8')).status).toBe(403);
    expect((await ask(id, `${low.slice(0, -4)}AAAA`)).status).toBe(403);
    expect((await ask(other.id, low)).status).toBe(403);
    nobody();
    expect((await ask(id, low)).status).toBe(404);
    await signInAs(other.student);
    expect((await ask(id, low)).status).toBe(404);
    await signInAs(student);
    await Enrollment.updateOne({ studentId: student._id }, { $set: { accessUntil: new Date(Date.now() - 1000) } });
    expect((await ask(id, low)).status).toBe(404);
  });

  it('stops the first of three devices, at its next list and at “still playing”', async () => {
    const { student, id } = await world();
    await signInAs(student);
    const [phone, laptop, tablet] = [1, 2, 3].map(() => crypto.randomUUID());
    const [low] = await qualities(await start(id, phone));
    await new Promise((done) => setTimeout(done, 2));
    await start(id, laptop);
    expect((await ask(id, low)).status).toBe(200);
    expect((await start(id, tablet)).status).toBe(200);
    expect((await ask(id, low)).status).toBe(403);
    expect((await start(id, phone)).status).toBe(403);
    // With no session at all: only the id counts.
    nobody();
    expect(await Promise.all([phone, laptop, tablet].map(playing))).toEqual(['stopped', 'ok', 'ok']);
    expect(await playing('1')).toBe(400);
  });

  it('counts no devices for a teacher, who may watch a draft', async () => {
    const { teacher, id } = await world({ published: false });
    await signInAs(teacher);
    for (let i = 0; i < 3; i++) {
      const [low] = await qualities(await ask(id, 'master.m3u8'));
      expect((await ask(id, low)).status).toBe(200);
    }
  });

  it('plays a free preview to anyone, and its ticket gives a student no way around the limit', async () => {
    const { student, run, id } = await world({ preview: true });
    await sell(run);
    nobody();
    const [low] = await qualities(await ask(id, 'master.m3u8'));
    expect((await ask(id, low)).status).toBe(200);
    await signInAs(student);
    expect((await ask(id, low)).status).toBe(403);
  });

  it('opens for the student app by its ticket alone, while the account and its session last', async () => {
    const { student, id } = await world();
    nobody();
    const session = { uid: String(student._id), sv: student.sessionVersion, ws: TEST_WORKSPACE_ID };
    const ticket = { purpose: 'video-start', lessonId: id, pid: crypto.randomUUID(), session } as const;
    const t = encodeURIComponent(await sealVideoTicket(ticket, 300));
    const [low] = await qualities(await ask(id, `master.m3u8?t=${t}`));
    expect((await ask(id, low)).status).toBe(200);
    // A ticket to the pieces does not start a video again, and one to start opens no pieces.
    const k = new URL(`http://x/${low}`).searchParams.get('k') ?? '';
    expect(await openVideoTicket(k)).toMatchObject({ purpose: 'video-media', pid: ticket.pid, session });
    expect((await ask(id, `master.m3u8?t=${encodeURIComponent(k)}`)).status).toBe(403);
    expect((await ask(id, `240p.m3u8?k=${t}`)).status).toBe(403);
    // Made for a workspace they are not in.
    const elsewhere = await sealVideoTicket({ ...ticket, session: { ...session, ws: String(newId()) } }, 300);
    expect((await ask(id, `master.m3u8?t=${encodeURIComponent(elsewhere)}`)).status).toBe(404);
    // Signed out everywhere.
    await User.updateOne({ _id: student._id }, { $inc: { sessionVersion: 1 } });
    expect((await ask(id, low)).status).toBe(404);
  });

  it('goes on in the qualities it was opened in while the video is made again with 720p', async () => {
    const { student, id, lesson, fileKey } = await world();
    await signInAs(student);
    const [low] = await qualities(await start(id));
    await pack(fileKey, 'v1hd', ['240p', '360p', '480p', '720p']);
    const stream = { ladder: 'v1hd', status: 'ready', heights: [240, 360, 480, 720] };
    await Lesson.updateOne({ _id: lesson._id }, { $set: { stream } });
    expect(await (await ask(id, low)).text()).toContain('-hls-v1/240p-0.m4s');
    expect(await qualities(await start(id))).toHaveLength(4);
  });

  it('refuses a script that starts video after video', async () => {
    const { student, id } = await world();
    await signInAs(student);
    const answers = await Promise.all(Array.from({ length: 61 }, () => ask(id, 'master.m3u8')));
    expect(
      answers
        .map(({ status }) => status)
        .sort()
        .slice(-2),
    ).toEqual([400, 429]);
  });
});
