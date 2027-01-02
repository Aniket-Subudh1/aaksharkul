'use server';

import { cacheTags } from '@/lib/cache-tags';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { action, refreshPage } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import {
  accessEnded,
  instructs,
  offeringAccess,
  offeringFacts,
  requireBuilder,
  requireInstructor,
} from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { publishAssessmentRecord } from '@/lib/data/assessments';
import { settleCompletion } from '@/lib/data/completion';
import { addEngagement } from '@/lib/data/engagement';
import { notify } from '@/lib/data/notify';
import { recountMarks } from '@/lib/data/questions';
import { getSettings } from '@/lib/data/settings';
import { dropVideo } from '@/lib/data/uploads';
import { db, isDuplicateKey } from '@/lib/db';
import { stepWindow } from '@/lib/domain/attempts';
import { markingOf, testParts } from '@/lib/domain/marking';
import { isPermutation } from '@/lib/domain/order';
import { assessmentPath } from '@/lib/domain/test-links';
import { parseKey, sanitizeFileName } from '@/lib/domain/uploads';
import { ladderNow } from '@/lib/domain/video';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { Assessment } from '@/lib/models/assessment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LessonQuestion } from '@/lib/models/lesson-question';
import { Offering } from '@/lib/models/offering';
import { Upload } from '@/lib/models/upload';
import { queueCourseCompletion, queuePackage, queuePackageCleanup, queueRelease } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import {
  AnswerQuestion,
  AskQuestion,
  QUESTION_LIMITS,
  QuestionRef,
  AddLessonNotes,
  CopyLessons,
  CreateLesson,
  LessonNoteRef,
  LessonRef,
  MAX_NOTES,
  ModuleRef,
  MoveLessonToModule,
  ReorderLessons,
  ReorderModules,
  ReplaceLessonFile,
  SaveModule,
  SetLessonPublished,
  SetLessonThumb,
  SetModulePublished,
  UpdateLesson,
  MAX_LESSONS,
  CreateQuizStep,
} from '@/lib/schemas/content';
import { ASSESSMENT_LIMITS, MODE_DEFAULTS } from '@/lib/schemas/assessment';
import { UploadRef, type UploadedFile } from '@/lib/schemas/uploads';

const MAX_MODULES = 40;

async function requireCourseModule(offeringId: string, moduleId: string) {
  if (!(await Offering.exists({ _id: offeringId, 'modules._id': moduleId }))) {
    throw new AppError('VALIDATION', 'That module no longer exists. Reload the page and pick another.', {
      moduleId: ['Pick a module.'],
    });
  }
}

async function nextLessonOrder(offeringId: string, moduleId: string) {
  const last = await Lesson.findOne({ offeringId, moduleId }, { order: 1 }).sort({ order: -1 }).lean();
  return (last?.order ?? 0) + 1;
}

const FIELD = { 'lesson-doc': 'document[]', 'lesson-thumb': 'thumb[]' } as const;

// A key is accepted only under <purpose>/<this offering>/<this viewer>/.
function ownUpload(
  file: UploadedFile,
  purpose: keyof typeof FIELD,
  offeringId: string,
  viewerId: string,
  field: string = FIELD[purpose],
) {
  const owner = parseKey(file.key);
  if (!owner || owner.purpose !== purpose || owner.contextId !== offeringId || owner.userId !== viewerId) {
    throw new AppError('VALIDATION', 'Upload the file again.', { [field]: ['Upload the file again.'] });
  }
  return {
    fileKey: file.key,
    fileName: sanitizeFileName(file.fileName),
    contentType: file.contentType,
    size: file.size,
  };
}

const notesOf = (files: UploadedFile[], offeringId: string, viewerId: string) =>
  files.map((file) => {
    const note = ownUpload(file, 'lesson-doc', offeringId, viewerId, 'notes[]');
    return { key: note.fileKey, fileName: note.fileName, size: note.size };
  });

// M22b (VID-12): a lesson takes a video only by the record of its upload, which says that the store has all of it. In the
// transaction that writes the lesson, so that the file cannot be cleared away in between.
async function takeVideo(file: UploadedFile, offeringId: string, viewerId: string, session: ClientSession) {
  const taken = await Upload.findOneAndUpdate(
    { key: file.key, offeringId, userId: viewerId, wholeAt: { $ne: null } },
    { $set: { takenAt: new Date() } },
    { session, projection: { contentType: 1, size: 1 } },
  ).lean();
  if (!taken) throw new AppError('VALIDATION', 'Upload the file again.', { 'video[]': ['Upload the file again.'] });
  const { contentType, size } = taken;
  return { fileKey: file.key, fileName: sanitizeFileName(file.fileName), contentType, size };
}

// M22 (VID-01): a new video waits for its package, made by what the workspace asks for now.
async function newStream() {
  return { ladder: ladderNow((await getSettings('video')).hd), status: 'pending' as const, heights: [] };
}

async function teachLesson(viewer: Viewer, offeringId: string, lessonId: string) {
  await requireBuilder(viewer, offeringId);
  await db();
  const lesson = await Lesson.findOne({ _id: lessonId, offeringId }).lean();
  if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
  return lesson;
}

export const saveModule = action(
  { input: SaveModule, can: 'member', module: 'courses' },
  async ({ offeringId, moduleId, title, summary }, viewer) => {
    await requireBuilder(viewer, offeringId);
    await db();
    if (moduleId) {
      const renamed = await Offering.updateOne(
        { _id: offeringId, 'modules._id': moduleId },
        summary
          ? { $set: { 'modules.$.title': title, 'modules.$.summary': summary } }
          : { $set: { 'modules.$.title': title }, $unset: { 'modules.$.summary': 1 } },
      );
      if (renamed.matchedCount === 0) throw new AppError('NOT_FOUND', 'Module not found.');
    } else {
      const offering = await Offering.findById(offeringId, { 'modules.order': 1 }).lean();
      const order = Math.max(0, ...(offering?.modules.map((m) => m.order) ?? [])) + 1;
      // The size guard sits in the filter, so two parallel adds cannot pass 40 modules.
      const added = await Offering.updateOne(
        { _id: offeringId, [`modules.${MAX_MODULES - 1}`]: { $exists: false } },
        { $push: { modules: { title, order, ...(summary ? { summary } : {}) } } },
      );
      if (added.matchedCount === 0) throw new AppError('VALIDATION', `A course has at most ${MAX_MODULES} modules.`);
    }
    updateTag(cacheTags.content(offeringId));
    refresh();
  },
);

// Only an empty module goes; its lessons are moved or deleted first, each by its own rule.
export const deleteModule = action(
  { input: ModuleRef, can: 'member', module: 'courses' },
  async ({ offeringId, moduleId }, viewer) => {
    await requireBuilder(viewer, offeringId);
    await db();
    const lessons = await Lesson.countDocuments({ offeringId, moduleId });
    if (lessons > 0) {
      throw new AppError(
        'CONFLICT',
        `Move or delete its ${lessons === 1 ? 'lesson' : `${lessons} lessons`} first, then delete the module.`,
      );
    }
    const removed = await Offering.updateOne({ _id: offeringId }, { $pull: { modules: { _id: moduleId } } });
    if (removed.modifiedCount === 0) throw new AppError('NOT_FOUND', 'Module not found.');
    updateTag(cacheTags.content(offeringId));
    refresh();
  },
);

export const reorderModules = action(
  { input: ReorderModules, can: 'member', module: 'courses' },
  async (input, viewer) => {
    await requireBuilder(viewer, input.offeringId);
    await db();
    const offering = await Offering.findById(input.offeringId, { 'modules._id': 1 }).lean();
    const ids = input['ids[]'];
    if (
      !offering ||
      !isPermutation(
        offering.modules.map((m) => String(m._id)),
        ids,
      )
    ) {
      throw new AppError('CONFLICT', 'The modules changed meanwhile. Reload the page and try again.');
    }
    await Offering.bulkWrite(
      ids.map((id, i) => ({
        updateOne: {
          filter: { _id: input.offeringId, 'modules._id': id },
          update: { $set: { 'modules.$.order': i + 1 } },
        },
      })),
    );
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const reorderLessons = action(
  { input: ReorderLessons, can: 'member', module: 'courses' },
  async (input, viewer) => {
    await requireBuilder(viewer, input.offeringId);
    await db();
    const lessons = await Lesson.find({ offeringId: input.offeringId, moduleId: input.moduleId }, { _id: 1 }).lean();
    const ids = input['ids[]'];
    if (
      !isPermutation(
        lessons.map((l) => String(l._id)),
        ids,
      )
    ) {
      throw new AppError('CONFLICT', 'The lessons changed meanwhile. Reload the page and try again.');
    }
    await Lesson.bulkWrite(
      ids.map((id, i) => ({ updateOne: { filter: { _id: id }, update: { $set: { order: i + 1 } } } })),
    );
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const moveLessonToModule = action(
  { input: MoveLessonToModule, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    await requireCourseModule(input.offeringId, input.moduleId);
    if (lesson.moduleId.equals(input.moduleId)) return;
    await Lesson.updateOne(
      { _id: input.lessonId },
      { $set: { moduleId: input.moduleId, order: await nextLessonOrder(input.offeringId, input.moduleId) } },
    );
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

// Publish all or unpublish all of a module's lessons at once (students are not notified, as for one lesson).
export const setModulePublished = action(
  { input: SetModulePublished, can: 'member', module: 'courses' },
  async ({ offeringId, moduleId, published }, viewer) => {
    await requireBuilder(viewer, offeringId);
    await db();
    await requireCourseModule(offeringId, moduleId);
    // A quiz step is published on its own, as its questions are checked then, and once published it stays.
    const changed = await Lesson.updateMany(
      { offeringId, moduleId, published: !published, kind: { $ne: 'quiz' } },
      published ? { $set: { published: true, publishedAt: new Date() } } : { $set: { published: false } },
    );
    // M20 (SMP-08): a step taken away may have been the last one somebody had left.
    if (!published && changed.modifiedCount > 0) await queueCourseCompletion(offeringId);
    updateTag(cacheTags.content(offeringId));
    refresh();
  },
);

// M20 (SMP-07): a quiz between lessons, made in one step: the quiz, open as long as the course runs, and its step, a
// draft at the end of its module. The quiz's builder opens next.
export const createQuizStep = action(
  { input: CreateQuizStep, can: 'member', module: ['courses', 'assessments'] },
  async ({ offeringId, moduleId, title }, viewer) => {
    await requireInstructor(viewer, offeringId);
    await db();
    await requireCourseModule(offeringId, moduleId);
    const [assessments, lessons] = await Promise.all([
      Assessment.countDocuments({ offeringId }),
      Lesson.countDocuments({ offeringId }),
    ]);
    if (assessments >= ASSESSMENT_LIMITS.perOffering) {
      throw new AppError('CONFLICT', `This course already has ${ASSESSMENT_LIMITS.perOffering} assessments.`);
    }
    if (lessons >= MAX_LESSONS) throw new AppError('CONFLICT', `A course holds at most ${MAX_LESSONS} lessons.`);
    const assessmentId = new Types.ObjectId();
    const order = await nextLessonOrder(offeringId, moduleId);
    await mongoose.connection.transaction(async (session) => {
      await Assessment.create(
        [
          {
            _id: assessmentId,
            offeringId,
            mode: 'quiz',
            title,
            ...stepWindow(new Date()),
            ...MODE_DEFAULTS.quiz,
            createdBy: viewer.id,
          },
        ],
        { session },
      );
      await Lesson.create([{ offeringId, moduleId, order, kind: 'quiz', title, assessmentId, published: false }], {
        session,
      });
    });
    updateTag(cacheTags.content(offeringId));
    return { next: `${assessmentPath(offeringId, String(assessmentId))}/edit` };
  },
);

// What a copied lesson takes with it. A free preview is chosen again for the batch that is sold.
const COPIED_LESSON = {
  _id: 0,
  moduleId: 1,
  order: 1,
  kind: 1,
  title: 1,
  description: 1,
  fileKey: 1,
  fileName: 1,
  contentType: 1,
  size: 1,
  durationSec: 1,
  stream: 1,
  url: 1,
  frameKey: 1,
  thumbKey: 1,
  attachments: 1,
  assessmentId: 1,
} as const;

// A quiz's questions and settings; nothing of who took it.
const COPIED_QUIZ = {
  mode: 1,
  countsToward: 1,
  title: 1,
  instructions: 1,
  items: 1,
  sections: 1,
  maxMarks: 1,
  durationMin: 1,
  attemptsAllowed: 1,
  attemptPolicy: 1,
  shuffleItems: 1,
  shuffleOptions: 1,
  lateAnswers: 1,
  proctoring: 1,
  results: 1,
  corrections: 1,
} as const;

// A new batch's own first part, which nobody has touched (`newRun`).
const untouched = (part: { title: string; summary?: string | null }) => part.title === 'Module 1' && !part.summary;

// M23 (INS-02, J2): the modules, lessons and quizzes of another batch of the course, after what this one has. The files
// are shared, not copied: one goes only once no lesson holds it (`queueRelease`). A quiz comes as a draft of its own,
// whatever is asked for the lessons, as it cannot be taken back once published. A lesson the platform hid stays behind.
// `lessons` counts the quizzes too; `corrected` names those whose marking was put right after they were taken (M20b),
// which the copy does not have: its questions are as they were first written. `uncounted` names those that counted toward
// a part of the marks there which this class's marking rules do not have.
export const copyLessons = action(
  { input: CopyLessons, can: 'member', module: ['courses', 'batches'] },
  async ({ offeringId, fromOfferingId, publish }, viewer) => {
    await requireInstructor(viewer, offeringId);
    const refuse = (message: string) => new AppError('VALIDATION', message, { fromOfferingId: [message] });
    const another = 'Choose another batch of this course.';
    if (offeringId === fromOfferingId || (await offeringAccess(viewer, fromOfferingId)) === 'learn')
      throw refuse(another);
    const now = new Date();
    const { from, ...copied } = await mongoose.connection.transaction(async (session) => {
      const target = await Offering.findById(offeringId, { courseId: 1, modules: 1, credits: 1, policy: 1 })
        .session(session)
        .lean();
      const source = await Offering.findById(fromOfferingId, { courseId: 1, modules: 1, title: 1 })
        .session(session)
        .lean();
      if (!target || !source?.courseId.equals(target.courseId)) throw refuse(another);
      const lessons = await Lesson.find({ offeringId: fromOfferingId, hiddenByPlatform: null }, COPIED_LESSON)
        .sort({ moduleId: 1, order: 1 })
        .limit(MAX_LESSONS)
        .session(session)
        .lean();
      if (lessons.length === 0) throw refuse('That batch has no lessons yet.');
      const quizIds = lessons.flatMap((lesson) => lesson.assessmentId ?? []);
      const held = await Lesson.countDocuments({ offeringId }).session(session);
      const tests = await Assessment.countDocuments({ offeringId }).session(session);
      const own = held === 0 && target.modules.length === 1 && target.modules.every(untouched) ? [] : target.modules;
      for (const [sum, most, what, more] of [
        [held + lessons.length, MAX_LESSONS, 'lessons', ' Remove some first.'],
        [own.length + source.modules.length, MAX_MODULES, 'modules', ''],
        [tests + quizIds.length, ASSESSMENT_LIMITS.perOffering, 'assessments', ''],
      ] as const) {
        if (sum > most) throw refuse(`This would make ${sum} ${what}. A batch holds ${most}.${more}`);
      }

      const last = Math.max(0, ...own.map((part) => part.order));
      const parts = source.modules
        .toSorted((x, y) => x.order - y.order)
        .map(({ _id, title, summary }, i) => ({
          from: String(_id),
          part: { _id: new Types.ObjectId(), title, order: last + 1 + i, ...(summary && { summary }) },
        }));
      const partOf = new Map(parts.map(({ from, part }) => [from, part._id]));
      await Offering.updateOne(
        { _id: offeringId },
        { $set: { modules: [...own, ...parts.map(({ part }) => part)] } },
        { session },
      );

      const quizOf = new Map<string, Types.ObjectId>();
      const corrected: string[] = [];
      const uncounted: string[] = [];
      const counted = new Set(testParts(markingOf(target), target.credits).map((part) => part.key));
      const quizzes = Assessment.find({ _id: { $in: quizIds } }, COPIED_QUIZ)
        .session(session)
        .lean()
        .cursor();
      for await (const { _id, corrections, results, countsToward, ...quiz } of quizzes) {
        const copy = new Types.ObjectId();
        const toward = counted.has(countsToward ?? '') ? countsToward : null;
        if (countsToward && !toward) uncounted.push(quiz.title);
        const made = {
          ...quiz,
          _id: copy,
          offeringId,
          countsToward: toward,
          ...stepWindow(now),
          createdBy: viewer.id,
        };
        await Assessment.create([{ ...made, results: { ...results, setBy: viewer.id } }], { session });
        quizOf.set(String(_id), copy);
        if (corrections?.length) {
          // A question left out counts again.
          await recountMarks(String(copy), session);
          corrected.push(quiz.title);
        }
      }

      const steps = lessons.flatMap(({ moduleId, assessmentId, ...lesson }) => {
        const part = partOf.get(String(moduleId));
        const quiz = quizOf.get(String(assessmentId)) ?? null;
        if (!part || (lesson.kind === 'quiz' && !quiz)) return [];
        const published = publish && lesson.kind !== 'quiz';
        const step = { ...lesson, offeringId, moduleId: part, assessmentId: quiz, published };
        return [published ? { ...step, publishedAt: now } : step];
      });
      await Lesson.insertMany(steps, { session });
      const counts = { modules: parts.length, lessons: steps.length, quizzes: quizOf.size };
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'content.copied',
          entity: 'offering',
          entityId: offeringId,
          offeringId,
          after: { from: fromOfferingId, ...counts, published: publish },
        },
        session,
      );
      return { ...counts, corrected, uncounted, from: source.title };
    });
    updateTag(cacheTags.content(offeringId));
    refresh();
    const many = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;
    const said = `${many(copied.lessons, 'lesson')} in ${many(copied.modules, 'module')} copied from ${from}.`;
    const again =
      copied.corrected.length > 0
        ? ` Check the answers of ${copied.corrected.join(', ')}: they were put right after that batch took it.`
        : '';
    const anew =
      copied.uncounted.length > 0
        ? ` Choose again what ${copied.uncounted.join(', ')} counts toward: this class is marked by other rules.`
        : '';
    return { ...copied, message: `${said} They share the same videos and files.${again}${anew}` };
  },
);

export const createLesson = action({ input: CreateLesson, can: 'member', module: 'courses' }, async (input, viewer) => {
  await requireBuilder(viewer, input.offeringId);
  await db();
  await requireCourseModule(input.offeringId, input.moduleId);
  if ((await Lesson.countDocuments({ offeringId: input.offeringId })) >= MAX_LESSONS) {
    throw new AppError('VALIDATION', `A course holds at most ${MAX_LESSONS} lessons.`);
  }
  const base = {
    offeringId: input.offeringId,
    moduleId: input.moduleId,
    order: await nextLessonOrder(input.offeringId, input.moduleId),
    kind: input.kind,
    title: input.title,
    description: input.description ?? undefined,
    published: false,
    attachments: notesOf(input['notes[]'], input.offeringId, viewer.id),
    ...(input['thumb[]'][0]
      ? { thumbKey: ownUpload(input['thumb[]'][0], 'lesson-thumb', input.offeringId, viewer.id).fileKey }
      : {}),
  };
  if (input.kind === 'link') {
    await Lesson.create({ ...base, url: input.url });
  } else if (input.kind === 'document') {
    await Lesson.create({ ...base, ...ownUpload(input['document[]'][0], 'lesson-doc', input.offeringId, viewer.id) });
  } else {
    const file = input['video[]'][0];
    // The duration is read in the browser before the upload (T2); without it progress cannot be measured.
    if (!file.durationSec) {
      throw new AppError('VALIDATION', 'We could not read the length of this video.', {
        'video[]': ['This video could not be read. Export it again as MP4 and upload that file.'],
      });
    }
    const { durationSec } = file;
    const stream = await newStream();
    await mongoose.connection.transaction(async (session) => {
      const own = await takeVideo(file, input.offeringId, viewer.id, session);
      await Lesson.create([{ ...base, ...own, durationSec, stream }], { session });
    });
    await queuePackage({ fileKey: file.key, ladder: stream.ladder });
  }
  updateTag(cacheTags.content(input.offeringId));
  refresh();
});

// M22b (VID-12): a video that stopped on its way and is not wanted any more.
export const removeStopped = action({ input: UploadRef, can: 'member', module: 'courses' }, async ({ key }, viewer) => {
  await dropVideo(viewer, key);
  refresh();
});

export const updateLesson = action({ input: UpdateLesson, can: 'member', module: 'courses' }, async (input, viewer) => {
  await requireBuilder(viewer, input.offeringId);
  await db();
  await requireCourseModule(input.offeringId, input.moduleId);
  const lesson = await Lesson.findOne(
    { _id: input.lessonId, offeringId: input.offeringId },
    { moduleId: 1, order: 1, kind: 1 },
  ).lean();
  if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
  if (lesson.kind === 'link' && !input.url) {
    throw new AppError('VALIDATION', 'Enter the link.', { url: ['Enter a full link that starts with https://'] });
  }
  const moved = !lesson.moduleId.equals(input.moduleId);
  await Lesson.updateOne(
    { _id: input.lessonId },
    {
      $set: {
        title: input.title,
        moduleId: input.moduleId,
        order: moved ? await nextLessonOrder(input.offeringId, input.moduleId) : lesson.order,
        ...(lesson.kind === 'link' ? { url: input.url } : {}),
        ...(input.description ? { description: input.description } : {}),
      },
      ...(input.description ? {} : { $unset: { description: 1 } }),
    },
  );
  updateTag(cacheTags.content(input.offeringId));
  refresh();
});

// A document can always be swapped. A video only until a student has watched any of it: their seconds watched belong
// to the old file (A-82). The new video gets a new frame and a package of its own; the old file goes later, unless
// another batch's lesson holds it (M23), and so does the old package.
export const replaceLessonFile = action(
  { input: ReplaceLessonFile, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    if (lesson.kind === 'link') throw new AppError('VALIDATION', 'A link lesson has no file. Edit its link instead.');
    const old = [lesson.fileKey, lesson.frameKey].flatMap((key) => (key ? [key] : []));
    if (lesson.kind === 'document') {
      const file = input['document[]'][0];
      if (!file) throw new AppError('VALIDATION', 'Upload the PDF first.', { 'document[]': ['Upload the PDF first.'] });
      await Lesson.updateOne({ _id: lesson._id }, { $set: ownUpload(file, 'lesson-doc', input.offeringId, viewer.id) });
    } else {
      const file = input['video[]'][0];
      if (!file)
        throw new AppError('VALIDATION', 'Upload the video first.', { 'video[]': ['Upload the video first.'] });
      if (!file.durationSec) {
        throw new AppError('VALIDATION', 'We could not read the length of this video.', {
          'video[]': ['This video could not be read. Export it again as MP4 and upload that file.'],
        });
      }
      if (await LessonProgress.exists({ lessonId: lesson._id, watchedSec: { $gt: 0 } })) {
        throw new AppError(
          'CONFLICT',
          'Students have started watching this video, so it cannot be replaced. Add a new lesson and unpublish this one.',
        );
      }
      const { durationSec } = file;
      const stream = await newStream();
      await mongoose.connection.transaction(async (session) => {
        const next = await takeVideo(file, input.offeringId, viewer.id, session);
        await Lesson.updateOne(
          { _id: lesson._id },
          { $set: { ...next, durationSec, stream }, $unset: { frameKey: 1 } },
          { session },
        );
      });
      await queuePackage({ fileKey: file.key, ladder: stream.ladder });
      if (lesson.fileKey) await queuePackageCleanup(lesson.fileKey);
    }
    await queueRelease(old);
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const setLessonThumb = action(
  { input: SetLessonThumb, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    const thumbKey = ownUpload(input['thumb[]'][0], 'lesson-thumb', input.offeringId, viewer.id).fileKey;
    await Lesson.updateOne({ _id: lesson._id }, { $set: { thumbKey } });
    if (lesson.thumbKey) await queueRelease([lesson.thumbKey]);
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

// The video's own frame shows again; other lessons fall back to their type's mark.
export const clearLessonThumb = action(
  { input: LessonRef, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    if (!lesson.thumbKey) return;
    await Lesson.updateOne({ _id: lesson._id }, { $unset: { thumbKey: 1 } });
    await queueRelease([lesson.thumbKey]);
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const addLessonNotes = action(
  { input: AddLessonNotes, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    const notes = notesOf(input['notes[]'], input.offeringId, viewer.id);
    // The limit sits in the filter, so two parallel adds cannot pass five notes.
    const added = await Lesson.updateOne(
      { _id: lesson._id, [`attachments.${MAX_NOTES - notes.length}`]: { $exists: false } },
      { $push: { attachments: { $each: notes } } },
    );
    if (added.matchedCount === 0) {
      throw new AppError('VALIDATION', `A lesson holds at most ${MAX_NOTES} notes. Remove one first.`, {
        'notes[]': [`At most ${MAX_NOTES} notes.`],
      });
    }
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const removeLessonNote = action(
  { input: LessonNoteRef, can: 'member', module: 'courses' },
  async (input, viewer) => {
    const lesson = await teachLesson(viewer, input.offeringId, input.lessonId);
    // Lessons saved before M03b have no `attachments` (a lean read applies no default).
    const note = (lesson.attachments ?? []).find((a) => a._id.equals(input.noteId));
    if (!note) throw new AppError('NOT_FOUND', 'That note is already gone.');
    await Lesson.updateOne({ _id: lesson._id }, { $pull: { attachments: { _id: input.noteId } } });
    await queueRelease([note.key]);
    updateTag(cacheTags.content(input.offeringId));
    refresh();
  },
);

export const setLessonPublished = action(
  { input: SetLessonPublished, can: 'member', module: 'courses' },
  async ({ offeringId, lessonId, published }, viewer) => {
    await requireBuilder(viewer, offeringId);
    await db();
    const lesson = await Lesson.findOne(
      { _id: lessonId, offeringId },
      { kind: 1, assessmentId: 1, hiddenByPlatform: 1 },
    ).lean();
    if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
    // M21 (STO-21): a lesson the platform hid after a report stays out of sight until the platform puts it back.
    if (published && lesson.hiddenByPlatform) {
      throw new AppError(
        'CONFLICT',
        `We hid this lesson after a report: ${lesson.hiddenByPlatform.reason} Write to us if that is not right.`,
      );
    }
    // M20 (SMP-07): a quiz step goes out with its quiz, checked as the Assessments tab checks it; it never comes back.
    if (lesson.kind === 'quiz') {
      const quiz = await Assessment.findById(lesson.assessmentId).lean();
      if (!quiz) throw new AppError('NOT_FOUND', 'Quiz not found.');
      if (!published && quiz.status !== 'draft') throw new AppError('CONFLICT', 'A published quiz stays published.');
      if (published && quiz.status === 'draft') await publishAssessmentRecord(quiz, viewer.id, { notify: false });
    }
    const updated = await Lesson.updateOne(
      { _id: lessonId, offeringId },
      published ? { $set: { published: true, publishedAt: new Date() } } : { $set: { published: false } },
    );
    if (!published && updated.modifiedCount > 0) await queueCourseCompletion(offeringId);
    updateTag(cacheTags.content(offeringId));
    refresh();
  },
);

// Only a draft nobody has opened can go: progress rows are part of a student's record.
export const deleteLesson = action(
  { input: LessonRef, can: 'member', module: 'courses' },
  async ({ offeringId, lessonId }, viewer) => {
    await requireBuilder(viewer, offeringId);
    await db();
    const lesson = await Lesson.findOne(
      { _id: lessonId, offeringId },
      { title: 1, published: 1, assessmentId: 1, kind: 1, fileKey: 1, frameKey: 1, thumbKey: 1, attachments: 1 },
    ).lean();
    if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
    if (lesson.published) throw new AppError('CONFLICT', 'Unpublish the lesson before deleting it.');
    // M20 (SMP-07): a quiz step goes with its quiz, and only while the quiz is a draft.
    if (lesson.assessmentId && (await Assessment.exists({ _id: lesson.assessmentId, status: { $ne: 'draft' } }))) {
      throw new AppError('CONFLICT', 'A published quiz stays published.');
    }
    if (await LessonProgress.exists({ lessonId })) {
      throw new AppError(
        'CONFLICT',
        'Students have already opened this lesson, so it cannot be deleted. Keep it unpublished instead.',
      );
    }
    await mongoose.connection.transaction(async (session) => {
      await Lesson.deleteOne({ _id: lessonId }, { session });
      if (lesson.assessmentId) await Assessment.deleteOne({ _id: lesson.assessmentId, status: 'draft' }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'lesson.deleted',
          entity: 'lesson',
          entityId: lessonId,
          offeringId,
          before: { title: lesson.title },
        },
        session,
      );
    });
    await queueRelease([
      ...[lesson.fileKey, lesson.frameKey, lesson.thumbKey].flatMap((key) => (key ? [key] : [])),
      ...(lesson.attachments ?? []).map((a) => a.key),
    ]);
    if (lesson.kind === 'video' && lesson.fileKey) await queuePackageCleanup(lesson.fileKey);
    updateTag(cacheTags.content(offeringId));
    refresh();
  },
);

// T8: documents and links are complete when the student says so; videos complete from watch progress.
export const completeLesson = action(
  { input: LessonRef, can: 'member', module: 'courses' },
  async ({ offeringId, lessonId }, viewer) => {
    if ((await offeringAccess(viewer, offeringId)) !== 'learn')
      throw new AppError('FORBIDDEN', 'Only enrolled students complete lessons.');
    // M21 (STO-16): nothing more is done in a course once the access paid for has run out.
    const ended = await accessEnded(viewer.id, offeringId);
    if (ended) throw new AppError('CLOSED', `Your access ended on ${formatDate(ended)}.`);
    await db();
    const lesson = await Lesson.findOne({ _id: lessonId, offeringId, published: true }, { kind: 1 }).lean();
    if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
    if (lesson.kind === 'video') throw new AppError('VALIDATION', 'A video completes on its own as you watch it.');
    if (lesson.kind === 'quiz') throw new AppError('VALIDATION', 'A quiz is done when you hand it in.');
    const now = new Date();
    try {
      // Matches only a row that is not complete yet; when the row is already complete the upsert collides with the
      // unique (lessonId, studentId) index instead, so the lesson is counted once however often this runs.
      await LessonProgress.updateOne(
        { lessonId, studentId: viewer.id, completedAt: null },
        {
          $set: { completedAt: now, progressPct: 100 },
          $min: { openedAt: now },
          $setOnInsert: { offeringId, ranges: [], watchedSec: 0 },
        },
        { upsert: true },
      );
    } catch (error) {
      if (isDuplicateKey(error)) return;
      throw error;
    }
    await addEngagement([{ offeringId, studentId: viewer.id, at: now, inc: { lessonsCompleted: 1 } }]);
    await settleCompletion(offeringId, viewer.id, now);
    refreshPage();
  },
);

// --- M20 (SMP-12): a question under a lesson, answered there ---

const DAY = 24 * 60 * 60_000;
const questionHref = (offeringId: string, lessonId: string, questionId: string) =>
  `/courses/${offeringId}/content/${lessonId}?question=${questionId}`;

// The course's teachers and assistants, who answer.
async function tellStaff(offeringId: string, input: { title: string; href: string }) {
  const offering = await offeringFacts(offeringId);
  const staff = [...(offering?.facultyIds ?? []), ...(offering?.assistantIds ?? [])].map(String);
  await notify(staff, { kind: 'question.asked', ...input });
}

// A student asks under a published lesson, or asks further under their own question. Ten a day in a course; at most
// 500 questions a lesson.
export const askQuestion = action({ input: AskQuestion, can: 'member', module: 'courses' }, async (input, viewer) => {
  await db();
  const question =
    'questionId' in input
      ? await LessonQuestion.findOne(
          { _id: input.questionId, askedBy: viewer.id, hiddenAt: null },
          { lessonId: 1, replies: 1 },
        ).lean()
      : null;
  if ('questionId' in input && !question) throw new AppError('NOT_FOUND', 'Question not found.');
  const lessonId = question ? String(question.lessonId) : 'lessonId' in input ? input.lessonId : '';
  const lesson = await Lesson.findOne({ _id: lessonId, published: true }, { offeringId: 1, title: 1 }).lean();
  if (!lesson) throw new AppError('NOT_FOUND', 'Lesson not found.');
  const offeringId = String(lesson.offeringId);
  if ((await offeringAccess(viewer, offeringId)) !== 'learn') {
    throw new AppError('FORBIDDEN', 'Questions here are asked by the course’s students.');
  }
  // M21 (STO-16): what was asked stays; nothing new is asked once the access paid for has run out.
  const ended = await accessEnded(viewer.id, offeringId);
  if (ended) throw new AppError('CLOSED', `Your access ended on ${formatDate(ended)}.`);
  await limit('lesson-question', `${viewer.id}:${offeringId}`, 10, DAY);
  let questionId: string;
  if (question) {
    if (question.replies.length >= QUESTION_LIMITS.replies) {
      throw new AppError('CONFLICT', 'This question has many replies already. Ask a new one.');
    }
    await LessonQuestion.updateOne(
      { _id: question._id },
      {
        $push: { replies: { by: viewer.id, staff: false, text: input.text, at: new Date() } },
        $set: { waiting: true },
      },
    );
    questionId = String(question._id);
  } else {
    if ((await LessonQuestion.countDocuments({ lessonId: lesson._id })) >= QUESTION_LIMITS.perLesson) {
      throw new AppError('CONFLICT', 'This lesson has many questions already. Ask your teacher directly.');
    }
    const made = await LessonQuestion.create({ offeringId, lessonId, askedBy: viewer.id, text: input.text });
    questionId = String(made._id);
  }
  await tellStaff(offeringId, {
    title: `${viewer.name} asked about ${lesson.title}`,
    href: questionHref(offeringId, lessonId, questionId),
  });
  refreshPage();
});

// Who teaches or assists in the course: the question is read by every student of it from now on, and its asker told.
async function instructedQuestion(viewer: Viewer, questionId: string) {
  await db();
  const question = await LessonQuestion.findById(questionId, { offeringId: 1, lessonId: 1, askedBy: 1 }).lean();
  if (!question) throw new AppError('NOT_FOUND', 'Question not found.');
  if (!instructs(await offeringAccess(viewer, String(question.offeringId)))) {
    throw new AppError('NOT_FOUND', 'Question not found.');
  }
  return question;
}

export const answerQuestion = action(
  { input: AnswerQuestion, can: 'member', module: 'courses' },
  async ({ questionId, text }, viewer) => {
    const question = await instructedQuestion(viewer, questionId);
    const answered = await LessonQuestion.updateOne(
      { _id: question._id, [`replies.${QUESTION_LIMITS.replies - 1}`]: { $exists: false } },
      { $push: { replies: { by: viewer.staffId, staff: true, text, at: new Date() } }, $set: { waiting: false } },
    );
    if (answered.modifiedCount === 0) throw new AppError('CONFLICT', 'This question has many replies already.');
    await notify([String(question.askedBy)], {
      kind: 'question.answered',
      title: `${viewer.name} answered your question`,
      href: questionHref(String(question.offeringId), String(question.lessonId), questionId),
    });
    refresh();
  },
);

// A teacher hides any question, and shows it again.
async function setHidden(viewer: Viewer, questionId: string, hidden: boolean) {
  const question = await instructedQuestion(viewer, questionId);
  await mongoose.connection.transaction(async (session) => {
    const changed = await LessonQuestion.updateOne(
      { _id: question._id, hiddenAt: hidden ? null : { $ne: null } },
      { $set: hidden ? { hiddenAt: new Date(), hiddenBy: viewer.id } : { hiddenAt: null, hiddenBy: null } },
      { session },
    );
    if (changed.modifiedCount === 0) return;
    await writeAudit(
      {
        actorId: viewer.id,
        action: hidden ? 'question.hidden' : 'question.shown',
        entity: 'lesson_question',
        entityId: questionId,
        offeringId: String(question.offeringId),
      },
      session,
    );
  });
  refresh();
}

export const hideQuestion = action({ input: QuestionRef, can: 'member', module: 'courses' }, ({ questionId }, viewer) =>
  setHidden(viewer, questionId, true),
);
export const showQuestion = action({ input: QuestionRef, can: 'member', module: 'courses' }, ({ questionId }, viewer) =>
  setHidden(viewer, questionId, false),
);

// Who asked takes it back, while nobody has answered it.
export const takeBackQuestion = action(
  { input: QuestionRef, can: 'member', module: 'courses' },
  async ({ questionId }, viewer) => {
    await db();
    const mine = { _id: questionId, askedBy: viewer.id, hiddenAt: null };
    if (!(await LessonQuestion.exists(mine))) throw new AppError('NOT_FOUND', 'Question not found.');
    const taken = await LessonQuestion.updateOne(
      { ...mine, 'replies.0': { $exists: false } },
      { $set: { hiddenAt: new Date(), hiddenBy: viewer.id } },
    );
    if (taken.matchedCount === 0) {
      throw new AppError('CONFLICT', 'A question that has an answer stays, so others can read it.');
    }
    refreshPage();
  },
);
