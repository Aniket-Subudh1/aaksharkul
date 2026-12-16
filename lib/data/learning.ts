import 'server-only';
import { cache } from 'react';
import { Types } from 'mongoose';
import { requireViewer } from '@/lib/auth/session';
import { workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Offering } from '@/lib/models/offering';
import { pageSize } from '@/lib/schemas/common';
import { acrossWorkspaces } from '@/lib/tenancy';

// M19: a lookup reads a second collection the tenant plugin does not filter, so each keeps to its row's workspace.
const inSameWorkspace = { $expr: { $eq: ['$workspaceId', '$$workspaceId'] } };
const letWorkspace = { workspaceId: '$workspaceId' };

export type LessonCounts = { published: number; videoSec: number; completed: number };

// How far one person is through the published lessons of courses they learn in, for the course cards. The caller has
// checked that they may see these courses. As in getContent, a completed lesson counts only while it is published, so
// the card agrees with the Overview.
export async function lessonCounts(
  offeringIds: Types.ObjectId[],
  studentId: string,
): Promise<Map<string, LessonCounts>> {
  const [lessons, completed] = await Promise.all([
    Lesson.aggregate<{ _id: Types.ObjectId; count: number; videoSec: number }>([
      { $match: { offeringId: { $in: offeringIds }, published: true } },
      { $group: { _id: '$offeringId', count: { $sum: 1 }, videoSec: { $sum: '$durationSec' } } },
    ]),
    LessonProgress.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          offeringId: { $in: offeringIds },
          studentId: new Types.ObjectId(studentId),
          completedAt: { $ne: null },
        },
      },
      {
        $lookup: {
          from: Lesson.collection.name,
          localField: 'lessonId',
          foreignField: '_id',
          let: letWorkspace,
          pipeline: [{ $match: { published: true, ...inSameWorkspace } }, { $project: { _id: 1 } }],
          as: 'lesson',
        },
      },
      { $match: { lesson: { $ne: [] } } },
      { $group: { _id: '$offeringId', count: { $sum: 1 } } },
    ]),
  ]);
  const done = new Map(completed.map((c) => [String(c._id), c.count]));
  return new Map(
    lessons.map((l) => [
      String(l._id),
      { published: l.count, videoSec: l.videoSec, completed: done.get(String(l._id)) ?? 0 },
    ]),
  );
}

// Whether the viewer is enrolled in a course of any workspace they are a member of: My learning in the menu.
export const learnsAnywhere = cache(async (): Promise<boolean> => {
  const viewer = await requireViewer('account');
  const mine = await workspacesOf(viewer.id);
  return acrossWorkspaces(async () =>
    Boolean(
      await Enrollment.exists({ studentId: viewer.id, status: 'active', workspaceId: { $in: mine.map((w) => w.id) } }),
    ),
  );
});

export type LearningRow = {
  id: string;
  title: string;
  code: string;
  coverKey: string | null;
  workspace: { slug: string; name: string; current: boolean };
  completed: number;
  published: number;
};

// M19 (WSP-11, §7.5): every course the viewer is enrolled in, in every workspace they are a member of, the one worked
// on last first. A course shows once it is active, as in its own workspace.
export async function listMyLearning(page: number): Promise<{ rows: LearningRow[]; total: number }> {
  const viewer = await requireViewer('account');
  const mine = new Map((await workspacesOf(viewer.id)).map((w) => [w.id, w]));
  const me = new Types.ObjectId(viewer.id);
  await db();
  return acrossWorkspaces(async () => {
    const [found] = await Enrollment.aggregate<{
      rows: {
        workspaceId: Types.ObjectId;
        offering: { _id: Types.ObjectId; courseId: Types.ObjectId; title: string; coverKey?: string | null };
      }[];
      total: { count: number }[];
    }>([
      {
        $match: {
          studentId: me,
          status: 'active',
          workspaceId: { $in: [...mine.keys()].map((id) => new Types.ObjectId(id)) },
        },
      },
      {
        $lookup: {
          from: Offering.collection.name,
          localField: 'offeringId',
          foreignField: '_id',
          let: letWorkspace,
          pipeline: [
            { $match: { status: { $in: ['active', 'completed'] }, ...inSameWorkspace } },
            { $project: { courseId: 1, title: 1, coverKey: 1 } },
          ],
          as: 'offering',
        },
      },
      { $unwind: '$offering' },
      {
        $lookup: {
          from: LessonProgress.collection.name,
          localField: 'offeringId',
          foreignField: 'offeringId',
          let: letWorkspace,
          pipeline: [
            { $match: { studentId: me, ...inSameWorkspace } },
            { $group: { _id: null, at: { $max: '$updatedAt' } } },
          ],
          as: 'worked',
        },
      },
      { $set: { at: { $ifNull: [{ $first: '$worked.at' }, '$createdAt'] } } },
      { $sort: { at: -1, _id: -1 } },
      {
        $facet: {
          rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }, { $project: { workspaceId: 1, offering: 1 } }],
          total: [{ $count: 'count' }],
        },
      },
    ]);
    const rows = found?.rows ?? [];
    const [courses, counts] = await Promise.all([
      Course.find({ _id: { $in: rows.map((r) => r.offering.courseId) } }, { code: 1, title: 1 }).lean(),
      lessonCounts(
        rows.map((r) => r.offering._id),
        viewer.id,
      ),
    ]);
    const courseOf = new Map(courses.map((c) => [String(c._id), c]));
    return {
      rows: rows.flatMap(({ workspaceId, offering }): LearningRow[] => {
        const workspace = mine.get(String(workspaceId));
        if (!workspace) return [];
        const id = String(offering._id);
        const course = courseOf.get(String(offering.courseId));
        return [
          {
            id,
            title: course?.title ?? offering.title,
            code: course?.code ?? '',
            coverKey: offering.coverKey ?? null,
            workspace: {
              slug: workspace.slug,
              name: workspace.name,
              current: workspace.id === viewer.workspace?.id,
            },
            completed: counts.get(id)?.completed ?? 0,
            published: counts.get(id)?.published ?? 0,
          },
        ];
      }),
      total: found?.total[0]?.count ?? 0,
    };
  });
}
