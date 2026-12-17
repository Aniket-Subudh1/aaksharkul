import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createQuizStep, deleteLesson, setLessonPublished } from '@/app/(app)/courses/[offeringId]/content/actions';
import { getBuilder } from '@/lib/data/assessments';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Lesson } from '@/lib/models/lesson';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { ASSESSMENT_LIMITS, MODE_DEFAULTS } from '@/lib/schemas/assessment';
import type { ModuleKey } from '@/lib/schemas/modules';
import { enroll, form, makeAssessment, makeOffering, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

const DAY = 24 * 60 * 60_000;
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

let stored: ModuleKey[] = [];

beforeAll(async () => {
  await db();
  stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
});

// A running non-credit course with its teacher signed in, a student, and a module holding one lesson.
async function world() {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser({ presets: ['student'] });
  const moduleId = newId();
  // Non-credit, as a course made from its title is: its questions need no course outcome.
  const offering = await makeOffering({
    facultyIds: [teacher._id],
    status: 'active',
    category: 'skill',
    credits: { theory: 0, practice: 0, project: 0 },
  });
  await Offering.updateOne(
    { _id: offering._id },
    { $push: { modules: { _id: moduleId, title: 'Module 1', order: 0 } } },
  );
  await enroll(offering._id, student._id);
  await Lesson.create({
    offeringId: offering._id,
    moduleId,
    order: 0,
    kind: 'link',
    title: 'Read first',
    url: 'https://example.com/read',
  });
  await signInAs(teacher);
  return { teacher, student, offering, offeringId: String(offering._id), moduleId: String(moduleId) };
}

async function step(w: Awaited<ReturnType<typeof world>>) {
  const made = await createQuizStep(form({ offeringId: w.offeringId, moduleId: w.moduleId, title: 'Week 1 check' }));
  if (!made.ok) throw new Error(made.message);
  const lesson = await Lesson.findOne({ offeringId: w.offering._id, kind: 'quiz' }).lean();
  if (!lesson?.assessmentId) throw new Error('no step');
  return { next: made.data.next, lesson, quizId: lesson.assessmentId };
}

const question = () => ({
  _id: newId(),
  type: 'true_false',
  prompt: doc('The sky is blue.'),
  maxMarks: 1,
  coIds: [],
  answer: { value: true },
});

// M20 T8 (SMP-07).
describe('a quiz step', () => {
  it('is made with its quiz in one go: open as long as the course runs, a draft at the end of its module', async () => {
    const w = await world();
    const now = Date.now();
    const { next, lesson, quizId } = await step(w);
    expect(next).toBe(`/courses/${w.offeringId}/assessments/${String(quizId)}/edit`);
    expect(lesson).toMatchObject({ title: 'Week 1 check', order: 1, published: false });
    const quiz = await Assessment.findById(quizId).lean();
    expect(quiz).toMatchObject({ mode: 'quiz', status: 'draft', title: 'Week 1 check', ...MODE_DEFAULTS.quiz });
    expect((quiz?.closesAt.getTime() ?? 0) - (quiz?.opensAt.getTime() ?? 0)).toBe(3653 * DAY);
    expect(quiz?.opensAt.getTime()).toBeGreaterThanOrEqual(now);
    expect((await getBuilder(String(quizId))).step).toBe(true);
  });

  it('needs quizzes in the workspace, and stops at a course’s assessments', async () => {
    const w = await world();
    await Workspace.updateOne(
      { _id: TEST_WORKSPACE_ID },
      { $set: { modules: stored.filter((k) => k !== 'assessments') } },
    );
    expect(
      await createQuizStep(form({ offeringId: w.offeringId, moduleId: w.moduleId, title: 'Check' })),
    ).toMatchObject({
      code: 'NOT_FOUND',
    });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await Assessment.insertMany(
      Array.from({ length: ASSESSMENT_LIMITS.perOffering }, (_, i) => ({
        offeringId: w.offering._id,
        mode: 'assignment',
        title: `Task ${i}`,
        opensAt: new Date(),
        closesAt: new Date(Date.now() + DAY),
        createdBy: w.teacher._id,
      })),
    );
    expect(
      await createQuizStep(form({ offeringId: w.offeringId, moduleId: w.moduleId, title: 'Check' })),
    ).toMatchObject({
      code: 'CONFLICT',
      message: `This course already has ${ASSESSMENT_LIMITS.perOffering} assessments.`,
    });
  });

  it('is published with its quiz, checked, without the quiz’s own notice, and never unpublished', async () => {
    const w = await world();
    const { lesson, quizId } = await step(w);
    const publish = (published: string) =>
      setLessonPublished(form({ offeringId: w.offeringId, lessonId: String(lesson._id), published }));
    expect(await publish('true')).toMatchObject({ code: 'VALIDATION', message: 'Add at least one question first.' });
    await Assessment.updateOne({ _id: quizId }, { $push: { items: question() }, $set: { maxMarks: 1 } });
    expect(await publish('true')).toEqual({ ok: true, data: undefined });
    expect((await Assessment.findById(quizId).lean())?.status).toBe('published');
    expect((await Lesson.findById(lesson._id).lean())?.published).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'assessment.published', entityId: String(quizId) })).toBe(1);
    expect(await Notification.countDocuments({ userId: w.student._id, kind: 'assessment.published' })).toBe(0);
    expect(await publish('false')).toMatchObject({ code: 'CONFLICT', message: 'A published quiz stays published.' });
  });

  it('is deleted with its quiz while the quiz is a draft', async () => {
    const w = await world();
    const { lesson, quizId } = await step(w);
    expect(await deleteLesson(form({ offeringId: w.offeringId, lessonId: String(lesson._id) }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await Lesson.exists({ _id: lesson._id })).toBeNull();
    expect(await Assessment.exists({ _id: quizId })).toBeNull();
    const published = await makeAssessment({ offeringId: w.offering._id, status: 'published' });
    const kept = await Lesson.create({
      offeringId: w.offering._id,
      moduleId: w.moduleId,
      order: 5,
      kind: 'quiz',
      title: 'Old check',
      assessmentId: published._id,
    });
    expect(await deleteLesson(form({ offeringId: w.offeringId, lessonId: String(kept._id) }))).toMatchObject({
      code: 'CONFLICT',
    });
  });
});
