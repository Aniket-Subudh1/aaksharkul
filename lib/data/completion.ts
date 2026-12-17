import 'server-only';
import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { completionDate, courseProgress } from '@/lib/domain/completion';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { MAX_LESSONS } from '@/lib/schemas/content';

// M20 (SMP-08): a learner has finished a course the first time every published step is done: a video watched to the
// workspace's share, PDF notes or a link marked done, a quiz step handed in. Set once and never cleared, so a step added
// later does not take it back. Callers check access; the worker calls these too, so nothing here reads the session.

const publishedSteps = (offeringId: string) =>
  Lesson.find({ offeringId, published: true }, { _id: 1 }).limit(MAX_LESSONS).lean();

// After one of the learner's steps is done. True when this finished the course.
export async function settleCompletion(offeringId: string, studentId: string, now: Date): Promise<boolean> {
  await db();
  const [steps, done, enrolment] = await Promise.all([
    publishedSteps(offeringId),
    LessonProgress.find({ offeringId, studentId, completedAt: { $ne: null } }, { lessonId: 1 })
      .limit(MAX_LESSONS)
      .lean(),
    Enrollment.findOne({ offeringId, studentId, status: 'active' }, { completedAt: 1 }).lean(),
  ]);
  if (!enrolment || enrolment.completedAt) return false;
  const finished = new Set(done.map((p) => String(p.lessonId)));
  const at = completionDate(
    null,
    courseProgress(steps.map((s) => ({ published: true, done: finished.has(String(s._id)) }))),
    now,
  );
  if (!at) return false;
  const set = await Enrollment.updateOne({ _id: enrolment._id, completedAt: null }, { $set: { completedAt: at } });
  return set.modifiedCount === 1;
}

// After a step is unpublished or deleted (the `courseCompletion` job): everyone who has now done every published step
// and had not finished. One count of done steps per learner. Answers how many finished.
export async function recomputeCompletion(offeringId: string, now: Date): Promise<number> {
  await db();
  const steps = await publishedSteps(offeringId);
  if (steps.length === 0) return 0;
  const done = await LessonProgress.aggregate<{ _id: Types.ObjectId }>([
    {
      $match: {
        offeringId: new Types.ObjectId(offeringId),
        lessonId: { $in: steps.map((s) => s._id) },
        completedAt: { $ne: null },
      },
    },
    { $group: { _id: '$studentId', n: { $sum: 1 } } },
    { $match: { n: steps.length } },
  ]);
  if (done.length === 0) return 0;
  const set = await Enrollment.updateMany(
    { offeringId, studentId: { $in: done.map((d) => d._id) }, status: 'active', completedAt: null },
    { $set: { completedAt: now } },
  );
  return set.modifiedCount;
}
