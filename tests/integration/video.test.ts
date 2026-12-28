import { beforeAll, describe, expect, it } from 'vitest';
import { Lesson } from '@/lib/models/lesson';
import { VideoPackage } from '@/lib/models/video-package';
import { withWorkspace } from '@/lib/tenancy';
import { newId } from '../factories';

beforeAll(async () => {
  await Promise.all([Lesson.createIndexes(), VideoPackage.createIndexes()]);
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
