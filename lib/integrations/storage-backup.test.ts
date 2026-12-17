import { afterEach, describe, expect, it, vi } from 'vitest';
import { S3Client } from '@aws-sdk/client-s3';

const settings = vi.hoisted(() => ({
  S3_REGION: 'us-east-1',
  S3_ENDPOINT: 'http://storage.test',
  S3_FORCE_PATH_STYLE: true,
  S3_BUCKET: 'lms',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  BACKUP_S3_BUCKET: 'copies' as string | undefined,
  BACKUP_S3_ACCESS_KEY_ID: 'copies-key',
  BACKUP_S3_SECRET_ACCESS_KEY: 'copies-secret',
  LOG_LEVEL: 'error',
}));
vi.mock('@/lib/env', () => ({ env: () => settings }));

const { deleteObjects, listObjects } = await import('./storage');

afterEach(() => vi.restoreAllMocks());

// M19b (EDG-06): the database's copies go to a bucket of their own, with keys of their own.
describe('the bucket of copies', () => {
  it('is reached with its own keys, page after page', async () => {
    const seen: { bucket: unknown; key: string; token: unknown }[] = [];
    const pages = [
      { Contents: [{ Key: 'db/a.json', Size: 10, LastModified: new Date() }], NextContinuationToken: 'more' },
      { Contents: [{ Key: 'db/b.json', Size: 10, LastModified: new Date() }] },
    ];
    vi.spyOn(S3Client.prototype, 'send').mockImplementation(async function (this: S3Client, command) {
      const input = command.input as { Bucket?: string; ContinuationToken?: string };
      const credentials = await this.config.credentials();
      seen.push({ bucket: input.Bucket, key: credentials.accessKeyId, token: input.ContinuationToken });
      return pages.shift();
    });
    const found = await listObjects('db/', 'backup');
    expect(found.map((o) => o.key)).toEqual(['db/a.json', 'db/b.json']);
    expect(seen).toEqual([
      { bucket: 'copies', key: 'copies-key', token: undefined },
      { bucket: 'copies', key: 'copies-key', token: 'more' },
    ]);
  });

  it('is never touched without its settings', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send');
    settings.BACKUP_S3_BUCKET = undefined;
    await expect(deleteObjects(['db/a.json'], 'backup')).rejects.toThrow('BACKUP_S3_BUCKET');
    expect(send).not.toHaveBeenCalled();
    settings.BACKUP_S3_BUCKET = 'copies';
  });
});
