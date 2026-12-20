import 'server-only';
import { cache } from 'react';
import { Types } from 'mongoose';
import { workspaceUrl } from '@/lib/auth/address';
import { requireViewer } from '@/lib/auth/session';
import { workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Offering } from '@/lib/models/offering';
import type { WorkspaceKind } from '@/lib/schemas/modules';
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
      await Enrollment.exists({
        studentId: viewer.id,
        status: 'active',
        workspaceId: { $in: mine.filter((w) => w.courses).map((w) => w.id) },
      }),
    ),
  );
});

export type SchoolCard = {
  slug: string;
  name: string;
  kind: WorkspaceKind;
  // Where its students sign in, and the hop that takes this person there signed in (§8.10).
  host: string;
  href: string;
  // M20b (Q8): null where the school has no courses.
  courses: string[] | null;
  more: number;
};

// M19 T7b (§7.5, J7, J12): the schools a person studies at (the Student role, or a test a link let them into), the one
// used last first, at most 100 (an account's memberships), each with its first three courses and how many more.
// `onlyStudies`: they work in none, so the main site has nothing else for them.
export async function listMySchools(): Promise<{ schools: SchoolCard[]; onlyStudies: boolean }> {
  const viewer = await requireViewer('account');
  const mine = await workspacesOf(viewer.id);
  const studied = mine.filter((w) => w.learns || !w.listed);
  const onlyStudies = mine.every((w) => !w.listed);
  if (studied.length === 0) return { schools: [], onlyStudies };
  await db();
  const found = await acrossWorkspaces(() =>
    Enrollment.aggregate<{ _id: Types.ObjectId; titles: string[]; count: number }>([
      {
        $match: {
          studentId: new Types.ObjectId(viewer.id),
          status: 'active',
          workspaceId: { $in: studied.filter((w) => w.courses).map((w) => new Types.ObjectId(w.id)) },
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
            { $project: { title: 1 } },
          ],
          as: 'offering',
        },
      },
      { $unwind: '$offering' },
      { $sort: { _id: -1 } },
      { $group: { _id: '$workspaceId', titles: { $push: '$offering.title' }, count: { $sum: 1 } } },
      { $project: { titles: { $slice: ['$titles', 3] }, count: 1 } },
    ]),
  );
  const coursesOf = new Map(found.map((f) => [String(f._id), f]));
  return {
    onlyStudies,
    schools: studied.map((w) => {
      const courses = coursesOf.get(w.id);
      return {
        slug: w.slug,
        name: w.name,
        kind: w.kind,
        host: new URL(workspaceUrl(w.slug, '/')).host,
        href: workspaceUrl(w.slug, '/hop'),
        courses: w.courses ? (courses?.titles ?? []) : null,
        more: Math.max(0, (courses?.count ?? 0) - 3),
      };
    }),
  };
}
