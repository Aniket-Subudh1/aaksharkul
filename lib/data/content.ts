import 'server-only';
import { cache } from 'react';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { isValidObjectId, Types } from 'mongoose';
import {
  activeEnrolment,
  accessEnded,
  builds,
  leads,
  contentAccess,
  enrolledOfferingIds,
  offeringFacts,
  requireInstructor,
  runsOf,
  type ContentAccess,
} from '@/lib/auth/access';
import { hasModule, requireModule, viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { watermarkOf } from '@/lib/data/video';
import { db } from '@/lib/db';
import { attendancePct } from '@/lib/domain/attendance';
import { istDayKey } from '@/lib/domain/time';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Offering } from '@/lib/models/offering';
import { RichTextDoc } from '@/lib/schemas/common';
import { MAX_LESSONS, type LessonKind } from '@/lib/schemas/content';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

type StreamStatus = 'pending' | 'ready' | 'failed';
export type ContentLesson = {
  id: string;
  kind: LessonKind;
  title: string;
  published: boolean;
  durationSec: number | null;
  // The picture shown for the lesson: the teacher's upload, else the worker's video frame (M03b).
  thumb: string | null;
  notes: number;
  // M22 (VID-01): a video's package; null for what is no video.
  stream: StreamStatus | null;
  // M20 (SMP-07): a quiz step's quiz, which is where the step opens.
  assessmentId: string | null;
  // M21 (STO-01): anyone may watch it on the course's page before buying.
  preview: boolean;
  // M21 (STO-21): hidden by the platform after a report. It is a draft that cannot be published; its teacher sees so.
  hidden: boolean;
  // Learner only: the viewer's own progress.
  progressPct: number;
  completed: boolean;
};
export type ContentModule = { id: string; title: string; summary: string | null; lessons: ContentLesson[] };
export type Content = {
  offeringId: string;
  // M20: `build` for whoever only builds the course's lessons.
  access: ContentAccess;
  // Admin and the offering's faculty manage modules and lessons; a head of department only looks.
  canTeach: boolean;
  // M21: whoever teaches it and may sell chooses its free previews.
  canSell: boolean;
  // Not published yet: its header asks for that first.
  draft: boolean;
  category: 'ugc' | 'skill';
  modules: ContentModule[];
};

// M18 T2: an offering's modules and every lesson in them, the same for whoever asks, so it is cached. A
// lesson or module action expires it (`cacheTags.content`), and so does the worker when a video is ready.
export async function readLessonTree(workspaceId: string, offeringId: string) {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.content(offeringId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const [offering, lessons] = await Promise.all([
      Offering.findById(offeringId, { modules: 1, category: 1 }).lean(),
      Lesson.find(
        { offeringId },
        {
          moduleId: 1,
          order: 1,
          kind: 1,
          title: 1,
          published: 1,
          durationSec: 1,
          thumbKey: 1,
          frameKey: 1,
          stream: 1,
          attachments: 1,
          assessmentId: 1,
          preview: 1,
          hiddenByPlatform: 1,
        },
      )
        .sort({ moduleId: 1, order: 1 })
        .limit(MAX_LESSONS)
        .lean(),
    ]);
    if (!offering) return null;
    return {
      category: offering.category,
      modules: offering.modules
        .toSorted((x, y) => x.order - y.order)
        .map((m) => ({ id: String(m._id), title: m.title, summary: m.summary ?? null })),
      lessons: lessons.map((lesson) => ({
        id: String(lesson._id),
        moduleId: String(lesson.moduleId),
        kind: lesson.kind,
        title: lesson.title,
        published: lesson.published,
        durationSec: lesson.durationSec ?? null,
        thumb: lesson.thumbKey ?? lesson.frameKey ?? null,
        // Lessons saved before M03b have no `attachments` (a lean read applies no default).
        notes: lesson.attachments?.length ?? 0,
        stream: lesson.stream?.status ?? null,
        assessmentId: lesson.assessmentId ? String(lesson.assessmentId) : null,
        // M21: a free preview on the course's page (STO-01); hidden by the platform after a report (STO-21).
        preview: lesson.preview === true,
        hidden: Boolean(lesson.hiddenByPlatform),
      })),
    };
  });
}

// Modules in order with their lessons. A student sees published lessons only, with their own progress (T8).
// M18: once per request (a student's Lessons tab and their progress both read it). The access check and the viewer's
// own progress are read for every request; the tree they are laid over is the cached one above.
export const getContent = cache(async (offeringId: string): Promise<Content> => {
  const viewer = await requireViewer('member');
  await db();
  const known = isValidObjectId(offeringId);
  const readProgress = () =>
    LessonProgress.find({ offeringId, studentId: viewer.id }, { lessonId: 1, progressPct: 1, completedAt: 1 })
      .limit(MAX_LESSONS)
      .lean();
  // Someone whose roles give no permission is most likely a learner here, so their progress is asked for beside the
  // access check (and thrown away if the check refuses them or finds they teach).
  const onlyLearns = viewer.permissions.size === 0;
  const [access, offering, tree, early] = await Promise.all([
    contentAccess(viewer, offeringId),
    offeringFacts(offeringId),
    // An id that is not one fails the access check; it must not reach the reads, which would throw on it.
    known ? readLessonTree(await workspaceInScope(), offeringId) : null,
    known && onlyLearns ? readProgress() : null,
  ]);
  if (!tree) notFound();
  const learn = access === 'learn';
  const progress = learn ? (early ?? (await readProgress())) : [];
  const mine = new Map(progress.map((p) => [String(p.lessonId), p]));
  const byModule = Map.groupBy(
    tree.lessons.filter((lesson) => !learn || lesson.published),
    (lesson) => lesson.moduleId,
  );
  const modules = tree.modules.map((m) => ({
    ...m,
    lessons: (byModule.get(m.id) ?? []).map((lesson) => {
      const own = mine.get(lesson.id);
      return {
        id: lesson.id,
        kind: lesson.kind,
        title: lesson.title,
        published: lesson.published,
        durationSec: lesson.durationSec,
        thumb: lesson.thumb,
        notes: lesson.notes,
        stream: lesson.stream,
        assessmentId: lesson.assessmentId,
        preview: lesson.preview,
        hidden: lesson.hidden,
        progressPct: own?.progressPct ?? 0,
        completed: Boolean(own?.completedAt),
      };
    }),
  }));
  // A student does not see a module until it has a lesson for them.
  return {
    offeringId,
    access,
    canTeach: builds(access),
    canSell: leads(access) && viewerHas(viewer, 'store') && viewer.permissions.has('store.manage'),
    draft: offering?.status === 'draft',
    category: tree.category,
    modules: learn ? modules.filter((m) => m.lessons.length > 0) : modules,
  };
});

// `startsOn` is YYYY-MM-DD in India; null for a batch without a first day. `lessons` counts its quizzes too.
export type CopySource = { id: string; title: string; startsOn: string | null; lessons: number };

// The hundred batches of a course that started last are offered to copy from.
const SOURCES = 100;

// M23 (INS-02, J2): the other batches of a run's course that have lessons, for whoever may copy into the run: those
// whose lessons the viewer reads, the latest to start first.
export async function listCopySources(offeringId: string): Promise<CopySource[]> {
  const viewer = await requireViewer('member');
  await requireModule('batches');
  await requireInstructor(viewer, offeringId);
  const [run, own] = await Promise.all([offeringFacts(offeringId), runsOf(viewer, ['courses.view', 'courses.manage'])]);
  if (!run) notFound();
  const others = await Offering.find(
    { courseId: run.courseId, _id: { $ne: run._id }, ...own },
    { title: 1, startsOn: 1 },
  )
    .sort({ startsOn: -1, _id: -1 })
    .limit(SOURCES)
    .lean();
  const counts = await Lesson.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { offeringId: { $in: others.map((other) => other._id) } } },
    { $group: { _id: '$offeringId', n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((row) => [String(row._id), row.n]));
  return others.flatMap(({ _id, title, startsOn }) => {
    const lessons = countOf.get(String(_id)) ?? 0;
    return lessons > 0 ? [{ id: String(_id), title, startsOn: startsOn ? istDayKey(startsOn) : null, lessons }] : [];
  });
}

export type LessonDetail = {
  id: string;
  moduleId: string;
  kind: LessonKind;
  title: string;
  description: RichTextDoc | null;
  published: boolean;
  fileKey: string | null;
  fileName: string | null;
  size: number | null;
  durationSec: number | null;
  // M22: the video's package and the qualities it has.
  stream: { status: StreamStatus; heights: number[] } | null;
  // M22 (VID-04): what moves over a learner's picture.
  watermark: string | null;
  url: string | null;
  frameKey: string | null;
  thumbKey: string | null;
  notes: { id: string; key: string; fileName: string; size: number }[];
  publishedAt: Date | null;
  progressPct: number;
  completedAt: Date | null;
  hasProgress: boolean;
  // M21 (STO-16): when the learner's paid access ran out. Then the lesson is its name alone: no words, file or link.
  ended: Date | null;
};

// M19b (EDG-10): a lesson's own document is the same for whoever may see it, so it is cached like the tree above and
// expired by the same tag. Whether this viewer may see it, and their own progress, are read for every request.
async function readLesson(workspaceId: string, offeringId: string, lessonId: string) {
  'use cache';
  cacheLife('facts');
  cacheTag(cacheTags.content(offeringId));
  await db();
  return withWorkspace(workspaceId, async () => {
    const lesson = await Lesson.findOne(
      { _id: lessonId, offeringId },
      {
        moduleId: 1,
        kind: 1,
        title: 1,
        description: 1,
        published: 1,
        fileKey: 1,
        fileName: 1,
        size: 1,
        durationSec: 1,
        stream: 1,
        url: 1,
        frameKey: 1,
        thumbKey: 1,
        attachments: 1,
        publishedAt: 1,
      },
    ).lean();
    if (!lesson) return null;
    return {
      id: String(lesson._id),
      moduleId: String(lesson.moduleId),
      kind: lesson.kind,
      title: lesson.title,
      description: lesson.description ? RichTextDoc.parse(lesson.description) : null,
      published: lesson.published,
      fileKey: lesson.fileKey ?? null,
      fileName: lesson.fileName ?? null,
      size: lesson.size ?? null,
      durationSec: lesson.durationSec ?? null,
      stream: lesson.stream ? { status: lesson.stream.status, heights: lesson.stream.heights } : null,
      url: lesson.url ?? null,
      frameKey: lesson.frameKey ?? null,
      thumbKey: lesson.thumbKey ?? null,
      notes: (lesson.attachments ?? []).map((a) => ({
        id: String(a._id),
        key: a.key,
        fileName: a.fileName,
        size: a.size,
      })),
      publishedAt: lesson.publishedAt ?? null,
    };
  });
}

export async function getLesson(offeringId: string, lessonId: string): Promise<LessonDetail> {
  const viewer = await requireViewer('member');
  const learn = (await contentAccess(viewer, offeringId)) === 'learn';
  const lesson = await readLesson(await workspaceInScope(), offeringId, lessonId);
  if (!lesson || (learn && !lesson.published)) notFound();
  await db();
  const [own, anyProgress, ended, watermark] = await Promise.all([
    learn
      ? LessonProgress.findOne({ lessonId, studentId: viewer.id }, { progressPct: 1, completedAt: 1 }).lean()
      : null,
    learn ? null : LessonProgress.exists({ lessonId }),
    learn ? accessEnded(viewer.id, offeringId) : null,
    learn && lesson.kind === 'video' ? watermarkOf(viewer) : null,
  ]);
  return {
    ...lesson,
    watermark,
    ...(ended && {
      description: null,
      fileKey: null,
      fileName: null,
      size: null,
      stream: null,
      url: null,
      frameKey: null,
      notes: [],
    }),
    progressPct: own?.progressPct ?? 0,
    completedAt: own?.completedAt ?? null,
    hasProgress: learn || Boolean(anyProgress),
    ended,
  };
}

export type LearnerProgress = {
  completed: number;
  published: number;
  // SKL-04: skill offerings only; null when nothing is published yet.
  attendancePct: number | null;
  watchedMin: number;
  // Where to go on: the unfinished lesson watched most recently, else the first unfinished one (M03b).
  next: {
    id: string;
    kind: LessonKind;
    title: string;
    moduleId: string;
    thumb: string | null;
    progressPct: number;
  } | null;
  // M20 (SMP-08): when they had done every published step; it stays when a step is added later.
  finishedAt: Date | null;
  // Per module, for the Lessons tab: lessons done of those published.
  modules: { id: string; title: string; done: number; total: number }[];
};

// The viewer's own progress through an offering's published lessons (T9 for skill courses, and the
// "continue" link on every course's Overview). Null for anyone who is not a student of the offering.
export async function getMyProgress(offeringId: string): Promise<LearnerProgress | null> {
  const viewer = await requireViewer('member');
  if ((await contentAccess(viewer, offeringId)) !== 'learn') return null;
  const [content, watched, enrolment] = await Promise.all([
    getContent(offeringId),
    LessonProgress.find(
      { offeringId, studentId: viewer.id },
      { lessonId: 1, watchedSec: 1, lastBeaconAt: 1, completedAt: 1 },
    )
      .limit(MAX_LESSONS)
      .lean(),
    activeEnrolment(viewer.id, offeringId),
  ]);
  const lessons = content.modules.flatMap((m) => m.lessons);
  const completed = lessons.filter((l) => l.completed).length;
  const lastWatched = watched
    .filter((p) => p.lastBeaconAt && !p.completedAt)
    .toSorted((a, b) => (b.lastBeaconAt?.getTime() ?? 0) - (a.lastBeaconAt?.getTime() ?? 0))[0];
  const moduleOf = new Map(content.modules.flatMap((m) => m.lessons.map((l) => [l.id, m.id] as const)));
  const next =
    lessons.find((l) => lastWatched && l.id === String(lastWatched.lessonId) && !l.completed) ??
    lessons.find((l) => !l.completed) ??
    null;
  return {
    completed,
    published: lessons.length,
    attendancePct: content.category === 'skill' ? attendancePct(completed, lessons.length) : null,
    watchedMin: Math.round(watched.reduce((sum, p) => sum + p.watchedSec, 0) / 60),
    next: next && {
      id: next.id,
      kind: next.kind,
      title: next.title,
      moduleId: moduleOf.get(next.id) ?? '',
      thumb: next.thumb,
      progressPct: next.progressPct,
    },
    finishedAt: enrolment?.completedAt ?? null,
    modules: content.modules.map((m) => ({
      id: m.id,
      title: m.title,
      done: m.lessons.filter((l) => l.completed).length,
      total: m.lessons.length,
    })),
  };
}

export type ContinueRow = {
  offeringId: string;
  offeringTitle: string;
  lessonId: string;
  lessonTitle: string;
  progressPct: number;
  lastWatchedAt: Date;
};

// T10: up to five videos the student has started and not finished, most recently watched first.
export async function listContinueLearning(): Promise<ContinueRow[]> {
  const viewer = await requireViewer('member');
  if (!(await hasModule('courses'))) return [];
  await db();
  const enrolled = await enrolledOfferingIds(viewer.id);
  const progress = await LessonProgress.find(
    { studentId: viewer.id, offeringId: { $in: enrolled }, progressPct: { $lt: 100 }, lastBeaconAt: { $ne: null } },
    { lessonId: 1, offeringId: 1, progressPct: 1, lastBeaconAt: 1 },
  )
    .sort({ lastBeaconAt: -1 })
    .limit(10)
    .lean();
  const [lessons, offerings] = await Promise.all([
    Lesson.find({ _id: { $in: progress.map((p) => p.lessonId) }, published: true }, { title: 1 }).lean(),
    Offering.find({ _id: { $in: progress.map((p) => p.offeringId) }, status: { $ne: 'draft' } }, { title: 1 }).lean(),
  ]);
  const lessonTitle = new Map(lessons.map((l) => [String(l._id), l.title]));
  const offeringTitle = new Map(offerings.map((o) => [String(o._id), o.title]));
  return progress
    .flatMap((p) => {
      const lesson = lessonTitle.get(String(p.lessonId));
      const offering = offeringTitle.get(String(p.offeringId));
      if (!lesson || !offering || !p.lastBeaconAt) return [];
      return [
        {
          offeringId: String(p.offeringId),
          offeringTitle: offering,
          lessonId: String(p.lessonId),
          lessonTitle: lesson,
          progressPct: p.progressPct,
          lastWatchedAt: p.lastBeaconAt,
        },
      ];
    })
    .slice(0, 5);
}

export type LessonActivity = { opened: number; done: number };

// For the teacher's builder and lesson page: how many students opened and finished each lesson shown (S11: one
// aggregation over the rows on screen, served by the { lessonId, studentId } index).
export async function getLessonActivity(
  offeringId: string,
  lessonIds: readonly string[],
): Promise<Map<string, LessonActivity>> {
  const viewer = await requireViewer('member');
  // M20: whoever only builds the course reads nothing of its students.
  const access = await contentAccess(viewer, offeringId);
  if (access === 'learn' || access === 'build') return new Map();
  await db();
  const rows = await LessonProgress.aggregate<{ _id: Types.ObjectId; opened: number; done: number }>([
    { $match: { lessonId: { $in: lessonIds.map((id) => new Types.ObjectId(id)) } } },
    {
      $group: {
        _id: '$lessonId',
        opened: { $sum: 1 },
        done: { $sum: { $cond: [{ $ifNull: ['$completedAt', false] }, 1, 0] } },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), { opened: r.opened, done: r.done }]));
}
