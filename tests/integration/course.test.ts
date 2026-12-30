import type { Types } from 'mongoose';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCourse, publishCourse, renameCourse } from '@/app/(app)/courses/actions';
import {
  getClassProgress,
  getClassroom,
  getCourseChecklist,
  getCourseNumbers,
  getCourseSetup,
  getNextUp,
  listMyOfferings,
} from '@/lib/data/classroom';
import { getMyProgress } from '@/lib/data/content';
import { getOfferingCourse } from '@/lib/data/courses';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey, istWeekStart } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey } from '@/lib/schemas/modules';
import { enroll, form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';

let stored: ModuleKey[] = [];

beforeAll(async () => {
  await db();
  stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
});

// A workspace without the academic structure, as an Individual's or an Institute's.
const simple = () =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored.filter((k) => k !== 'structure') } });

// A teacher signed in who has just made a course from its title.
async function newCourse(title = 'Spoken English in 30 days') {
  await simple();
  const teacher = await makeUser({ presets: ['teacher'] });
  await signInAs(teacher);
  const made = await createCourse(form({ title }));
  if (!made.ok) throw new Error(made.message);
  const offeringId = made.data.next.split('/').at(-1) ?? '';
  const offering = await Offering.findById(offeringId).lean();
  if (!offering) throw new Error('no run');
  return { teacher, offeringId, offering, made: made.data };
}

const publishedLink = (offering: { _id: Types.ObjectId; modules: { _id: Types.ObjectId }[] }) =>
  Lesson.create({
    offeringId: offering._id,
    moduleId: offering.modules[0]._id,
    order: 0,
    kind: 'link',
    title: 'Welcome',
    url: 'https://example.com/welcome',
    published: true,
  });

// Everything the course's Overview reads, for a course with no term, code, batch or department.
describe('a course made from its title', () => {
  it('opens on its Overview and shows in My courses', async () => {
    const { teacher, offeringId } = await newCourse();
    expect(await getClassroom(offeringId)).toMatchObject({
      courseTitle: 'Spoken English in 30 days',
      code: '',
      section: null,
      canTeach: true,
      faculty: [{ id: String(teacher._id), name: teacher.name }],
      stats: { modules: 1, lessons: 0, quizzes: 0, students: 0, published: 0, drafts: 0 },
    });
    await Promise.all([
      getOfferingCourse(offeringId),
      getCourseSetup(offeringId).catch((error: Error) => expect(error.message).toBe(NOT_FOUND)),
      getMyProgress(offeringId),
      getNextUp(offeringId),
      getClassProgress(offeringId),
    ]);
    const mine = await listMyOfferings(1, {});
    expect(mine.rows).toMatchObject([{ id: offeringId, courseTitle: 'Spoken English in 30 days', code: '' }]);
  });
});

// M20 T5 (SMP-02).
describe('createCourse', () => {
  it('makes the course and its one run from a title, and audits it', async () => {
    const { teacher, offeringId, offering, made } = await newCourse();
    // Where files chosen with the title become its first lessons.
    expect(made).toEqual({ next: `/courses/${offeringId}`, offeringId, moduleId: String(offering.modules[0]._id) });
    expect(offering).toMatchObject({
      title: 'Spoken English in 30 days',
      category: 'skill',
      status: 'draft',
      termId: null,
      intakeId: null,
      credits: { theory: 0, practice: 0, project: 0 },
      joinOpen: true,
    });
    expect(offering.facultyIds.map(String)).toEqual([String(teacher._id)]);
    expect(offering.modules.map((m) => m.title)).toEqual(['Module 1']);
    expect(offering.joinToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await Course.findById(offering.courseId).lean()).toMatchObject({
      title: 'Spoken English in 30 days',
      code: null,
      status: 'draft',
      credits: { theory: 0, practice: 0, project: 0 },
    });
    expect(
      await AuditLog.findOne({ action: 'course.created', entityId: String(offering.courseId) }).lean(),
    ).toMatchObject({ actorId: teacher._id, after: { title: 'Spoken English in 30 days', offeringId } });
  });

  it('refuses a short title, someone who may not create courses, and a workspace whose catalogue makes them', async () => {
    await simple();
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await createCourse(form({ title: 'Hi' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { title: ['Use at least 3 characters.'] },
    });
    await signInAs(await makeUser({ presets: ['assistant'] }));
    expect(await createCourse(form({ title: 'Spoken English' }))).toMatchObject({ code: 'FORBIDDEN' });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await createCourse(form({ title: 'Spoken English' }))).toMatchObject({
      code: 'CONFLICT',
      message: 'In this workspace, courses are set up from the catalogue.',
    });
  });
});

describe('renameCourse', () => {
  it('renames the course and its run together, for its teacher only', async () => {
    const { offeringId, offering } = await newCourse();
    expect(await renameCourse(form({ offeringId, title: 'Spoken English for work' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await Offering.findById(offeringId).lean())?.title).toBe('Spoken English for work');
    expect((await Course.findById(offering.courseId).lean())?.title).toBe('Spoken English for work');
    expect(await AuditLog.exists({ action: 'course.updated', entityId: String(offering.courseId) })).toBeTruthy();
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(renameCourse(form({ offeringId, title: 'Not mine' }))).rejects.toThrow(NOT_FOUND);
  });
});

describe('getCourseChecklist and publishCourse', () => {
  it('asks for a lesson, then publishes run and course once', async () => {
    const { offeringId, offering } = await newCourse();
    expect(await getCourseChecklist(offeringId)).toMatchObject({ missing: ['lesson'], canPublish: false });
    expect(await publishCourse(form({ offeringId }))).toMatchObject({
      code: 'VALIDATION',
      message: 'Add at least one lesson first.',
    });
    await publishedLink(offering);
    expect(await getCourseChecklist(offeringId)).toMatchObject({ missing: [], canPublish: true });
    expect(await publishCourse(form({ offeringId }))).toEqual({ ok: true, data: undefined });
    expect((await Offering.findById(offeringId).lean())?.status).toBe('active');
    expect((await Course.findById(offering.courseId).lean())?.status).toBe('active');
    expect(await AuditLog.countDocuments({ action: 'course.published', offeringId })).toBe(1);
    expect(await publishCourse(form({ offeringId }))).toMatchObject({
      code: 'CONFLICT',
      message: 'This course is already published.',
    });
  });

  it('takes the draft lessons live with it, and leaves a draft quiz for its own publishing', async () => {
    const { offeringId, offering } = await newCourse();
    const step = { offeringId: offering._id, moduleId: offering.modules[0]._id, published: false };
    const quiz = await Lesson.create({ ...step, order: 0, kind: 'quiz', title: 'Quiz', assessmentId: newId() });
    // A draft quiz alone is not enough: nothing would be there to open.
    expect(await getCourseChecklist(offeringId)).toMatchObject({ missing: ['lesson'], canPublish: false });
    const link = await Lesson.create({ ...step, order: 1, kind: 'link', title: 'A', url: 'https://example.com/a' });
    expect(await getCourseChecklist(offeringId)).toMatchObject({ missing: [], canPublish: true });
    expect(await publishCourse(form({ offeringId }))).toEqual({ ok: true, data: undefined });
    expect(await Lesson.findById(link._id).lean()).toMatchObject({ published: true, publishedAt: expect.any(Date) });
    expect(await Lesson.findById(quiz._id).lean()).toMatchObject({ published: false });
    expect(await AuditLog.findOne({ action: 'course.published', offeringId }).lean()).toMatchObject({
      after: { lessons: 1 },
    });
  });

  it('is not another teacher’s to publish, and shows a learner no checklist', async () => {
    const { offeringId, offering } = await newCourse();
    await publishedLink(offering);
    expect(await publishCourse(form({ offeringId }))).toEqual({ ok: true, data: undefined });
    const student = await makeUser({ presets: ['student'] });
    await enroll(offering._id, student._id);
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(publishCourse(form({ offeringId }))).rejects.toThrow(NOT_FOUND);
    await signInAs(student);
    expect(await getCourseChecklist(offeringId)).toBeNull();
  });
});

describe('getCourseNumbers', () => {
  it('counts the students by the week they joined, who learned this week and who finished', async () => {
    const { offeringId, offering } = await newCourse();
    const people = await Promise.all(Array.from({ length: 5 }, () => makeUser({ presets: ['student'] })));
    // Days before this week's Monday: none (today), the week before, two weeks before, eleven, and over a year.
    const monday = istWeekStart(istDayKey(new Date()));
    const daysBefore = [null, 3, 10, 75, 400];
    for (const [i, person] of people.entries()) {
      const row = await enroll(offering._id, person._id, i === 4 ? 'dropped' : 'active');
      const before = daysBefore[i] ?? null;
      const createdAt = before === null ? new Date() : new Date(istDateToDate(monday).getTime() - before * 86_400_000);
      await Enrollment.collection.updateOne(
        { _id: row._id },
        { $set: { createdAt, ...(i === 3 ? { completedAt: new Date() } : {}) } },
      );
    }
    const sunday = istDayKey(new Date(istDateToDate(monday).getTime() - 86_400_000));
    // One learned on two days of this week (one, on a Monday), another only in the week before.
    const days = [...new Set([monday, istDayKey(new Date())])].map((day) => ({ day, studentId: people[0]?._id }));
    await EngagementDaily.create(
      [...days, { day: sunday, studentId: people[2]?._id }].map((row) => ({
        ...row,
        offeringId: offering._id,
        expiresAt: new Date(Date.now() + 86_400_000),
      })),
    );
    // The one of eleven weeks ago is in the oldest week shown. The dropped student is in none.
    expect(await getCourseNumbers(offeringId)).toEqual({
      students: 4,
      joinedThisWeek: 1,
      weeks: [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 4],
      learnedThisWeek: 1,
      finished: 1,
    });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    await expect(getCourseNumbers(offeringId)).rejects.toThrow(NOT_FOUND);
    await Offering.updateOne({ _id: offeringId }, { $set: { status: 'active' } });
    await signInAs(people[0] ?? (await makeUser()));
    expect(await getCourseNumbers(offeringId)).toBeNull();
  });
});
