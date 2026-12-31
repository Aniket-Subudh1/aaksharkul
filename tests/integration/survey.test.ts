import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Types } from 'mongoose';
import {
  answerSurvey,
  changeSurveyDay,
  closeSurvey,
  openSurvey,
} from '@/app/(app)/courses/[offeringId]/outcomes/actions';
import { recomputeAttainment } from '@/lib/data/attainment';
import { getOfferingAttainment, getProgramAttainment } from '@/lib/data/attainment-views';
import { getClassSurvey, getMySurvey } from '@/lib/data/surveys';
import { db } from '@/lib/db';
import { endOfDay } from '@/lib/domain/membership';
import { istDayKey } from '@/lib/domain/time';
import { Attainment } from '@/lib/models/attainment';
import { AuditLog } from '@/lib/models/audit-log';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Notification } from '@/lib/models/notification';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { workspaceInScope } from '@/lib/tenancy';
import { enroll, form, makeCourse, makeOffering, makeProgram, makeUser, newId, outcome, signInAs } from '../factories';

// M24 (UNI-04): the survey at the end of a course, and what it adds to the attainment.
const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const DAY_MS = 86_400_000;
const inDays = (n: number) => istDayKey(new Date(Date.now() + n * DAY_MS));

beforeAll(async () => {
  await db();
  await Promise.all(
    [Attainment, AuditLog, Enrollment, Notification, Survey, SurveyResponse].map((model) => model.createIndexes()),
  );
});
afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

// A class of `size` students whose course has three outcomes, linked to three of its programme's.
async function world(size = 5) {
  const cos = [newId(), newId(), newId()];
  const [a, b, c] = cos;
  const link = (coId: Types.ObjectId, code: string, level: 1 | 2 | 3) => ({ coId, outcome: code, level });
  const [course, program, teacher, assistant] = await Promise.all([
    makeCourse({
      credits: { theory: 3, practice: 0, project: 0 },
      title: 'Data Structures',
      cos: cos.map((_id, i) => ({ _id, code: `CO${i + 1}`, statement: `Do thing ${i + 1}.` })),
      coMap: [link(a, 'PO1', 3), link(b, 'PO1', 2), link(c, 'PO1', 2), link(c, 'PO3', 2), link(b, 'PO3', 1)],
    }),
    makeProgram({ outcomes: [outcome('PO1', 'Knowledge'), outcome('PO2', 'Analysis'), outcome('PO3', 'Design')] }),
    makeUser({ presets: ['teacher'] }),
    makeUser({ presets: ['assistant'] }),
  ]);
  const offering = await makeOffering({
    courseId: course._id,
    programId: program._id,
    facultyIds: [teacher._id],
    assistantIds: [assistant._id],
  });
  const students = await Promise.all(Array.from({ length: size }, () => makeUser()));
  await Promise.all(students.map((student) => enroll(offering._id, student._id)));
  return { offering, id: String(offering._id), course, program, teacher, assistant, students, cos };
}
type World = Awaited<ReturnType<typeof world>>;
type Someone = World['teacher'];

const open = (w: World, closesOn = inDays(14)) => openSurvey(form({ offeringId: w.id, closesOn }));
const answer = async (w: World, student: Someone, ratings: readonly (number | string)[]) => {
  await signInAs(student);
  const boxes = Object.fromEntries(ratings.map((rating, i) => [`rating_${String(w.cos[i])}`, String(rating)]));
  return answerSurvey(form({ offeringId: w.id, ...boxes }));
};
// CO1 3, 2, 2, 3, 1; CO2 2, 2, 1, 1, 0; CO3 3, 3, 2, 2, 3 (A1).
const SAID = [
  [3, 2, 3],
  [2, 2, 3],
  [2, 1, 2],
  [3, 1, 2],
  [1, 0, 3],
];
const log = (w: World) =>
  AuditLog.find({ entityId: w.offering._id, action: /^survey\./ })
    .sort({ _id: 1 })
    .lean();

describe('opening a survey', () => {
  it('asks each student of the class once about the outcomes as they are, until the end of the day', async () => {
    const w = await world(2);
    await signInAs(w.teacher);
    expect(await getClassSurvey(w.id)).toEqual({ canRun: true, draft: false, survey: null });
    expect(await open(w)).toMatchObject({ ok: true });
    const closesAt = endOfDay(inDays(14));
    expect(await getClassSurvey(w.id)).toEqual({
      canRun: true,
      draft: false,
      survey: { open: true, closesAt, answered: 0, students: 2 },
    });
    expect(await open(w)).toMatchObject({ ok: false, code: 'CONFLICT', message: 'The survey was already opened.' });
    expect(await log(w)).toMatchObject([{ action: 'survey.opened', actorId: w.teacher._id, after: { closesAt } }]);
    const told = await Notification.find({ kind: 'survey.opened', href: `/courses/${w.id}` }).lean();
    expect(told.map((one) => String(one.userId)).sort()).toEqual(w.students.map((one) => String(one._id)).sort());
    expect(told[0].title).toBe('Rate how well Data Structures met its outcomes');
    // What was asked stays, whatever the course says later.
    await Course.updateOne({ _id: w.course._id }, { $set: { 'cos.0.statement': 'Do something else.' } });
    await signInAs(w.students[0]);
    expect((await getMySurvey(w.id))?.cos).toEqual(
      w.cos.map((coId, i) => ({ id: String(coId), code: `CO${i + 1}`, statement: `Do thing ${i + 1}.` })),
    );
    const job = await computeQueue().getJob(`att-${w.id}-survey-${closesAt.getTime()}`);
    expect(job?.data).toMatchObject({ offeringId: w.id });
    expect((job?.timestamp ?? 0) + (job?.delay ?? 0)).toBeGreaterThan(closesAt.getTime());
  });

  it('is for whoever teaches or runs the class, with a day ahead and something to ask about', async () => {
    const w = await world(1);
    for (const someone of [w.assistant, w.students[0], await makeUser({ presets: ['teacher'] })]) {
      await signInAs(someone);
      await expect(open(w)).rejects.toThrow(NOT_FOUND);
    }
    await signInAs(w.teacher);
    for (const day of [inDays(0), inDays(61)]) {
      expect(await open(w, day)).toMatchObject({
        code: 'VALIDATION',
        fieldErrors: { closesOn: ['Choose a day 1 to 60 days ahead.'] },
      });
    }
    const bare = await makeCourse({ cos: [] });
    const [draft, skill, none] = await Promise.all([
      makeOffering({ courseId: w.course._id, facultyIds: [w.teacher._id], status: 'draft' }),
      makeOffering({ courseId: w.course._id, facultyIds: [w.teacher._id], category: 'skill' }),
      makeOffering({ courseId: bare._id, facultyIds: [w.teacher._id] }),
    ]);
    const says = async (offering: { _id: Types.ObjectId }) =>
      openSurvey(form({ offeringId: String(offering._id), closesOn: inDays(3) }));
    expect(await getClassSurvey(String(draft._id))).toEqual({ canRun: true, draft: true, survey: null });
    expect(await says(draft)).toMatchObject({ code: 'CONFLICT', message: 'Open the class to its students first.' });
    expect(await says(skill)).toMatchObject({ code: 'CONFLICT', message: 'Only credit courses have attainment.' });
    expect(await says(none)).toMatchObject({ code: 'CONFLICT', message: 'This class has no course outcomes yet.' });
    expect(await Survey.countDocuments({ offeringId: { $in: [w.id, draft._id, skill._id, none._id] } })).toBe(0);
    await signInAs(w.assistant);
    expect(await getClassSurvey(w.id)).toEqual({ canRun: false, draft: false, survey: null });
  });

  it('is not there with the module off', async () => {
    const w = await world(1);
    await signInAs(w.teacher);
    await open(w);
    const workspaceId = await workspaceInScope();
    await Workspace.updateOne({ _id: workspaceId }, { $pull: { modules: 'outcomes' } });
    try {
      expect(await open(w)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      await expect(getClassSurvey(w.id)).rejects.toThrow(NOT_FOUND);
      expect(await answer(w, w.students[0], [1, 1, 1])).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      expect(await getMySurvey(w.id)).toBeNull();
    } finally {
      await Workspace.updateOne({ _id: workspaceId }, { $addToSet: { modules: 'outcomes' } });
    }
  });
});

describe('answering', () => {
  it('takes one answer for each outcome, once, from a student of the class while it is open', async () => {
    const w = await world(2);
    const [first, second] = w.students;
    await signInAs(first);
    await expect(answer(w, first, [1, 1, 1])).rejects.toThrow(NOT_FOUND);
    await signInAs(w.teacher);
    await open(w);
    expect(await answer(w, first, [3, '', 4])).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: {
        [`rating_${String(w.cos[1])}`]: ['Choose one.'],
        [`rating_${String(w.cos[2])}`]: ['Choose one.'],
      },
    });
    expect(await getMySurvey(w.id)).toMatchObject({ answeredAt: null });
    expect(await answer(w, first, [3, 0, 2])).toMatchObject({ ok: true });
    expect((await getMySurvey(w.id))?.answeredAt).toBeInstanceOf(Date);
    expect(await answer(w, first, [0, 0, 0])).toMatchObject({
      code: 'CONFLICT',
      message: 'You have already answered.',
    });
    const kept = await SurveyResponse.find({ offeringId: w.id }).lean();
    expect(kept).toHaveLength(1);
    expect(kept[0].ratings.map((one) => one.rating)).toEqual([3, 0, 2]);

    // Not for whoever teaches it, nor for a student of another class.
    for (const someone of [w.teacher, await makeUser()]) {
      await expect(answer(w, someone, [1, 1, 1])).rejects.toThrow(NOT_FOUND);
    }
    await signInAs(w.teacher);
    expect(await getMySurvey(w.id)).toBeNull();
    expect(await getClassSurvey(w.id)).toMatchObject({ survey: { answered: 1, students: 2 } });
    // Nor is it anywhere for them to read.
    expect(await log(w)).toHaveLength(1);
    await signInAs(first);
    expect(await getClassSurvey(w.id)).toBeNull();

    await Survey.updateOne({ offeringId: w.id }, { $set: { closesAt: endOfDay(inDays(-1)) } });
    expect(await answer(w, second, [1, 1, 1])).toMatchObject({
      code: 'CLOSED',
      message: expect.stringMatching(/^This survey closed on \d{1,2} \w+ \d{4}\.$/),
    });
    expect(await getMySurvey(w.id)).toBeNull();
  });
});

describe('closing', () => {
  it('is by its day or by whoever teaches, and nobody is asked again', async () => {
    const w = await world(1);
    await signInAs(w.teacher);
    await open(w);
    const later = endOfDay(inDays(20));
    expect(await changeSurveyDay(form({ offeringId: w.id, closesOn: inDays(20) }))).toMatchObject({ ok: true });
    expect(await getClassSurvey(w.id)).toMatchObject({ survey: { open: true, closesAt: later } });
    expect(await computeQueue().getJob(`att-${w.id}-survey-${later.getTime()}`)).toBeDefined();

    expect(await closeSurvey(form({ offeringId: w.id }))).toEqual({
      ok: true,
      data: { message: 'The survey is closed.' },
    });
    expect(await getClassSurvey(w.id)).toMatchObject({ survey: { open: false } });
    expect(await computeQueue().getJob(`att-${w.id}`)).toBeDefined();
    const over = { ok: false, code: 'CONFLICT', message: 'This survey is closed. Reload the page.' };
    expect(await closeSurvey(form({ offeringId: w.id }))).toMatchObject(over);
    expect(await changeSurveyDay(form({ offeringId: w.id, closesOn: inDays(5) }))).toMatchObject(over);
    expect(await open(w)).toMatchObject({ code: 'CONFLICT' });
    expect((await log(w)).map((one) => one.action)).toEqual(['survey.opened', 'survey.day_changed', 'survey.closed']);
    expect((await Survey.findOne({ offeringId: w.id }).lean())?.closedBy).toEqual(w.teacher._id);
  });
});

describe('what a survey adds to the attainment', () => {
  const said = async (w: World) => {
    await recomputeAttainment(w.id, new Date());
    await signInAs(w.teacher);
    return (await getOfferingAttainment(w.id))?.record;
  };

  it('is nothing while it is open; then the means, by the weights of the map (A1, A2)', async () => {
    const w = await world();
    await signInAs(w.teacher);
    await open(w);
    for (const [i, student] of w.students.entries()) await answer(w, student, SAID[i]);
    const during = await said(w);
    expect(during?.survey).toBeNull();
    expect(during?.cos.map((co) => co.indirect)).toEqual([null, null, null]);
    expect(during?.warnings.join()).not.toContain('survey');

    expect(await closeSurvey(form({ offeringId: w.id }))).toMatchObject({
      data: { message: 'The survey is closed. What the class said shows here within a minute.' },
    });
    // One leaves the class after answering: what the others said cannot be told from the difference.
    await Enrollment.updateOne({ offeringId: w.id, studentId: w.students[4]._id }, { $set: { status: 'dropped' } });
    const after = await said(w);
    expect(after?.survey).toMatchObject({ responses: 5, enrolled: 4 });
    expect(after?.cos.map((co) => co.indirect)).toEqual([2.2, 1.2, 2.6]);
    // PO1 (2.2 × 3 + 1.2 × 2 + 2.6 × 2) ÷ 7; PO3 (1.2 × 1 + 2.6 × 2) ÷ 3.
    expect(after?.outcomes.map(({ code, indirect }) => [code, indirect])).toEqual([
      ['PO1', 2.03],
      ['PO3', 2.13],
    ]);
    await signInAs(await makeUser({ presets: ['admin'] }));
    const report = await getProgramAttainment({
      programId: String(w.program._id),
      intakeId: String(w.offering.intakeId),
    });
    expect(report.outcomes.map(({ code, indirect }) => [code, indirect])).toEqual([
      ['PO1', 2.03],
      ['PO2', null],
      ['PO3', 2.13],
    ]);
  });

  it('is nothing from fewer than five answers, and says so', async () => {
    const w = await world();
    await signInAs(w.teacher);
    await open(w);
    for (const i of [0, 1, 2, 3]) await answer(w, w.students[i], SAID[i]);
    await signInAs(w.teacher);
    await closeSurvey(form({ offeringId: w.id }));
    const record = await said(w);
    expect(record?.survey).toMatchObject({ responses: 4, enrolled: 5 });
    expect(record?.cos.map((co) => co.indirect)).toEqual([null, null, null]);
    expect(record?.warnings).toContainEqual(expect.stringMatching(/^The survey has 4 answers\. It counts from 5/));
    // What is kept says no more than that.
    expect(JSON.stringify(await Attainment.findOne({ offeringId: w.id }).lean())).not.toContain('rating');
  });
});
