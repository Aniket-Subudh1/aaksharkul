import { readFileSync } from 'node:fs';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { describe, expect, it, vi } from 'vitest';

const extra: { S3_FORCE_PATH_STYLE?: boolean } = {};
vi.mock('@/lib/env', () => ({
  env: () => ({
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: 'http://storage.test',
    S3_FORCE_PATH_STYLE: true,
    S3_BUCKET: 'lms',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
    LOG_LEVEL: 'error',
    ...extra,
  }),
}));

const { presignDownload, presignMany, presignParts } = await import('./storage');

async function dispositionOf(fileName: string) {
  const url = new URL(await presignDownload('lesson-video/a/b/c.mp4', fileName));
  return url.searchParams.get('response-content-disposition') ?? '';
}

describe('presignDownload', () => {
  // S3 answers 400 "Header value cannot be represented using ISO-8859-1" to anything else, so the file would not open.
  it.each([
    ['an accent kept as its own character (macOS)', 'Vide\u0301o 1-CEP.mp4', 'Video 1-CEP.mp4'],
    ['Odia', 'ପରୀକ୍ଷା.mp4', '.mp4'],
    ['an emoji and curly quotes', 'Unit 1 “intro” 🎓.mp4', 'Unit 1 intro .mp4'],
    ['half an emoji, cut by the length limit', 'cut \ud83c.mp4', 'cut .mp4'],
  ])('keeps the header ASCII for %s', async (_case, name, plain) => {
    const header = await dispositionOf(name);
    expect(header).toMatch(/^[\x20-\x7e]+$/);
    expect(header.startsWith(`inline; filename="${plain}"; filename*=UTF-8''`)).toBe(true);
  });

  it('gives the browser the real name', async () => {
    const header = await dispositionOf('ପରୀକ୍ଷା (final).mp4');
    const exact = header.slice(header.indexOf("UTF-8''") + 7);
    expect(exact).not.toMatch(/[()]/);
    expect(decodeURIComponent(exact)).toBe('ପରୀକ୍ଷା (final).mp4');
  });

  it('cannot be broken out of with a quote or a backslash', async () => {
    expect(await dispositionOf('a"; evil=\\1.pdf')).toMatch(/^inline; filename="a; evil=1\.pdf"; filename\*=UTF-8''/);
  });

  it('names a file with nothing plain in it', async () => {
    expect(await dispositionOf('ପରୀକ୍ଷା')).toMatch(/^inline; filename="file"; filename\*=UTF-8''/);
  });
});

describe('presignMany', () => {
  it('signs each file for its own time, in the order asked', async () => {
    const links = await presignMany([
      { key: 'w/lesson-video/o/u/a-hls-v1/init_0.mp4', expiresIn: 600 },
      { key: 'w/lesson-video/o/u/a-hls-v1/240p-1.m4s', expiresIn: 608 },
    ]);
    const [first, second] = links.map((link) => new URL(link));
    expect(first.origin + first.pathname).toBe('http://storage.test/lms/w/lesson-video/o/u/a-hls-v1/init_0.mp4');
    expect(second.pathname).toBe('/lms/w/lesson-video/o/u/a-hls-v1/240p-1.m4s');
    expect([first, second].map((link) => link.searchParams.get('X-Amz-Expires'))).toEqual(['600', '608']);
    const signatures = [first, second].map((link) => link.searchParams.get('X-Amz-Signature'));
    expect(signatures[0]).toMatch(/^[\da-f]{64}$/);
    expect(signatures[0]).not.toBe(signatures[1]);
    expect(await presignMany([])).toEqual([]);
  });

  // One of the links is signed by the library and the rest by us: a store must not be able to tell.
  it.each([true, false])('writes each link as the library would, the bucket in the path: %s', async (inPath) => {
    vi.useFakeTimers({ now: new Date('2026-12-28T23:59:30Z'), toFake: ['Date'] });
    const key = 'w/lesson-video/o/u/a-hls-v1/480p-599.m4s';
    const store = new S3Client({
      region: 'us-east-1',
      endpoint: 'http://storage.test',
      forcePathStyle: inPath,
      credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
    });
    const theirs = new URL(
      await getSignedUrl(store, new GetObjectCommand({ Bucket: 'lms', Key: key }), { expiresIn: 5392 }),
    );
    vi.resetModules();
    extra.S3_FORCE_PATH_STYLE = inPath;
    const fresh = await import('./storage');
    const ours = new URL((await fresh.presignMany([{ key, expiresIn: 5392 }]))[0]);
    delete extra.S3_FORCE_PATH_STYLE;
    vi.useRealTimers();
    expect(ours.origin + ours.pathname).toBe(theirs.origin + theirs.pathname);
    expect(Object.fromEntries(ours.searchParams)).toEqual(Object.fromEntries(theirs.searchParams));
  });
});

describe('presignParts', () => {
  // M22b (VID-12), as R2 was seen to take them: the size is part of the signature, so a part of another one is refused; and
  // no checksum is, as the library knows none when it signs and would put in that of an empty body.
  it('gives each part a link of its own, for exactly its size and for six hours', async () => {
    const links = await presignParts('w/lesson-video/o/u/a.mov', 'the-upload', [
      { part: 1, bytes: 16_777_216 },
      { part: 3, bytes: 6_445_568 },
    ]);
    const asked = links.map((link) => new URL(link));
    expect(asked.map((link) => link.origin + link.pathname)).toEqual(
      Array(2).fill('http://storage.test/lms/w/lesson-video/o/u/a.mov'),
    );
    const said = (name: string) => asked.map((link) => link.searchParams.get(name));
    expect(said('partNumber')).toEqual(['1', '3']);
    expect(said('uploadId')).toEqual(['the-upload', 'the-upload']);
    expect(said('X-Amz-Expires')).toEqual(['21600', '21600']);
    expect(said('X-Amz-SignedHeaders')).toEqual(['content-length;host', 'content-length;host']);
    expect(links.join()).not.toMatch(/checksum/i);
    expect(new Set(said('X-Amz-Signature')).size).toBe(2);
  });
});

describe('what the store charges for (01 D36)', () => {
  // A storage class other than the ordinary one is charged by the started million of operations, with nothing included:
  // six operations cost $9.92 in December 2026. Nothing that speaks to the store may name one.
  it('names no storage class', () => {
    for (const file of ['lib/integrations/storage.ts', 'scripts/s3-setup.ts']) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/StorageClass|STANDARD_IA|LifecycleConfiguration/);
    }
  });
});
