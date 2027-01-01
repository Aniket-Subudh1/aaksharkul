'use server';

import { action } from '@/lib/action';
import { requireBuilder, requireCourseEditor, requireTeach } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { acceptFile, fitsToday } from '@/lib/data/uploads';
import { db } from '@/lib/db';
import { buildKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { presignUpload } from '@/lib/integrations/storage';
import { Assessment } from '@/lib/models/assessment';
import { Course } from '@/lib/models/course';
import { Submission } from '@/lib/models/submission';
import { limit } from '@/lib/rate-limit';
import { PROCTOR_LIMITS } from '@/lib/schemas/assessment';
import { CreateUpload } from '@/lib/schemas/uploads';
import { workspaceInScope } from '@/lib/tenancy';

// The server decides the key and returns a 5-minute presigned PUT; the browser sends the bytes to storage. A lesson's
// video goes in parts instead (M22b: `app/api/uploads`).
export const createUpload = action({ input: CreateUpload, can: 'member' }, async (input, viewer) => {
  acceptFile(input.purpose, input);
  // "who may upload".
  switch (input.purpose) {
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
    case 'site-picture':
      // M25 (SIT-04): a picture of the workspace's landing page, by whoever builds it, where the workspace has it.
      if (
        !viewerHas(viewer, 'site') ||
        !viewer.permissions.has('site.manage') ||
        input.contextId !== viewer.workspace?.id
      ) {
        throw new AppError('FORBIDDEN', 'You do not have access to this action.');
      }
      break;
    default:
      throw new AppError('FORBIDDEN', 'You do not have access to this action.');
  }
  if (input.purpose !== 'proctor-snapshot') await limit('upload', viewer.id, 60, 60 * 60_000);
  // The answers and the photos of a test are never refused for the day's limit.
  if (input.purpose !== 'proctor-snapshot' && input.purpose !== 'submission') await fitsToday(input.size);
  const workspaceId = await workspaceInScope();
  const key = buildKey(workspaceId, input.purpose, input.contextId, viewer.id, crypto.randomUUID(), input.contentType);
  return { key, url: await presignUpload(key, input.contentType, input.size) };
});
