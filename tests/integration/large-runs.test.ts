import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { joinCourse } from '@/app/(auth)/j/[token]/actions';
import { addStudents, changeEnrollments, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { GET as progressFile } from '@/app/api/exports/course-progress/route';
import { getCourseNumbers, listRoster } from '@/lib/data/classroom';
import { recomputeCompletion } from '@/lib/data/completion';
import { enrol, roomFor } from '@/lib/data/enrolment';
import { byHand } from '@/lib/data/hand-limit';
import { getJoinLanding } from '@/lib/data/join';
import { db } from '@/lib/db';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey } from '@/lib/schemas/modules';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import {
  enroll,
  fillRun,
  form,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';

// M23 T3 (INS-01, INS-02): the one way into a run, and a run of more students than a class is read whole.

const DAY = 86_400_000;
const today = istDateToDate(istDayKey(new Date()));
const yesterday = new Date(today.getTime() - DAY);
const INSTITUTE: ModuleKey[] = ['core', 'courses', 'assessments', 'tests', 'batches', 'store'];

let stored: ModuleKey[] = [];
let slug = '';

beforeAll(async () => {
  await db();
  await Promise.all([Membership, Enrollment, EngagementDaily].map((model) => model.createIndexes()));
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1, slug: 1 }).lean();
  stored = workspace?.modules ?? [];
  slug = workspace?.slug ?? '';
});

const modulesAre = (modules: ModuleKey[], kind: 'institute' | 'university' = 'institute') =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules, kind } });

afterEach(async () => {
  await modulesAre(stored, 'university');
});

// A batch of an institute, its teacher signed in.
async function batch(over: { startsOn?: Date; endsOn?: Date } = {}) {
  await modulesAre(INSTITUTE);
  const teacher = await makeUser({ presets: ['teacher'] });
  const token = randomBytes(18).toString('base64url');
  const run = await makeOffering({ facultyIds: [teacher._id], category: 'skill', title: 'Physics 2027', ...over });
  await Offering.updateOne({ _id: run._id }, { $set: { joinToken: token, joinOpen: true } });
  await signInAs(teacher);
  return { teacher, run, id: String(run._id), token };
}

const upload = (offeringId: string, csv: string) => {
  const fd = form({ offeringId });
  fd.set('file', new File([csv], 'people.csv', { type: 'text/csv' }));
  return fd;
};

describe('who may come into a run', () => {
  it('holds 50,000, or 1,000 with a module that reads a whole class; who has a row takes no new place', async () => {
    const { run } = await batch();
    const inside = await makeUser();
    await enroll(run._id, inside._id, 'dropped');
    await fillRun(run._id, MAX_ENROLLMENTS - 1, 'dropped');
    const now = new Date();
    expect(await roomFor(run._id, { known: [newId()], now })).toEqual({
      state: 'open',
      fresh: 1,
      left: 49_000,
      limit: 50_000,
      word: 'batch',
    });
    await modulesAre([...INSTITUTE, 'live']);
    expect(await roomFor(run._id, { known: [newId()], now })).toMatchObject({ state: 'full', left: 0, limit: 1_000 });
    expect(await roomFor(run._id, { known: [], strangers: 1, now })).toMatchObject({ state: 'full' });
    expect(await roomFor(run._id, { known: [inside._id], now })).toMatchObject({ state: 'open', fresh: 0 });
    await Enrollment.deleteOne({ offeringId: run._id, studentId: { $ne: inside._id } });
    expect(await roomFor(run._id, { known: [newId()], now })).toMatchObject({ state: 'open', left: 1 });
    // Two for one place: neither.
    expect(await roomFor(run._id, { known: [newId(), newId()], now })).toMatchObject({ state: 'full', fresh: 2 });
    expect(await roomFor(run._id, { known: [newId()], strangers: 1, now })).toMatchObject({ state: 'full', fresh: 2 });
  });

  it('takes someone new on its last day, and after it only whom its teacher adds by hand', async () => {
    const { teacher, run, id, token } = await batch({ startsOn: yesterday, endsOn: today });
    const [byLink, byFile, again] = [
      await makeUser(),
      await makeUser({ rollNo: `R${Date.now()}` }),
      await makeUser({ presets: ['student'] }),
    ];
    const dropped = await enroll(run._id, again._id, 'dropped');
    expect(await getJoinLanding(token)).toMatchObject({ state: 'open' });
    await Offering.updateOne({ _id: run._id }, { $set: { endsOn: yesterday } });

    expect(await getJoinLanding(token)).toMatchObject({ state: 'ended' });
    await signInAtAddress(byLink, slug);
    expect(await joinCourse(form({ token }))).toMatchObject({
      code: 'CLOSED',
      message: 'This batch has ended. Ask your teacher for the one running now.',
    });
    await signInAs(teacher);
    const csv = `rollno,action\n${byFile.rollNo},add\n`;
    expect(await changeEnrollments(upload(id, csv))).toMatchObject({
      code: 'CONFLICT',
      message: 'This batch has ended.',
    });
    expect(await Enrollment.countDocuments({ offeringId: run._id })).toBe(1);

    expect(await addStudents(form({ offeringId: id, people: byLink.email }))).toMatchObject({ data: { added: 1 } });
    expect(
      await setEnrollmentStatus(form({ offeringId: id, enrollmentId: String(dropped._id), status: 'active' })),
    ).toMatchObject({ ok: true });
    expect(await Enrollment.countDocuments({ offeringId: run._id, status: 'active' })).toBe(2);
    // A file may still take someone out.
    await enroll(run._id, byFile._id);
    expect(await changeEnrollments(upload(id, csv.replace('add', 'drop')))).toMatchObject({ data: { dropped: 1 } });
  });

  it('gives the last places to as many as there are, however many ask at once', async () => {
    const { run } = await batch();
    await modulesAre([...INSTITUTE, 'live']);
    await fillRun(run._id, MAX_ENROLLMENTS - 2);
    const answers = await Promise.all(
      Array.from({ length: 6 }, () =>
        mongoose.connection.transaction((session) =>
          enrol(run._id, [newId()], byHand('link'), session, { now: new Date() }),
        ),
      ),
    );
    expect(answers.map((room) => room.state).sort()).toEqual(['full', 'full', 'full', 'full', 'open', 'open']);
    expect(await Enrollment.countDocuments({ offeringId: run._id })).toBe(MAX_ENROLLMENTS);
  });
});

describe('a run of more than a thousand students', () => {
  // 1,010 students: the first dropped, the second and third finished, the last to join called Asha Kumar.
  async function large() {
    const made = await batch();
    const { run } = made;
    const people = Array.from({ length: 1_010 }, (_, i) => ({
      userId: newId(),
      name: i === 1_009 ? 'Asha Kumar' : `Student ${i}`,
      email: `s${i}.${String(run._id)}@example.test`,
    }));
    await Membership.insertMany(people.map((person) => ({ ...person, roleIds: [newId()], addedBy: newId() })));
    await Enrollment.insertMany(
      people.map(({ userId }, i) => ({
        offeringId: run._id,
        studentId: userId,
        status: i === 0 ? 'dropped' : 'active',
        completedAt: i === 1 || i === 2 ? new Date() : null,
      })),
    );
    const moduleId = newId();
    const steps = await Lesson.insertMany(
      [0, 1].map((order) => ({
        offeringId: run._id,
        moduleId,
        order,
        kind: 'link',
        title: `Step ${order}`,
        url: 'https://example.com',
        published: true,
      })),
    );
    return { ...made, people, steps };
  }

  it('is listed the latest first, a page at a time, counted and searched by the database', async () => {
    const { run, id, people, steps } = await large();
    const asha = people[1_009];
    await LessonProgress.create({
      lessonId: steps[0]._id,
      offeringId: run._id,
      studentId: asha.userId,
      completedAt: new Date(),
      progressPct: 100,
    });
    const learned = [asha, people[5]].map(({ userId }) => ({
      offeringId: run._id,
      studentId: userId,
      day: istDayKey(new Date()),
      expiresAt: new Date(Date.now() + DAY),
    }));
    await EngagementDaily.insertMany(learned);

    const first = await listRoster(id, 1);
    expect(first.total).toBe(1_010);
    expect(first.counts).toEqual({
      active: 1_009,
      finished: 2,
      dropped: 1,
      learnedThisWeek: 2,
      lowEngagement: 0,
      short: null,
    });
    expect(first.rows[0]).toMatchObject({
      name: 'Asha Kumar',
      contact: asha.email,
      status: 'active',
      progress: { done: 1, total: 2 },
      lastActiveDay: istDayKey(new Date()),
      rollNo: null,
      live: null,
      engagement: null,
    });
    const second = await listRoster(id, 2);
    expect(second.rows).toHaveLength(first.rows.length);
    expect(second.rows[0].name).toBe(`Student ${1_009 - first.rows.length}`);

    expect((await listRoster(id, 1, { status: 'dropped' })).rows.map((row) => row.name)).toEqual(['Student 0']);
    const finished = await listRoster(id, 1, { status: 'finished' });
    expect(finished.rows.map((row) => [row.name, row.status])).toEqual([
      ['Student 2', 'finished'],
      ['Student 1', 'finished'],
    ]);
    expect((await listRoster(id, 1, { status: 'active' })).total).toBe(1_009);
    expect((await listRoster(id, 1, { q: 'asha' })).rows.map((row) => row.name)).toEqual(['Asha Kumar']);
    expect((await listRoster(id, 1, { q: ` ${people[7].email.toUpperCase()} ` })).rows.map((row) => row.name)).toEqual([
      'Student 7',
    ]);
    // Whoever matches best comes first, not the last to join: over a thousand others are called Student too.
    const called = await listRoster(id, 1, { q: 'Student 777' });
    expect([called.rows[0].name, called.rows.length, called.total]).toEqual(['Student 777', first.rows.length, 1_009]);
    const next = (await listRoster(id, 2, { q: 'Student 777' })).rows.map((row) => row.name);
    expect(next).toHaveLength(first.rows.length);
    expect(next.filter((name) => called.rows.some((row) => row.name === name))).toEqual([]);
    expect((await listRoster(id, 1, { q: 'nobody' })).total).toBe(0);
    // Someone of the workspace who is not in this batch.
    const other = await makeUser({ name: 'Asha Elsewhere' });
    expect((await listRoster(id, 1, { q: 'Elsewhere' })).total).toBe(0);
    expect((await listRoster(id, 1, { q: other.email })).total).toBe(0);
    expect(await getCourseNumbers(id)).toMatchObject({ students: 1_009, learnedThisWeek: 2, finished: 2 });
  });

  it('is counted from the indexes alone, without reading a student', async () => {
    const { run, people } = await large();
    const here = { offeringId: run._id };
    await EngagementDaily.insertMany(
      people.map(({ userId }) => ({
        ...here,
        studentId: userId,
        day: istDayKey(new Date()),
        expiresAt: new Date(Date.now() + DAY),
      })),
    );
    const read = async (counting: Promise<unknown>) => JSON.stringify(await counting);
    for (const counted of [
      Enrollment.aggregate([{ $match: here }, { $count: 'n' }]),
      Enrollment.aggregate([{ $match: { ...here, status: 'active' } }, { $count: 'n' }]),
      Enrollment.aggregate([
        { $match: { ...here, status: 'active', completedAt: { $gt: new Date(0) } } },
        { $count: 'n' },
      ]),
      EngagementDaily.aggregate([
        { $match: { ...here, day: { $gte: '2026-01-01' } } },
        { $group: { _id: '$studentId' } },
        { $count: 'n' },
      ]),
    ]) {
      const plan = await read(counted.explain('executionStats'));
      expect(plan).toContain('"totalDocsExamined":0');
    }
  });

  it('is sent as a file in parts: every student once, in the order they joined, under one line of names', async () => {
    const { id, people } = await large();
    const answer = await progressFile(
      new Request(`http://localhost:3000/api/exports/course-progress?offeringId=${id}`),
    );
    const lines = (await answer.text()).split('\r\n');
    expect(lines[0]).toBe('name,email,status,joined_on,steps_done,steps_total,progress_pct,completed_on,last_active');
    expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual(people.map((person) => person.name));
    expect(await AuditLog.findOne({ action: 'enrollment.exported', entityId: id }).lean()).toMatchObject({
      after: { rows: 1_010 },
    });
  });

  it('is worked through whole when a step is taken away: whoever has done the rest has finished', async () => {
    const { run, id, people, steps } = await large();
    // Everyone but the last has done the first step; the second is then unpublished.
    await LessonProgress.insertMany(
      people.slice(0, -1).map(({ userId }) => ({
        lessonId: steps[0]._id,
        offeringId: run._id,
        studentId: userId,
        completedAt: new Date(),
        progressPct: 100,
      })),
    );
    expect(await recomputeCompletion(id, new Date())).toBe(0);
    await Lesson.updateOne({ _id: steps[1]._id }, { $set: { published: false } });
    // 1,010 less the last, the one who left, and the two who had finished already.
    expect(await recomputeCompletion(id, new Date())).toBe(1_006);
    const open = await Enrollment.find({ offeringId: run._id, completedAt: null }, { studentId: 1 }).lean();
    expect(open.map((e) => String(e.studentId)).sort()).toEqual(
      [people[0], people[1_009]].map((p) => String(p.userId)).sort(),
    );
    expect(await recomputeCompletion(id, new Date())).toBe(0);
  });
});
