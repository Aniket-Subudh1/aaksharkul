import 'server-only';
import { requireBuilder } from '@/lib/auth/access';
import { requireViewer, type Viewer } from '@/lib/auth/session';
import { db, isDuplicateKey } from '@/lib/db';
import { buildKey, parseKey, partCount, partRange, partsLeft, sanitizeFileName } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { formatBytes } from '@/lib/format';
import { dropParts, headSize, joinParts, listParts, presignParts, startParts } from '@/lib/integrations/storage';
import { Upload, type UploadDoc } from '@/lib/models/upload';
import { limit, tally } from '@/lib/rate-limit';
import {
  UPLOAD_PURPOSES,
  WORKSPACE_DAY_BYTES,
  type PartsLeft,
  type StartVideo,
  type UploadPurpose,
} from '@/lib/schemas/uploads';
import { workspaceInScope } from '@/lib/tenancy';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
// How long the store keeps the parts of a file that is not whole.
const WEEK_MS = 7 * DAY_MS;

// Whether a file may be uploaded as this, by its type and its size.
export function acceptFile(purpose: UploadPurpose, file: { contentType: string; size: number }): void {
  const { contentTypes, maxBytes, accepts } = UPLOAD_PURPOSES[purpose];
  if (!contentTypes.some((type) => type === file.contentType)) {
    throw new AppError('VALIDATION', `This file type cannot be uploaded here. Choose a ${accepts} file.`);
  }
  if (file.size > maxBytes) throw new AppError('VALIDATION', `This file is larger than ${formatBytes(maxBytes)}.`);
}

// M26 (LCH-06): what one workspace uploads in a day has a limit, as storage is paid for by all. What does not fit is not
// counted.
export async function fitsToday(size: number): Promise<void> {
  const workspaceId = await workspaceInScope();
  if ((await tally('upload-day', workspaceId, DAY_MS, size)) <= WORKSPACE_DAY_BYTES) return;
  const used = await tally('upload-day', workspaceId, DAY_MS, -size);
  throw new AppError(
    'RATE_LIMITED',
    `This file does not fit in today’s uploads: ${formatBytes(used)} of ${formatBytes(WORKSPACE_DAY_BYTES)} are used. Try again tomorrow.`,
  );
}

// M22b (VID-12): a lesson's video, sent by the browser straight to storage in parts. The store is asked each time what it
// has, and only its answer counts: a part that was lost is asked for again, and a file is whole when it says so.

const gone = () => new AppError('NOT_FOUND', 'This upload is no longer here. Choose the file again.');

// The parts still to come; none for a file that is whole, also when our own note of that was lost; null once the store
// has let go of it.
async function partsToCome({ key, size, uploadId }: Pick<UploadDoc, 'key' | 'size' | 'uploadId'>) {
  const there = uploadId ? await listParts(key, uploadId) : null;
  if (there) return partsLeft(size, there);
  return (await headSize(key)) === size ? [] : null;
}

// The same file from the same person into the same course goes on where it stopped, and is never sent twice.
export async function startVideo(viewer: Viewer, input: StartVideo): Promise<PartsLeft> {
  const { offeringId, contentType, size, mark } = input;
  acceptFile('lesson-video', input);
  await requireBuilder(viewer, offeringId);
  await db();
  const file = { offeringId, userId: viewer.id, mark };
  const known = await Upload.findOne(file).lean();
  const left = known && (await partsToCome(known));
  if (known && left) return { key: known.key, left };

  await limit('upload', viewer.id, 60, HOUR_MS);
  const key =
    known?.key ??
    buildKey(await workspaceInScope(), 'lesson-video', offeringId, viewer.id, crypto.randomUUID(), contentType);
  const uploadId = await startParts(key, contentType);
  try {
    // Counted once the store has begun it, so its bad hour uses up nobody's day.
    await fitsToday(size);
    const begun = { uploadId, startedAt: new Date(), wholeAt: null };
    if (known) await Upload.updateOne({ _id: known._id }, { $set: begun });
    else await Upload.create({ ...file, ...begun, key, contentType, size, fileName: sanitizeFileName(input.fileName) });
  } catch (error) {
    await dropParts(key, uploadId);
    // Another tab began the same file at the same moment: both send into that one.
    if (isDuplicateKey(error)) return startVideo(viewer, input);
    throw error;
  }
  return { key, left: partsLeft(size, []) };
}

// The person's own upload, for as long as they build the course it is for. Someone who went to another workspace in
// another tab is told so, as the upload goes on once they are back.
async function ownUpload(viewer: Viewer, key: string) {
  if (parseKey(key)?.workspaceId !== viewer.workspace?.id) {
    throw new AppError('CONFLICT', 'This video is for another workspace. Go back to that workspace, then press Retry.');
  }
  await db();
  const upload = await Upload.findOne({ key, userId: viewer.id }).lean();
  if (!upload) throw gone();
  await requireBuilder(viewer, String(upload.offeringId));
  return upload;
}

export async function videoLinks(viewer: Viewer, key: string, parts: readonly number[]): Promise<string[]> {
  const { size, uploadId } = await ownUpload(viewer, key);
  if (!uploadId || parts.some((part) => part > partCount(size))) throw gone();
  return presignParts(
    key,
    uploadId,
    parts.map((part) => {
      const { start, end } = partRange(size, part);
      return { part, bytes: end - start };
    }),
  );
}

export async function finishVideo(viewer: Viewer, key: string): Promise<PartsLeft> {
  const { _id, size, uploadId, wholeAt } = await ownUpload(viewer, key);
  const there = uploadId ? await listParts(key, uploadId) : null;
  if (uploadId && there) {
    const left = partsLeft(size, there);
    if (left.length > 0) return { key, left };
    await joinParts(key, uploadId, there);
  } else if ((await headSize(key)) !== size) throw gone();
  await Upload.updateOne({ _id }, { $set: { uploadId: null, wholeAt: wholeAt ?? new Date() } });
  return { key, left: [] };
}

// Taken off the list before it was whole. A whole one that no lesson takes goes with the daily sweep.
export async function dropVideo(viewer: Viewer, key: string): Promise<void> {
  const { _id, uploadId } = await ownUpload(viewer, key);
  if (!uploadId) return;
  await dropParts(key, uploadId);
  // The parts were joined and our own note of that was lost: the file is there, and keeps its record.
  if ((await headSize(key)) === null) await Upload.deleteOne({ _id, uploadId });
  else await Upload.updateOne({ _id, uploadId }, { $set: { uploadId: null, wholeAt: new Date() } });
}

export type StoppedUpload = { key: string; name: string; size: number; until: Date };

// The viewer's videos that are not whole yet, for the Lessons page of the course they were for: the newest few.
export async function listStopped(offeringId: string): Promise<StoppedUpload[]> {
  const viewer = await requireViewer('member');
  await requireBuilder(viewer, offeringId);
  await db();
  const since = new Date(Date.now() - WEEK_MS);
  const found = await Upload.find(
    { offeringId, userId: viewer.id, wholeAt: null, startedAt: { $gt: since } },
    { key: 1, fileName: 1, size: 1, startedAt: 1 },
  )
    .sort({ startedAt: -1 })
    .limit(5)
    .lean();
  return found.map(({ key, fileName: name, size, startedAt }) => {
    return { key, name, size, until: new Date(startedAt.getTime() + WEEK_MS) };
  });
}
