import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';

export const uploadPurpose = z.enum([
  'lesson-video',
  'lesson-doc',
  'lesson-thumb',
  'offering-cover',
  'syllabus',
  'submission',
  'proctor-snapshot',
  'test-file',
  'live-recording',
  'workspace-logo',
  'site-picture',
  'invoice',
  'payout-file',
  'certificate',
  'export',
]);
export type UploadPurpose = z.infer<typeof uploadPurpose>;

const PICTURE = ['image/jpeg', 'image/png', 'image/webp'];

// M26 (LCH-06): what one workspace may upload in a day: five videos of the largest size.
export const WORKSPACE_DAY_BYTES = 50_000_000_000;

// `accepts` is what the upload box tells the person choosing a file. A purpose with `image` is a picture the
// browser crops to that size and turns into a JPEG before it uploads; never an SVG, which can carry script.
export const UPLOAD_PURPOSES = {
  // M22b (VID-12): what phones and screen recorders make. Our server makes every one of them anew for watching, and the
  // file goes to storage in parts (`UploadStep`), not by `createUpload`.
  'lesson-video': {
    contentTypes: ['video/mp4', 'video/quicktime', 'video/webm'],
    maxBytes: 10_000_000_000,
    accepts: 'MP4, MOV or WebM video',
  },
  'lesson-doc': { contentTypes: ['application/pdf'], maxBytes: 50_000_000, accepts: 'PDF' },
  'lesson-thumb': {
    contentTypes: PICTURE,
    maxBytes: 2_000_000,
    accepts: 'JPEG, PNG or WebP picture',
    image: { width: 1280, height: 720 },
  },
  'offering-cover': {
    contentTypes: PICTURE,
    maxBytes: 2_000_000,
    accepts: 'JPEG, PNG or WebP picture',
    image: { width: 1600, height: 640 },
  },
  syllabus: { contentTypes: ['application/pdf'], maxBytes: 20_000_000, accepts: 'PDF' },
  submission: {
    contentTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/heic'],
    maxBytes: 25_000_000,
    accepts: 'PDF or photo (JPEG, PNG, HEIC)',
  },
  'proctor-snapshot': { contentTypes: ['image/jpeg'], maxBytes: 300_000, accepts: 'JPEG' },
  // M04b (TP-12): made by the worker from a test's results, never uploaded by a browser.
  'test-file': {
    contentTypes: ['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    maxBytes: 200_000_000,
    accepts: 'PDF or Excel',
  },
  // M03c T5: a class or meeting recorded by LiveKit Egress straight to the bucket, never uploaded by a browser.
  'live-recording': { contentTypes: ['video/mp4'], maxBytes: 20_000_000_000, accepts: 'MP4 video' },
  // M20 (SMP-11): a workspace's logo, cut to a square; its context is the workspace.
  'workspace-logo': {
    contentTypes: PICTURE,
    maxBytes: 1_000_000,
    accepts: 'JPEG, PNG or WebP picture',
    image: { width: 512, height: 512 },
  },
  // M25 (SIT-04): a picture of a workspace's landing page, cut wide; its context is the workspace. Anyone sees it
  // once the page it is on is published, and only then.
  'site-picture': {
    contentTypes: PICTURE,
    maxBytes: 2_000_000,
    accepts: 'JPEG, PNG or WebP picture',
    image: { width: 1600, height: 900 },
  },
  // M21 (STO-06): a tax invoice or a credit note, drawn by the worker, never uploaded by a browser. Its context is
  // the document, its owner the buyer.
  invoice: { contentTypes: ['application/pdf'], maxBytes: 5_000_000, accepts: 'PDF' },
  // M21 (STO-10): a run's file for the bank, written by the worker and read by the superadmin alone. It holds account
  // numbers in full. It is the platform's, not a workspace's: its key leads with the platform's own id.
  'payout-file': { contentTypes: ['text/csv'], maxBytes: 20_000_000, accepts: 'CSV' },
  // M21 (STO-12): a course's certificate of completion, drawn by the worker, never uploaded by a browser. Its context
  // is the enrolment, its owner the learner.
  certificate: { contentTypes: ['application/pdf'], maxBytes: 5_000_000, accepts: 'PDF' },
  // M24 (UNI-07): a university's file, made by the worker, never uploaded by a browser. Its context is its record, its
  // owner whoever asked for it.
  export: {
    contentTypes: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    maxBytes: 50_000_000,
    accepts: 'CSV or Excel',
  },
} as const satisfies Record<
  UploadPurpose,
  { contentTypes: readonly string[]; maxBytes: number; accepts: string; image?: { width: number; height: number } }
>;

export const CreateUpload = z.object({
  purpose: uploadPurpose,
  contextId: objectId,
  fileName: z.string().trim().min(1).max(240),
  contentType: z.string().trim().min(1).max(120),
  size: z.coerce.number().int().positive().max(2_000_000_000),
});
export type CreateUpload = z.infer<typeof CreateUpload>;

const uploadKey = z.string().trim().min(1).max(500);

// M22b (VID-12): the four steps by which a lesson's video goes to storage in parts (`/api/uploads`). `start` begins it,
// or goes on with one that stopped; `links` gives a link for each of some parts; `finish` joins them once none is
// missing, and says which are; `drop` forgets it. `mark` tells a file chosen again from another: a digest of its size
// and of its first, middle and last megabyte.
export const LINKS_AT_ONCE = 48;
export const StartVideo = z.object({
  offeringId: objectId,
  fileName: z.string().trim().min(1).max(240),
  contentType: z.string().trim().min(1).max(120),
  size: z.number().int().positive(),
  mark: z.string().regex(/^[\da-f]{64}$/),
});
export type StartVideo = z.infer<typeof StartVideo>;
export const UploadRef = z.object({ key: uploadKey });
export const UploadStep = z.discriminatedUnion('step', [
  StartVideo.extend({ step: z.literal('start') }),
  UploadRef.extend({
    step: z.literal('links'),
    parts: z.array(z.number().int().positive()).min(1).max(LINKS_AT_ONCE),
  }),
  UploadRef.extend({ step: z.literal('finish') }),
  UploadRef.extend({ step: z.literal('drop') }),
]);
export type UploadStep = z.infer<typeof UploadStep>;

// What `/api/uploads` answers: to `start` and `finish` the parts still to come, to `links` a link for each asked for.
export const PartsLeft = UploadRef.extend({ left: z.array(z.number().int().positive()) });
export type PartsLeft = z.infer<typeof PartsLeft>;
export const PartLinks = z.object({ urls: z.array(z.string()) });

// What `FileUpload` writes into its hidden input once the browser has sent the file.
export const UploadedFile = z.object({
  key: uploadKey,
  fileName: z.string().trim().min(1).max(240),
  contentType: z.string().trim().min(1).max(120),
  size: z.coerce.number().int().positive().max(UPLOAD_PURPOSES['lesson-video'].maxBytes),
  durationSec: z.coerce.number().int().positive().max(86_400).optional(),
});
export type UploadedFile = z.infer<typeof UploadedFile>;

// The hidden `name[]` inputs FileUpload writes, one JSON object per finished upload; [] when nothing was uploaded.
// The consuming action still checks each key's prefix against the purpose, context and viewer.
export const uploadedFiles = (max: number) =>
  z.preprocess(
    (value) => value ?? [],
    z
      .array(
        z
          .string()
          .transform((raw, ctx) => {
            try {
              return JSON.parse(raw);
            } catch {
              ctx.addIssue({ code: 'custom', message: 'Upload the file again.' });
              return z.NEVER;
            }
          })
          .pipe(UploadedFile),
      )
      .max(max, max === 1 ? 'Upload one file.' : `Upload at most ${max} files.`),
  );
