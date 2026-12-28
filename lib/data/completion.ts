import 'server-only';
import { Types } from 'mongoose';
import { db } from '@/lib/db';
import { modulesOf } from '@/lib/data/workspaces';
import { completionDate, courseProgress } from '@/lib/domain/completion';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { NO_ID } from '@/lib/models/tenant';
import { queueCertificates } from '@/lib/queue';
import { MAX_LESSONS } from '@/lib/schemas/content';
import { workspaceInScope } from '@/lib/tenancy';

// M20 (SMP-08): a learner has finished a course the first time every published step is done: a video watched to the
// workspace's share, PDF notes or a link marked done, a quiz step handed in. Set once and never cleared, so a step added
// later does not take it back. Callers check access; the worker calls these too, so nothing here reads the session.

// M21 (STO-12): where the workspace sells, whoever has just finished a course is given its certificate.
async function certify(enrolmentIds: string[]): Promise<void> {
  if (enrolmentIds.length === 0 || !(await modulesOf(await workspaceInScope())).includes('store')) return;
  await queueCertificates(enrolmentIds);
}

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
  if (set.modifiedCount !== 1) return false;
  await certify([String(enrolment._id)]);
  return true;
}

// After a step is unpublished or deleted (the `courseCompletion` job): everyone who has now done every published step
// and had not finished. One count of done steps per learner, a thousand learners at a time (M23). Answers how many
// finished.
export async function recomputeCompletion(offeringId: string, now: Date): Promise<number> {
  await db();
  const steps = await publishedSteps(offeringId);
  if (steps.length === 0) return 0;
  const lessonIds = steps.map((step) => step._id);
  let finished = 0;
  for (let after = NO_ID; ;) {
    const learning = await Enrollment.find(
      { offeringId, status: 'active', completedAt: null, _id: { $gt: after } },
      { studentId: 1 },
    )
      .sort({ _id: 1 })
      .limit(1_000)
      .lean();
    if (learning.length === 0) return finished;
    after = learning[learning.length - 1]._id;
    const done = await LessonProgress.aggregate<{ _id: Types.ObjectId }>([
      {
        $match: {
          offeringId: new Types.ObjectId(offeringId),
          studentId: { $in: learning.map((enrolment) => enrolment.studentId) },
          lessonId: { $in: lessonIds },
          completedAt: { $ne: null },
        },
      },
      { $group: { _id: '$studentId', n: { $sum: 1 } } },
      { $match: { n: steps.length } },
    ]);
    const all = new Set(done.map((row) => String(row._id)));
    const ids = learning.flatMap((enrolment) => (all.has(String(enrolment.studentId)) ? [enrolment._id] : []));
    if (ids.length === 0) continue;
    const set = await Enrollment.updateMany({ _id: { $in: ids }, completedAt: null }, { $set: { completedAt: now } });
    await certify(ids.map(String));
    finished += set.modifiedCount;
  }
}
