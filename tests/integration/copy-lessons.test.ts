import type { AnyKeys, Types } from 'mongoose';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyLessons, deleteLesson, setLessonPublished } from '@/app/(app)/courses/[offeringId]/content/actions';
import { GET as download } from '@/app/api/files/[...key]/route';
import { getContent, listCopySources } from '@/lib/data/content';
import { hideLesson } from '@/lib/data/takedowns';
import { getPlayback } from '@/lib/data/video';
import { db } from '@/lib/db';
import { istDateToDate } from '@/lib/domain/time';
import { buildKey, frameKeyOf } from '@/lib/domain/uploads';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson, type LessonDoc } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, mediaQueue, queueRelease } from '@/lib/queue';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import { MAX_LESSONS } from '@/lib/schemas/content';
import { FIRST_RULES } from '@/lib/schemas/marking';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  enroll,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  markedBy,
  newId,
  RULES,
  signInAs,
  TEST_WORKSPACE_ID,
  viewerOf,
} from '../factories';

// M23 T5 (INS-02; J2, §8.3, §8.4, §10.2): a batch's lessons, copied into another batch of its course. Both hold the
// same files, so a file goes only when neither does, and opens for whoever has a part in either.

const { deleted } = vi.hoisted(() => ({ deleted: [] as string[] }));
vi.mock('@/lib/integrations/storage', () => ({
  presignDownload: async (key: string) => `https://storage.test/get/${key}`,
  deleteObjects: async (keys: string[]) => void deleted.push(...keys),
}));

const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const MODULES = KIND_MODULES.institute;
let worker: ReturnType<typeof startComputeWorker>;
let events: QueueEvents;
let teacher: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Lesson, Offering, Assessment, Enrollment, AuditLog, Membership].map((model) => model.createIndexes()),
  );
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES], kind: 'institute' } });
  worker = startComputeWorker(env().REDIS_URL);
  events = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await events.waitUntilReady();
  teacher = await makeUser({ presets: ['teacher'] });
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await Promise.all([computeQueue().close(), mailQueue().close(), mediaQueue().close()]);
});

let n = 0;
type Run = { _id: Types.ObjectId };
const id = (doc: Run) => String(doc._id);

type Part = { _id: Types.ObjectId; title: string; order: number; summary?: string };
async function batch(
  courseId: Types.ObjectId,
  title: string,
  over: { modules?: Part[]; startsOn?: Date; facultyIds?: Types.ObjectId[] } = {},
) {
  const { modules = [{ _id: newId(), title: 'Module 1', order: 0 }], ...rest } = over;
  const run = await makeOffering({
    ...{ courseId, title, facultyIds: [teacher._id], status: 'active', category: 'skill' },
    ...{ termId: null, intakeId: null, departmentId: null },
    ...rest,
  });
  await Offering.updateOne({ _id: run._id }, { $set: { modules } });
  return run;
}
// Two batches of one course, the teacher in both: Morning, with two modules, and Evening, just made.
async function world() {
  const { _id: courseId } = await makeCourse({ title: `Physics ${++n}`, code: null });
  const [second, first] = [newId(), newId()];
  const morning = await batch(courseId, 'Morning', {
    // Kept out of order, as a drag leaves them.
    modules: [
      { _id: second, title: 'Waves', order: 4, summary: 'After Motion' },
      { _id: first, title: 'Motion', order: 2 },
    ],
    startsOn: istDateToDate('2026-01-05'),
  });
  const evening = await batch(courseId, 'Evening');
  await signInAs(teacher);
  return { courseId, morning, evening, first, second };
}
type World = Awaited<ReturnType<typeof world>>;

const keyFor = (run: Run, purpose: 'lesson-video' | 'lesson-doc' | 'lesson-thumb') =>
  buildKey(
    TEST_WORKSPACE_ID,
    purpose,
    id(run),
    id(teacher),
    crypto.randomUUID(),
    { 'lesson-video': 'video/mp4', 'lesson-doc': 'application/pdf', 'lesson-thumb': 'image/jpeg' }[purpose],
  );
async function lesson(w: Pick<World, 'morning' | 'first'>, title: string, over: AnyKeys<LessonDoc> = {}) {
  return Lesson.create({
    ...{ offeringId: w.morning._id, moduleId: w.first, order: 1, title, kind: 'link', url: 'https://example.com' },
    published: true,
    ...over,
  });
}
async function video(w: World, title = 'Lecture') {
  const fileKey = keyFor(w.morning, 'lesson-video');
  return lesson(w, title, {
    ...{ kind: 'video', url: undefined, fileKey, frameKey: frameKeyOf(fileKey), fileName: 'lecture.mp4' },
    ...{ contentType: 'video/mp4', size: 5_000, durationSec: 100, thumbKey: keyFor(w.morning, 'lesson-thumb') },
    stream: { ladder: 'v1', status: 'ready', heights: [240, 360] },
    attachments: [{ key: keyFor(w.morning, 'lesson-doc'), fileName: 'Notes.pdf', size: 9 }],
  });
}
const copy = (from: Run, to: Run, over: Record<string, string> = {}) =>
  copyLessons(form({ offeringId: id(to), fromOfferingId: id(from), ...over }));
const lessonsOf = (run: Run) => Lesson.find({ offeringId: run._id }).sort({ title: 1 }).lean();
const modulesOf = async (run: Run) =>
  ((await Offering.findById(run._id, { modules: 1 }).lean())?.modules ?? []).toSorted((x, y) => x.order - y.order);
const get = async (key: string) =>
  (
    await download(new Request(`http://localhost:3000/api/files/${key}`), {
      params: Promise.resolve({ key: key.split('/') }),
    })
  ).status;

describe('copying a batch’s lessons (J2)', () => {
  it('brings modules and lessons in their order, sharing every file, as drafts', async () => {
    const w = await world();
    const lecture = await video(w);
    await lesson(w, 'Reading', { moduleId: w.second, order: 1, preview: true });
    await lesson(w, 'Not ready yet', { moduleId: w.second, order: 2, published: false });
    expect(await listCopySources(id(w.evening))).toEqual([
      { id: id(w.morning), title: 'Morning', startsOn: '2026-01-05', lessons: 3 },
    ]);
    // Evening has nothing to give.
    expect(await listCopySources(id(w.morning))).toEqual([]);

    expect(await copy(w.morning, w.evening)).toMatchObject({
      ok: true,
      data: {
        ...{ modules: 2, lessons: 3, quizzes: 0, corrected: [] },
        message: `3 lessons in 2 modules copied from ${w.morning.title}. They share the same videos and files.`,
      },
    });
    // The first part a new batch starts with gives way: nobody has put anything in it.
    const parts = await modulesOf(w.evening);
    expect(parts.map((part) => [part.title, part.summary ?? null])).toEqual([
      ['Motion', null],
      ['Waves', 'After Motion'],
    ]);
    expect(parts.map((part) => String(part._id))).not.toContain(String(w.first));
    const [made, draft, reading] = await lessonsOf(w.evening);
    const { kind, fileKey, frameKey, thumbKey, fileName, size, durationSec, stream } = lecture.toObject();
    expect(made).toMatchObject({ kind, fileKey, frameKey, thumbKey, fileName, size, durationSec, stream });
    expect(made.attachments).toMatchObject([{ key: lecture.attachments[0].key, fileName: 'Notes.pdf', size: 9 }]);
    expect(made._id).not.toEqual(lecture._id);
    expect([made, reading, draft].map((one) => [one.title, String(one.moduleId), one.order])).toEqual([
      ['Lecture', String(parts[0]._id), 1],
      ['Reading', String(parts[1]._id), 1],
      ['Not ready yet', String(parts[1]._id), 2],
    ]);
    // Nothing is public until someone says so of this batch.
    expect([made, draft, reading].map((one) => [one.published, one.preview])).toEqual(Array(3).fill([false, false]));
    // The teacher sees it at once, and Morning is as it was.
    expect((await getContent(id(w.evening))).modules.map((part) => part.lessons.length)).toEqual([1, 2]);
    expect((await lessonsOf(w.morning)).map((one) => one.published)).toEqual([true, false, true]);
    expect(await AuditLog.findOne({ action: 'content.copied', entityId: id(w.evening) }).lean()).toMatchObject({
      actorId: teacher._id,
      after: { from: id(w.morning), modules: 2, lessons: 3, quizzes: 0, published: false },
    });
  });

  it('comes after what the batch has, published when asked', async () => {
    const w = await world();
    await lesson(w, 'Reading');
    const own = await batch(w.courseId, 'Weekend', { modules: [{ _id: newId(), title: 'Module 1', order: 7 }] });
    const [part] = await modulesOf(own);
    await Lesson.create({
      ...{ offeringId: own._id, moduleId: part._id, order: 1, kind: 'link', title: 'Welcome' },
      url: 'https://example.com',
    });
    expect(await copy(w.morning, own, { publish: 'on' })).toMatchObject({ ok: true });
    expect((await modulesOf(own)).map((one) => [one.title, one.order])).toEqual([
      ['Module 1', 7],
      ['Motion', 8],
      ['Waves', 9],
    ]);
    const [reading, welcome] = await lessonsOf(own);
    expect([reading.published, reading.publishedAt]).toEqual([true, expect.any(Date)]);
    expect(welcome.published).toBe(false);
    // A named first part is somebody's, though it is empty.
    const named = await batch(w.courseId, 'Named', { modules: [{ _id: newId(), title: 'Start here', order: 0 }] });
    await copy(w.morning, named);
    expect((await modulesOf(named)).map((one) => one.title)).toEqual(['Start here', 'Motion', 'Waves']);
  });

  it('brings a quiz as a draft of its own, with its questions and settings and nothing of who took it', async () => {
    const w = await world();
    const [right, wrong, left] = [newId(), newId(), newId()];
    const prompt = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'How fast?' }] }] };
    const options = [
      { _id: right, text: 'Fast' },
      { _id: wrong, text: 'Slow' },
    ];
    const question = { type: 'mcq', prompt, maxMarks: 4, options, answer: { optionId: right }, negativeMarks: 1 };
    const student = await makeUser({ presets: ['student'] });
    const quiz = await makeAssessment({
      ...{ offeringId: w.morning._id, mode: 'quiz', title: 'Week 1', status: 'results_published', durationMin: 25 },
      ...{ attemptsAllowed: 3, shuffleItems: true, maxMarks: 4, publishedAt: new Date(), createdBy: newId() },
      items: [
        { _id: newId(), ...question },
        { _id: left, ...question },
      ],
      corrections: [{ itemId: left, kind: 'leave_out', reason: 'Two were right', by: newId(), at: new Date() }],
      extraTime: [{ userId: student._id, minutes: 10 }],
      results: { release: 'manual', showAnswers: true, setBy: newId() },
    });
    await lesson(w, 'Week 1', { kind: 'quiz', url: undefined, assessmentId: quiz._id });
    await lesson(w, 'Reading');
    expect(await copy(w.morning, w.evening, { publish: 'on' })).toMatchObject({
      ok: true,
      data: {
        ...{ lessons: 2, quizzes: 1, corrected: ['Week 1'] },
        message: expect.stringContaining('Check the answers of Week 1: they were put right after that batch took it.'),
      },
    });
    const [reading, step] = await lessonsOf(w.evening);
    // Asked to publish: the reading is, the quiz waits, as it could not be taken back.
    expect([reading.published, step.published]).toEqual([true, false]);
    expect(step.assessmentId).not.toEqual(quiz._id);
    const made = await Assessment.findById(step.assessmentId).lean();
    expect(made).toMatchObject({
      ...{ offeringId: w.evening._id, status: 'draft', mode: 'quiz', title: 'Week 1', durationMin: 25 },
      ...{ attemptsAllowed: 3, shuffleItems: true, extraTime: [], corrections: [], pack: null },
      results: { release: 'manual', showAnswers: true, setBy: teacher._id },
      createdBy: teacher._id,
      // The question left out of Morning's counts again.
      maxMarks: 8,
    });
    expect(made?.publishedAt).toBeUndefined();
    expect(made?.items.map((item) => [item.answer?.optionId, item.negativeMarks])).toEqual([
      [right, 1],
      [right, 1],
    ]);
    expect(made && made.closesAt > new Date(Date.now() + 3000 * 86_400_000)).toBe(true);
    // The copy is a quiz of its own: published, and Morning's stands as it was.
    expect(
      await setLessonPublished(form({ offeringId: id(w.evening), lessonId: id(step), published: 'true' })),
    ).toMatchObject({ ok: true });
    expect((await Assessment.findById(quiz._id).lean())?.status).toBe('results_published');
  });

  it('lets a quiz count toward its part of the marks only where the class has that part, and names it', async () => {
    const { _id: courseId } = await makeCourse({ title: `Circuits ${++n}` });
    const credits = { theory: 3, practice: 0, project: 0 };
    const made = (rules: typeof RULES | null) =>
      makeOffering({ courseId, credits, facultyIds: [teacher._id], policy: rules && markedBy(rules) });
    const [from, same, other, none] = await Promise.all([RULES, RULES, FIRST_RULES, null].map(made));
    const part = { _id: newId(), title: 'Module 1', order: 0 };
    await Offering.updateMany({ _id: { $in: [from, same, other, none].map((run) => run._id) } }, { modules: [part] });
    for (const [title, countsToward] of [
      ['Week 1', 'midTerm1'],
      ['Practice', null],
    ] as const) {
      const quiz = await makeAssessment({ offeringId: from._id, mode: 'quiz', title, countsToward });
      await Lesson.create({
        ...{ offeringId: from._id, moduleId: part._id, order: 0, kind: 'quiz', title, assessmentId: quiz._id },
      });
    }
    await signInAs(teacher);
    const toward = async (run: Run) => {
      const result = await copyLessons(form({ offeringId: id(run), fromOfferingId: id(from) }));
      const quizzes = await Assessment.find({ offeringId: run._id }).sort({ title: 1 }).lean();
      return {
        uncounted: result.ok ? result.data.uncounted : result.message,
        told: result.ok && result.data.message.includes('Choose again what Week 1 counts toward'),
        quizzes: quizzes.map((quiz) => [quiz.title, quiz.countsToward ?? null]),
      };
    };
    const lost = {
      ...{ uncounted: ['Week 1'], told: true },
      quizzes: [
        ['Practice', null],
        ['Week 1', null],
      ],
    };
    expect(await toward(same)).toEqual({
      ...{ uncounted: [], told: false },
      quizzes: [
        ['Practice', null],
        ['Week 1', 'midTerm1'],
      ],
    });
    expect(await toward(other)).toEqual(lost);
    expect(await toward(none)).toEqual(lost);
  });

  it('leaves behind a lesson the platform hid', async () => {
    const w = await world();
    const copied = await lesson(w, 'Copied from a book');
    await lesson(w, 'Reading');
    await hideLesson(id(copied), { actorId: String(newId()), reason: 'Copied' }, new Date());
    expect(await copy(w.morning, w.evening)).toMatchObject({ ok: true, data: { lessons: 1 } });
    expect((await lessonsOf(w.evening)).map((one) => one.title)).toEqual(['Reading']);
  });

  it('refuses another course, itself, an empty batch and more than a batch holds, and writes nothing', async () => {
    const w = await world();
    const refused = (message: string) => ({
      ok: false,
      code: 'VALIDATION',
      fieldErrors: { fromOfferingId: [message] },
    });
    expect(await copy(w.morning, w.evening)).toMatchObject(refused('That batch has no lessons yet.'));
    await lesson(w, 'Reading');
    const other = 'Choose another batch of this course.';
    expect(await copy(w.morning, w.morning)).toMatchObject(refused(other));
    const { _id: courseId } = await makeCourse({ title: `Chemistry ${++n}`, code: null });
    expect(await copy(w.morning, await batch(courseId, 'Morning'))).toMatchObject(refused(other));

    const [part] = await modulesOf(w.evening);
    await Lesson.insertMany(
      Array.from({ length: MAX_LESSONS }, (_, order) => ({
        ...{ offeringId: w.evening._id, moduleId: part._id, order, kind: 'link', title: `L${order}` },
        url: 'https://example.com',
      })),
    );
    expect(await copy(w.morning, w.evening)).toMatchObject(
      refused('This would make 301 lessons. A batch holds 300. Remove some first.'),
    );
    const parts = Array.from({ length: 39 }, (_, order) => ({ _id: newId(), title: `Part ${order}`, order }));
    const many = await batch(w.courseId, 'Many parts', { modules: parts });
    expect(await copy(w.morning, many)).toMatchObject(refused('This would make 41 modules. A batch holds 40.'));
    const tested = await batch(w.courseId, 'Many tests');
    const { perOffering } = ASSESSMENT_LIMITS;
    await Assessment.insertMany(
      Array.from({ length: perOffering }, () => ({
        ...{ offeringId: tested._id, mode: 'quiz', title: 'Quiz', createdBy: newId() },
        ...{ opensAt: new Date(), closesAt: new Date() },
      })),
    );
    const quiz = await makeAssessment({ offeringId: w.morning._id });
    await lesson(w, 'Week 1', { kind: 'quiz', url: undefined, assessmentId: quiz._id });
    expect(await copy(w.morning, tested)).toMatchObject(refused('This would make 201 assessments. A batch holds 200.'));

    expect((await modulesOf(many)).length).toBe(39);
    expect(await Lesson.countDocuments({ offeringId: { $in: [many._id, tested._id] } })).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'content.copied', actorId: teacher._id, entityId: id(many) })).toBe(
      0,
    );
  });

  it('is for whoever teaches or assists in the one and reads the other’s lessons', async () => {
    const w = await world();
    await lesson(w, 'Reading');
    const [assistant, onlyEvening, overseer, student] = await Promise.all([
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['student'] }),
    ]);
    await Offering.updateOne({ _id: w.evening._id }, { $set: { assistantIds: [assistant._id] } });
    await Offering.updateOne({ _id: w.evening._id }, { $addToSet: { facultyIds: onlyEvening._id } });
    await Offering.updateOne(
      { _id: w.morning._id },
      { $addToSet: { facultyIds: { $each: [assistant._id, overseer._id] } } },
    );
    await Promise.all([enroll(w.morning._id, student._id), enroll(w.evening._id, student._id)]);

    await signInAs(onlyEvening);
    expect(await listCopySources(id(w.evening))).toEqual([]);
    await expect(copy(w.morning, w.evening)).rejects.toThrow(NOT_FOUND);
    for (const person of [overseer, student]) {
      await signInAs(person);
      await expect(copy(w.morning, w.evening)).rejects.toThrow(NOT_FOUND);
      await expect(listCopySources(id(w.evening))).rejects.toThrow(NOT_FOUND);
    }
    // A student of Morning who teaches Evening reads Morning's lessons only as its student.
    await enroll(w.morning._id, onlyEvening._id);
    await signInAs(onlyEvening);
    expect(await copy(w.morning, w.evening)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await Lesson.countDocuments({ offeringId: w.evening._id })).toBe(0);

    await signInAs(assistant);
    expect((await listCopySources(id(w.evening))).map((one) => one.title)).toEqual(['Morning']);
    expect(await copy(w.morning, w.evening)).toMatchObject({ ok: true });
  });

  it('is not there without batches', async () => {
    const w = await world();
    await lesson(w, 'Reading');
    await Workspace.updateOne(
      { _id: TEST_WORKSPACE_ID },
      { $set: { modules: MODULES.filter((module) => module !== 'batches') } },
    );
    await signInAs(teacher);
    expect(await copy(w.morning, w.evening)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await expect(listCopySources(id(w.evening))).rejects.toThrow(NOT_FOUND);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES] } });
  });

  it('copies twice at once one after the other, so neither loses the other’s modules', async () => {
    const w = await world();
    await lesson(w, 'Reading');
    const done = await Promise.all([copy(w.morning, w.evening), copy(w.morning, w.evening)]);
    expect(done.map((one) => one.ok)).toEqual([true, true]);
    const parts = await modulesOf(w.evening);
    expect(parts.map((part) => [part.title, part.order])).toEqual([
      ['Motion', 1],
      ['Waves', 2],
      ['Motion', 3],
      ['Waves', 4],
    ]);
    const held = (await lessonsOf(w.evening)).map((one) => String(one.moduleId));
    expect(held.toSorted()).toEqual([parts[0], parts[2]].map((part) => String(part._id)).toSorted());
  });
});

describe('files that batches share (AC-M23-04, AC-M23-05)', () => {
  const filesOf = (one: LessonDoc) =>
    [one.fileKey, one.frameKey, one.thumbKey, one.attachments[0]?.key].flatMap((key) => (key ? [key] : []));
  // Runs what waits for these files, as the worker does ten minutes on.
  async function tenMinutesLater() {
    for (const job of await computeQueue().getDelayed()) {
      if (job.name !== 'releaseFiles') continue;
      await job.promote();
      await job.waitUntilFinished(events);
    }
  }

  it('open for a student of either batch and of neither for anyone else, and play in both', async () => {
    const w = await world();
    const lecture = await video(w);
    const [frame, thumb, note] = filesOf(lecture.toObject()).slice(1);
    await copy(w.morning, w.evening);
    const [made] = await lessonsOf(w.evening);
    const [mine, theirs, stranger] = await Promise.all([1, 2, 3].map(() => makeUser({ presets: ['student'] })));
    await enroll(w.evening._id, mine._id);
    await enroll(w.morning._id, theirs._id);
    await enroll((await batch(w.courseId, 'Third'))._id, stranger._id);

    // Evening's is a draft yet, though Morning's is published.
    await signInAs(mine);
    for (const key of [frame, thumb, note]) expect(await get(key)).toBe(404);
    expect(await getPlayback(await viewerOf(mine), id(made))).toBeNull();
    await Lesson.updateOne({ _id: made._id }, { $set: { published: true } });
    for (const key of [frame, thumb, note]) expect(await get(key)).toBe(302);
    expect(await getPlayback(await viewerOf(mine), id(made))).toMatchObject({
      fileKey: lecture.fileKey,
      as: 'learner',
    });
    // The video itself goes to nobody.
    expect(await get(lecture.fileKey ?? '')).toBe(404);
    for (const [person, status] of [
      [theirs, 302],
      [stranger, 404],
    ] as const) {
      await signInAs(person);
      for (const key of [frame, thumb, note]) expect(await get(key)).toBe(status);
    }

    // A batch that is a draft again shows its students nothing.
    await Offering.updateOne({ _id: w.evening._id }, { $set: { status: 'draft' } });
    await signInAs(mine);
    for (const key of [frame, thumb, note]) expect(await get(key)).toBe(404);
    await Offering.updateOne({ _id: w.evening._id }, { $set: { status: 'active' } });

    // Access that ended in the one batch closes its files, and not those of the other for someone in both.
    await signInAs(mine);
    const ended = { $set: { accessUntil: new Date(Date.now() - 1000) } };
    await Enrollment.updateOne({ offeringId: w.evening._id, studentId: mine._id }, ended);
    expect([await get(frame), await get(note), await get(thumb)]).toEqual([404, 404, 302]);
    await enroll(w.morning._id, mine._id);
    await signInAs(mine);
    expect([await get(frame), await get(note)]).toEqual([302, 302]);

    // A teacher of Evening alone opens what Evening holds; one of another batch does not.
    const [here, elsewhere] = await Promise.all([1, 2].map(() => makeUser({ presets: ['teacher'] })));
    await Offering.updateOne({ _id: w.evening._id }, { $addToSet: { facultyIds: here._id } });
    await batch(w.courseId, 'Fourth', { facultyIds: [elsewhere._id] });
    await signInAs(here);
    expect(await get(note)).toBe(302);
    await signInAs(elsewhere);
    expect(await get(note)).toBe(404);
  });

  it('go when neither batch holds them, and not before, whichever lets them go first', async () => {
    const w = await world();
    const lecture = await video(w);
    await Lesson.updateOne({ _id: lecture._id }, { $set: { published: false } });
    const files = filesOf(lecture.toObject());
    await copy(w.morning, w.evening);
    const [made] = await lessonsOf(w.evening);
    deleted.length = 0;
    const remove = (run: Run, one: Run) => deleteLesson(form({ offeringId: id(run), lessonId: id(one) }));

    expect(await remove(w.morning, lecture)).toMatchObject({ ok: true });
    await tenMinutesLater();
    expect(deleted).toEqual([]);
    expect(await remove(w.evening, made)).toMatchObject({ ok: true });
    // Not at once either: another copy may be reading them now.
    expect(deleted).toEqual([]);
    await tenMinutesLater();
    expect(deleted.toSorted()).toEqual(files.toSorted());
  });

  it('are kept one by one: another batch may hold only some of them', async () => {
    const w = await world();
    const lecture = await video(w);
    const [file, frame, thumb, note] = filesOf(lecture.toObject());
    await copy(w.morning, w.evening);
    const [made] = await lessonsOf(w.evening);
    // Evening has its own picture by now, and Morning's lesson is gone.
    await Lesson.updateOne({ _id: made._id }, { $unset: { thumbKey: 1 } });
    await Lesson.deleteOne({ _id: lecture._id });
    deleted.length = 0;
    await queueRelease([file, frame, thumb, note]);
    await tenMinutesLater();
    expect(deleted).toEqual([thumb]);
    // Another workspace's lesson is no reason to keep a file here.
    const other = await Workspace.create({
      ...{ name: 'Other', slug: `other-${newId()}`, kind: 'individual', status: 'active' },
      ...{ modules: ['core', 'courses'], ownerId: newId(), createdBy: newId() },
    });
    await Lesson.deleteOne({ _id: made._id });
    await withWorkspace(id(other), () => lesson(w, 'Theirs', { fileKey: file }));
    await queueRelease([file, frame]);
    await tenMinutesLater();
    expect(deleted.toSorted()).toEqual([thumb, file, frame].toSorted());
  });

  it('are looked for on an index, however many lessons a workspace has', async () => {
    const key = keyFor({ _id: newId() }, 'lesson-video');
    for (const [holds, index] of [
      [{ fileKey: { $in: [key] }, frameKey: key }, 'workspaceId_1_fileKey_1_set'],
      [{ fileKey: key }, 'workspaceId_1_fileKey_1_set'],
      [{ thumbKey: { $in: [key] } }, 'workspaceId_1_thumbKey_1_set'],
      [{ 'attachments.key': key }, 'workspaceId_1_attachments.key_1_set'],
    ] as const) {
      const [chosen] = JSON.stringify(await Lesson.find(holds).explain('queryPlanner')).split('"rejectedPlans"');
      expect(chosen).toContain(`"indexName":"${index}"`);
    }
  });
});
