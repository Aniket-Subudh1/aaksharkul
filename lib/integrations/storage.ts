import 'server-only';
import { createHash, createHmac, createSecretKey } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';

let client: S3Client | undefined;
let backupClient: S3Client | undefined;
let partsClient: S3Client | undefined;

const clientWith = (accessKeyId: string, secretAccessKey: string, more: S3ClientConfig = {}) =>
  new S3Client({
    ...more,
    region: env().S3_REGION,
    endpoint: env().S3_ENDPOINT,
    forcePathStyle: env().S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId, secretAccessKey },
  });

function s3(): S3Client {
  client ??= clientWith(env().S3_ACCESS_KEY_ID, env().S3_SECRET_ACCESS_KEY);
  return client;
}

// M19b (EDG-06): the bucket of the database's copies, with keys of its own, set only where the copies are made. Same
// store and region as the app's bucket.
export type StorageTarget = 'app' | 'backup';

function bucketOf(target: StorageTarget): { s3: S3Client; bucket: string } {
  if (target === 'app') return { s3: s3(), bucket: env().S3_BUCKET };
  const { BACKUP_S3_BUCKET: bucket, BACKUP_S3_ACCESS_KEY_ID: id, BACKUP_S3_SECRET_ACCESS_KEY: secret } = env();
  if (!bucket || !id || !secret) throw new Error('BACKUP_S3_BUCKET and its keys are not set');
  backupClient ??= clientWith(id, secret);
  return { s3: backupClient, bucket };
}

function integrationFailure(operation: string, fields: Record<string, unknown>, error: unknown): never {
  log.error('storage request failed', { operation, ...fields, error });
  throw new AppError('INTEGRATION', 'Object storage is unavailable. Try again in a minute.');
}

// RFC 6266. S3 answers 400 to a header it cannot say in ISO-8859-1: an accent kept as its own character (macOS names),
// Odia, Hindi, an emoji. So `filename` is plain ASCII and `filename*` carries the real name for the browser.
function disposition(shown: 'inline' | 'attachment', fileName: string): string {
  const name = fileName.toWellFormed();
  const plain = name.normalize('NFD').replace(/[^\x20-\x7e]|["\\]/g, '') || 'file';
  const exact = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${shown}; filename="${plain}"; filename*=UTF-8''${exact}`;
}

export async function presignUpload(key: string, contentType: string, size: number): Promise<string> {
  try {
    return await getSignedUrl(
      s3(),
      new PutObjectCommand({
        Bucket: env().S3_BUCKET,
        Key: key,
        ContentType: contentType,
        ContentLength: size,
      }),
      { expiresIn: 300, signableHeaders: new Set(['content-type']) },
    );
  } catch (error) {
    integrationFailure('presignUpload', { key, contentType, size }, error);
  }
}

// M22b (VID-12): a video in parts, each sent by the browser with a link of its own. When a link is signed there is no body
// to read, and the library would put the checksum of an empty one into it.
function partsS3(): S3Client {
  const { S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env();
  partsClient ??= clientWith(S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, { requestChecksumCalculation: 'WHEN_REQUIRED' });
  return partsClient;
}

const isNamed = (error: unknown, name: string) => error instanceof Error && error.name === name;

// Answers the store's own name for the upload. What is not joined within a week the store lets go by itself.
export async function startParts(key: string, contentType: string): Promise<string> {
  try {
    const { UploadId } = await partsS3().send(
      new CreateMultipartUploadCommand({ Bucket: env().S3_BUCKET, Key: key, ContentType: contentType }),
    );
    if (!UploadId) throw new Error('The store named no upload.');
    return UploadId;
  } catch (error) {
    integrationFailure('startParts', { key, contentType }, error);
  }
}

// Six hours: some of the parts asked for together wait for the ones before them, on a slow line for long. A link lets
// through its own part alone, at exactly its size.
export async function presignParts(
  key: string,
  uploadId: string,
  parts: readonly { part: number; bytes: number }[],
): Promise<string[]> {
  try {
    const of = { Bucket: env().S3_BUCKET, Key: key, UploadId: uploadId };
    return await Promise.all(
      parts.map(({ part, bytes }) =>
        getSignedUrl(partsS3(), new UploadPartCommand({ ...of, PartNumber: part, ContentLength: bytes }), {
          expiresIn: 6 * 60 * 60,
        }),
      ),
    );
  } catch (error) {
    integrationFailure('presignParts', { key, parts: parts.length }, error);
  }
}

export type StoredPart = { part: number; bytes: number; tag: string };

// The parts the store has, up to 1,000; null when it knows no such upload: joined, dropped, or left for over a week.
export async function listParts(key: string, uploadId: string): Promise<StoredPart[] | null> {
  try {
    const { Parts = [] } = await partsS3().send(
      new ListPartsCommand({ Bucket: env().S3_BUCKET, Key: key, UploadId: uploadId }),
    );
    return Parts.flatMap(({ PartNumber: part, Size: bytes, ETag: tag }) =>
      part && bytes && tag ? [{ part, bytes, tag }] : [],
    );
  } catch (error) {
    if (isNamed(error, 'NoSuchUpload')) return null;
    integrationFailure('listParts', { key }, error);
  }
}

export async function joinParts(key: string, uploadId: string, parts: readonly StoredPart[]): Promise<void> {
  try {
    await partsS3().send(
      new CompleteMultipartUploadCommand({
        ...{ Bucket: env().S3_BUCKET, Key: key, UploadId: uploadId },
        MultipartUpload: {
          Parts: parts.toSorted((a, b) => a.part - b.part).map(({ part, tag }) => ({ PartNumber: part, ETag: tag })),
        },
      }),
    );
  } catch (error) {
    integrationFailure('joinParts', { key, parts: parts.length }, error);
  }
}

export async function dropParts(key: string, uploadId: string): Promise<void> {
  try {
    await partsS3().send(new AbortMultipartUploadCommand({ Bucket: env().S3_BUCKET, Key: key, UploadId: uploadId }));
  } catch (error) {
    if (!isNamed(error, 'NoSuchUpload')) integrationFailure('dropParts', { key }, error);
  }
}

// How large a file is; null when there is none.
export async function headSize(key: string): Promise<number | null> {
  try {
    const { ContentLength } = await s3().send(new HeadObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
    return ContentLength ?? null;
  } catch (error) {
    if (isNamed(error, 'NotFound')) return null;
    integrationFailure('headSize', { key }, error);
  }
}

// A small file made here: a test's packed paper (M20c).
export async function putObject(key: string, body: string | Uint8Array, contentType: string): Promise<void> {
  try {
    await s3().send(new PutObjectCommand({ Bucket: env().S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
  } catch (error) {
    integrationFailure('putObject', { key, contentType }, error);
  }
}

// A small file read here: a packed paper, or a sealed sheet (M20c).
export async function readObject(key: string): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const { Body } = await s3().send(new GetObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
    if (!Body) throw new Error('The object has no body.');
    return new Uint8Array(await Body.transformToByteArray());
  } catch (error) {
    integrationFailure('readObject', { key }, error);
  }
}

// `attachment`: saved, and not opened in the tab, as some browsers do with a list in plain text.
export async function presignDownload(
  key: string,
  fileName: string,
  shown: 'inline' | 'attachment' = 'inline',
): Promise<string> {
  try {
    return await getSignedUrl(
      s3(),
      new GetObjectCommand({
        Bucket: env().S3_BUCKET,
        Key: key,
        ResponseContentDisposition: disposition(shown, fileName),
      }),
      { expiresIn: 600 },
    );
  } catch (error) {
    integrationFailure('presignDownload', { key }, error);
  }
}

// M22 (VID-03): links to the many pieces of a video, each with its own life in seconds. The library works out the whole
// request again for every link, which for an hour's 600 pieces is most of what starting a video costs. So it signs one,
// and the rest repeat its signature (AWS Signature Version 4) with their own path and life. The keys are ours, made of
// characters an address may hold as they are.
export async function presignMany(items: { key: string; expiresIn: number }[]): Promise<string[]> {
  try {
    const signed = new URL(await getSignedUrl(s3(), new GetObjectCommand({ Bucket: env().S3_BUCKET, Key: '_' })));
    const folder = signed.pathname.slice(0, -1);
    const { searchParams: query } = signed;
    query.delete('X-Amz-Signature');
    query.set('X-Amz-Expires', '?');
    query.sort();
    const [before, after] = query.toString().split('%3F');
    const [, ...scope] = query.get('X-Amz-Credential')?.split('/') ?? [];
    const head = `AWS4-HMAC-SHA256\n${query.get('X-Amz-Date')}\n${scope.join('/')}\n`;
    const key = createSecretKey(
      scope.reduce<Buffer>(
        (secret, part) => createHmac('sha256', secret).update(part).digest(),
        Buffer.from(`AWS4${env().S3_SECRET_ACCESS_KEY}`),
      ),
    );
    return items.map(({ key: name, expiresIn }) => {
      const path = folder + name;
      const asked = `${before}${expiresIn}${after}`;
      const request = `GET\n${path}\n${asked}\nhost:${signed.host}\n\nhost\nUNSIGNED-PAYLOAD`;
      const digest = createHash('sha256').update(request).digest('hex');
      const signature = createHmac('sha256', key).update(head).update(digest).digest('hex');
      return `${signed.origin}${path}?${asked}&X-Amz-Signature=${signature}`;
    });
  } catch (error) {
    integrationFailure('presignMany', { count: items.length }, error);
  }
}

export async function deleteObjects(keys: string[], target: StorageTarget = 'app'): Promise<void> {
  if (keys.length === 0) return;
  const { s3: store, bucket } = bucketOf(target);
  try {
    for (let index = 0; index < keys.length; index += 1000) {
      const chunk = keys.slice(index, index + 1000);
      await store.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: chunk.map((Key) => ({ Key })) },
        }),
      );
    }
  } catch (error) {
    integrationFailure('deleteObjects', { count: keys.length }, error);
  }
}

// Worker and scripts only (transcode, the database's copies). Both stream through the disk: a lecture original can be
// 10 GB.
export async function downloadToFile(key: string, path: string, target: StorageTarget = 'app'): Promise<void> {
  const { s3: store, bucket } = bucketOf(target);
  try {
    const { Body } = await store.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    // Under Node the SDK returns the HTTP response stream (a Readable).
    if (!(Body instanceof Readable)) throw new Error('The object body is not a Node stream.');
    await pipeline(Body, createWriteStream(path));
  } catch (error) {
    integrationFailure('downloadToFile', { key, path }, error);
  }
}

export async function uploadFromFile(
  key: string,
  path: string,
  contentType: string,
  target: StorageTarget = 'app',
): Promise<void> {
  const { s3: store, bucket } = bucketOf(target);
  try {
    const { size } = await stat(path);
    await store.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: createReadStream(path),
        ContentLength: size,
        ContentType: contentType,
      }),
    );
  } catch (error) {
    integrationFailure('uploadFromFile', { key, path, contentType }, error);
  }
}

export type StoredObject = { key: string; size: number; modifiedAt: Date };

// Every object under a prefix: the database's copies, and the files of one test for the nightly clean-up.
export async function listObjects(prefix: string, target: StorageTarget): Promise<StoredObject[]> {
  const { s3: store, bucket } = bucketOf(target);
  const found: StoredObject[] = [];
  try {
    let token: string | undefined;
    do {
      const page = await store.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key && object.LastModified) {
          found.push({ key: object.Key, size: object.Size ?? 0, modifiedAt: object.LastModified });
        }
      }
      token = page.NextContinuationToken;
    } while (token);
  } catch (error) {
    integrationFailure('listObjects', { prefix }, error);
  }
  return found;
}
