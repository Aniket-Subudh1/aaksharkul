import type { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { POST as beacon } from '@/app/api/beacon/route';
import { completeLesson, setLessonPublished } from '@/app/(app)/courses/[offeringId]/content/actions';
import { handInAttempts } from '@/lib/data/attempts';
import { recomputeCompletion } from '@/lib/data/completion';
import { db } from '@/lib/db';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { computeQueue } from '@/lib/queue';
import { enroll, form, makeAssessment, makeOffering, makeUser, newId, signInAs } from '../factories';

const MIN = 60_000;

beforeAll(async () => {
  await db();
});

// A running course with a teacher and a student, one module, and the steps asked for, all published.
async function world() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser({ presets: ['student'] });
  const moduleId = newId();
  const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
  await Offering.updateOne(
    { _id: offering._id },
    { $push: { modules: { _id: moduleId, title: 'Module 1', order: 0 } } },
  );
  await enroll(offering._id, student._id);
  let order = 0;
  const step = (kind: 'video' | 'document' | 'link' | 'quiz', over: Record<string, unknown> = {}) =>
    Lesson.create({
      offeringId: offering._id,
      moduleId,
      order: order++,
      kind,
      title: `${kind} ${order}`,
      published: true,
      ...(kind === 'video' && { fileKey: `k/${String(newId())}`, durationSec: 100 }),
      ...(kind === 'link' && { url: 'https://example.com/read' }),
      ...over,
    });
  return { teacher, student, offering, offeringId: String(offering._id), step };
}

const completedAt = async (offeringId: Types.ObjectId, studentId: Types.ObjectId) =>
  (await Enrollment.findOne({ offeringId, studentId }, { completedAt: 1 }).lean())?.completedAt ?? null;

const done = (lessonId: Types.ObjectId, w: Awaited<ReturnType<typeof world>>) =>
  LessonProgress.create({
    lessonId,
    offeringId: w.offering._id,
    studentId: w.student._id,
    completedAt: new Date(Date.now() - 60 * MIN),
    progressPct: 100,
  });

// M20 T7 (SMP-08).
describe('a course is complete when every published step is done', () => {
  it('by the last PDF marked done, once', async () => {
    const w = await world();
    const video = await w.step('video');
    const notes = await w.step('link');
    await done(video._id, w);
    await signInAs(w.student);
    expect(await completedAt(w.offering._id, w.student._id)).toBeNull();
    expect(await completeLesson(form({ offeringId: w.offeringId, lessonId: String(notes._id) }))).toEqual({
      ok: true,
      data: undefined,
    });
    const first = await completedAt(w.offering._id, w.student._id);
    expect(first).toBeInstanceOf(Date);
    await completeLesson(form({ offeringId: w.offeringId, lessonId: String(notes._id) }));
    expect(await completedAt(w.offering._id, w.student._id)).toEqual(first);
  });

  it('by the last video watched to the share the workspace asks', async () => {
    const w = await world();
    const notes = await w.step('link');
    const video = await w.step('video');
    await done(notes._id, w);
    await LessonProgress.create({
      lessonId: video._id,
      offeringId: w.offering._id,
      studentId: w.student._id,
      ranges: [[0, 85]],
      watchedSec: 85,
      progressPct: 85,
      lastBeaconAt: new Date(Date.now() - 2 * MIN),
    });
    await signInAs(w.student);
    const sent = await beacon(
      new Request('http://localhost:3000/api/beacon', {
        method: 'POST',
        body: JSON.stringify({ kind: 'video', lessonId: String(video._id), ranges: [[85, 100]] }),
      }),
    );
    expect(sent.status).toBe(204);
    expect(await completedAt(w.offering._id, w.student._id)).toBeInstanceOf(Date);
  });

  it('by the last quiz handed in, whatever its marks', async () => {
    const w = await world();
    const notes = await w.step('link');
    const quiz = await makeAssessment({ offeringId: w.offering._id, status: 'published', mode: 'quiz' });
    const step = await w.step('quiz', { assessmentId: quiz._id });
    await done(notes._id, w);
    const attempt = await Submission.create({
      assessmentId: quiz._id,
      offeringId: w.offering._id,
      studentId: w.student._id,
      attemptNo: 1,
      status: 'in_progress',
      startedAt: new Date(Date.now() - 10 * MIN),
      deadlineAt: new Date(Date.now() + 10 * MIN),
      paper: [],
    });
    expect(await handInAttempts([String(attempt._id)], new Date())).toBe(1);
    expect(await LessonProgress.findOne({ lessonId: step._id, studentId: w.student._id }).lean()).toMatchObject({
      completedAt: expect.any(Date),
      progressPct: 100,
    });
    expect(await completedAt(w.offering._id, w.student._id)).toBeInstanceOf(Date);
    await signInAs(w.student);
    expect(await completeLesson(form({ offeringId: w.offeringId, lessonId: String(step._id) }))).toMatchObject({
      code: 'VALIDATION',
      message: 'A quiz is done when you hand it in.',
    });
  });

  it('when the only step left is unpublished, through the job; and a step added later takes nothing back', async () => {
    const w = await world();
    const read = await w.step('link');
    const left = await w.step('link');
    await done(read._id, w);
    await signInAs(w.teacher);
    expect(
      await setLessonPublished(form({ offeringId: w.offeringId, lessonId: String(left._id), published: 'false' })),
    ).toEqual({ ok: true, data: undefined });
    expect(await computeQueue().getJob(`completion-${w.offeringId}`)).toBeTruthy();
    expect(await recomputeCompletion(w.offeringId, new Date())).toBe(1);
    const finished = await completedAt(w.offering._id, w.student._id);
    expect(finished).toBeInstanceOf(Date);
    await w.step('link');
    expect(await recomputeCompletion(w.offeringId, new Date())).toBe(0);
    expect(await completedAt(w.offering._id, w.student._id)).toEqual(finished);
  });
});
