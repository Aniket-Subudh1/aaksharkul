import { uploadPurpose, type UploadPurpose } from '@/lib/schemas/uploads';

const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'image/heic': 'heic',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'text/csv': 'csv',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

// <workspaceId>/<purpose>/<contextId>/<userId>/<file>; the file part never contains a slash. The workspace comes first
// (M19), so a workspace's files share a prefix and the file route refuses another workspace's key.
const KEY = /^([a-f\d]{24})\/([a-z-]+)\/([a-f\d]{24})\/([a-f\d]{24})\/[\w-]+\.[a-z\d]+$/i;

// M21: where a workspace's id stands in a key, for a file that is the platform's own (a run's bank file).
export const PLATFORM_FILES = '0'.repeat(24);

// M27 (HON-06): how many days the files of a test are kept: its locked paper after the last window closed, for a phone that
// is still to hand in; the answers' files and sheets after the hand-in or, where it came later, the results; the camera's
// pictures after the hand-in at the most, as a workspace may choose fewer once results are out (`snapshotRetentionDays`).
// A year is what the DPDP Rules ask for; the lawyer's word comes with M27's Part 6.
export const KEPT_DAYS = { paper: 30, answers: 365, pictures: 365 } as const;

// The extension comes from the content type, never from the person's file name.
export function extFor(contentType: string): string {
  const ext = EXTENSIONS[contentType];
  if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
  return ext;
}

export function buildKey(
  workspaceId: string,
  purpose: UploadPurpose,
  contextId: string,
  userId: string,
  uuid: string,
  contentType: string,
): string {
  return `${workspaceId}/${purpose}/${contextId}/${userId}/${uuid}.${extFor(contentType)}`;
}

export type KeyOwner = { workspaceId: string; purpose: UploadPurpose; contextId: string; userId: string };

export function parseKey(key: string): KeyOwner | null {
  const match = KEY.exec(key);
  const purpose = uploadPurpose.safeParse(match?.[2]);
  if (!match || !purpose.success) return null;
  return { workspaceId: match[1], purpose: purpose.data, contextId: match[3], userId: match[4] };
}

// The worker's thumbnail of a video sits beside it under its prefix, so /api/files authorizes it by its rule.
export function frameKeyOf(fileKey: string): string {
  return fileKey.replace(/\.[a-z\d]+$/i, '-frame.jpg');
}

// The keys a frame's video may have, as a lesson is found by its video's key and not by its frame's.
export function videoKeysOf(frameKey: string): string[] {
  return ['mp4', 'mov', 'webm'].map((ext) => frameKey.replace(/-frame\.jpg$/, `.${ext}`));
}

// The upload's own id: the last part of its key without the extension. One media job per file.
export function fileUuid(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1).replace(/\.[a-z\d]+$/i, '');
}

// M23 (INS-02): lessons of several batches share their files. Of the files a lesson let go, those that no lesson holds
// any more; a video's frame stays as long as the video does.
export function filesToDelete(released: readonly string[], held: readonly string[]): string[] {
  const family = (key: string) => fileUuid(key).replace(/-frame$/, '');
  const kept = new Set(held.map(family));
  return [...new Set(released)].filter((key) => !kept.has(family(key)));
}

// M22b (VID-12): a video goes to storage in parts of 16 MiB, so a broken connection costs at most the parts on their way.
// The largest file, 10 GB, has 597: the store lists up to 1,000 in one answer.
const PART_BYTES = 16 * 1024 * 1024;

export const partCount = (size: number) => Math.ceil(size / PART_BYTES);

// Where a part lies in its file. Parts are counted from 1; the last one is the rest.
export function partRange(size: number, part: number): { start: number; end: number } {
  return { start: (part - 1) * PART_BYTES, end: Math.min(part * PART_BYTES, size) };
}

// The parts still to be sent, by what the store says it has: a part counts only at its exact size.
export function partsLeft(size: number, stored: readonly { part: number; bytes: number }[]): number[] {
  const there = new Map(stored.map(({ part, bytes }) => [part, bytes]));
  return Array.from({ length: partCount(size) }, (_, i) => i + 1).filter((part) => {
    const { start, end } = partRange(size, part);
    return there.get(part) !== end - start;
  });
}

// Where the thumbnail frame is taken: a tenth into the video, at least 1 s in, never past its last second.
export function frameAtSec(durationSec: number): number {
  return Math.min(Math.max(1, Math.round(durationSec / 10)), Math.max(0, durationSec - 1));
}

// What a lesson made from a file is called until someone renames it: the file's name without its extension.
export function lessonTitle(fileName: string): string {
  const name = fileName
    .replace(/\.[a-z\d]{1,5}$/i, '')
    .replace(/[\s_]+/g, ' ')
    .trim();
  return name.slice(0, 160).trim() || 'Lesson';
}

// Strips path separators, reserved and control characters, collapses spaces and keeps at most 120 characters,
// shortening the name in front of its extension.
export function sanitizeFileName(name: string): string {
  const cleaned =
    name
      .replace(/\s+/g, ' ')
      .replace(/[\p{Cc}/\\:*?"<>|]/gu, '')
      .trim()
      .replace(/^\.+/, '') || 'file';
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  const base = ext ? cleaned.slice(0, dot) : cleaned;
  return base.slice(0, 120 - ext.length) + ext;
}
