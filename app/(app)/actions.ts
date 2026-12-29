'use server';

import { action } from '@/lib/action';
import { requireBuilder, requireCourseEditor, requireTeach } from '@/lib/auth/access';
import { db } from '@/lib/db';
import { buildKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { formatBytes } from '@/lib/format';
import { presignUpload } from '@/lib/integrations/storage';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Submission } from '@/lib/models/submission';
import { limit, tally } from '@/lib/rate-limit';
import { PROCTOR_LIMITS } from '@/lib/schemas/assessment';
import { CreateUpload, UPLOAD_PURPOSES, WORKSPACE_DAY_BYTES } from '@/lib/schemas/uploads';
import { workspaceInScope } from '@/lib/tenancy';

// The server decides the key and returns a 5-minute presigned PUT; the browser sends the bytes to storage.
export const createUpload = action({ input: CreateUpload, can: 'member' }, async (input, viewer) => {
  const rule = UPLOAD_PURPOSES[input.purpose];
  if (!rule.contentTypes.some((type) => type === input.contentType)) {
    throw new AppError('VALIDATION', `This file type cannot be uploaded here. Choose a ${rule.accepts} file.`);
  }
  if (input.size > rule.maxBytes) {
    throw new AppError('VALIDATION', `This file is larger than ${formatBytes(rule.maxBytes)}.`);
  }
  // "who may upload".
  switch (input.purpose) {
    case 'lesson-video':
    case 'lesson-doc':
    case 'lesson-thumb':
      // M14 (ROL-04): a teaching assistant adds lessons too; M20: so does whoever builds the course.
      await requireBuilder(viewer, input.contextId);
      break;
    case 'offering-cover':
      await requireTeach(viewer, input.contextId);
      break;
    case 'syllabus':
      // CRS-07: the course's coordinator or an administrator (who may still name a course that does not exist).
      await requireCourseEditor(viewer, input.contextId);
      await db();
      if (!(await Course.exists({ _id: input.contextId }))) throw new AppError('NOT_FOUND', 'Course not found.');
      break;
    case 'submission':
      // M04 T5: the context is the assessment; the student must have an attempt on it running.
      await db();
      if (!(await Submission.exists({ assessmentId: input.contextId, studentId: viewer.id, status: 'in_progress' }))) {
        throw new AppError('FORBIDDEN', 'Start the assessment before uploading your answer.');
      }
      break;
    case 'proctor-snapshot': {
      // M04b (TP-08): the context is the attempt — this person's, running, on a test that takes snapshots, with room
      // for more. One every 30 s at most, so these have their own limit.
      await db();
      const attempt = await Submission.findOne(
        {
          _id: input.contextId,
          studentId: viewer.id,
          status: 'in_progress',
          [`proctor.snapshots.${PROCTOR_LIMITS.snapshots - 1}`]: { $exists: false },
        },
        { assessmentId: 1 },
      ).lean();
      const test = attempt && (await Assessment.findById(attempt.assessmentId, { proctoring: 1 }).lean());
      if (!test?.proctoring?.camera) throw new AppError('FORBIDDEN', 'This attempt takes no camera snapshots.');
      await limit('snapshot', viewer.id, 4, 60_000);
      break;
    }
    case 'workspace-logo':
      // M20 (SMP-11): the workspace's own logo, by whoever keeps its settings.
      if (!viewer.permissions.has('workspace.settings') || input.contextId !== viewer.workspace?.id) {
        throw new AppError('FORBIDDEN', 'You do not have access to this action.');
      }
      break;
    default:
      throw new AppError('FORBIDDEN', 'You do not have access to this action.');
  }
  if (input.purpose !== 'proctor-snapshot') await limit('upload', viewer.id, 60, 60 * 60_000);
  const workspaceId = await workspaceInScope();
  // M26 (LCH-06): what one workspace uploads in a day has a limit, as storage is paid for by all. The answers and the
  // photos of a test are never refused for it.
  if (input.purpose !== 'proctor-snapshot' && input.purpose !== 'submission') {
    const day = 24 * 60 * 60_000;
    if ((await tally('upload-day', workspaceId, day, input.size)) > WORKSPACE_DAY_BYTES) {
      const used = await tally('upload-day', workspaceId, day, -input.size);
      throw new AppError(
        'RATE_LIMITED',
        `This file does not fit in today’s uploads: ${formatBytes(used)} of ${formatBytes(WORKSPACE_DAY_BYTES)} are used. Try again tomorrow.`,
      );
    }
  }
  const key = buildKey(workspaceId, input.purpose, input.contextId, viewer.id, crypto.randomUUID(), input.contentType);
  return { key, url: await presignUpload(key, input.contentType, input.size) };
});
