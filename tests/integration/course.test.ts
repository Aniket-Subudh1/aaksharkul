import type { Types } from 'mongoose';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCourse, publishCourse, renameCourse } from '@/app/(app)/courses/actions';
import {
  getClassProgress,
  getClassroom,
  getCourseChecklist,
  getCourseSetup,
  getNextUp,
  listMyOfferings,
} from '@/lib/data/classroom';
import { getMyProgress } from '@/lib/data/content';
import { getOfferingCourse } from '@/lib/data/courses';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { Lesson } from '@/lib/models/lesson';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey } from '@/lib/schemas/modules';
import { enroll, form, makeUser, signInAs, TEST_WORKSPACE_ID } from '../factories';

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
  return { teacher, offeringId, offering };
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
      stats: { modules: 1, lessons: 0, students: 0 },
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
    const { teacher, offeringId, offering } = await newCourse();
    expect(offering).toMatchObject({
      title: 'Spoken English in 30 days',
      category: 'skill',
      status: 'draft',
      termId: null,
      batchId: null,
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
  it('asks for a published lesson, then publishes run and course once', async () => {
    const { offeringId, offering } = await newCourse();
    expect(await getCourseChecklist(offeringId)).toMatchObject({ missing: ['lesson'], canPublish: false });
    expect(await publishCourse(form({ offeringId }))).toMatchObject({
      code: 'VALIDATION',
      message: 'Publish at least one lesson first.',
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
