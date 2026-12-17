import 'server-only';
import { notFound } from 'next/navigation';
import { offeringAccess } from '@/lib/auth/access';
import { workspaceUrl } from '@/lib/auth/address';
import { getViewer, requireViewer } from '@/lib/auth/session';
import { modulesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { moduleOn } from '@/lib/domain/modules';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M20 (SMP-05): a course's join link. Its token is unique on the platform, so the link finds its workspace by itself.

export type JoinLink = { url: string | null; open: boolean; draft: boolean };

// For the People tab: whoever teaches the course, or runs it (`courses.manage` in scope). No link before the first.
export async function getJoinLink(offeringId: string): Promise<JoinLink> {
  const viewer = await requireViewer('member');
  const access = await offeringAccess(viewer, offeringId);
  if (access !== 'teach' && access !== 'manage') notFound();
  await db();
  const offering = await Offering.findById(offeringId, { joinToken: 1, joinOpen: 1, status: 1 }).lean();
  if (!offering || !viewer.workspace) notFound();
  return {
    url: offering.joinToken ? workspaceUrl(viewer.workspace.slug, `/j/${offering.joinToken}`) : null,
    open: offering.joinOpen,
    draft: offering.status === 'draft',
  };
}

export type JoinState = 'open' | 'off' | 'draft' | 'full';

export type JoinLanding = {
  state: JoinState;
  offeringId: string;
  workspaceId: string;
  workspaceName: string;
  // Whether the person signed in at this workspace's address is in the course already.
  enrolled: boolean;
  course: { title: string; teachers: string[]; lessons: number; quizzes: number; coverKey: string | null };
};

// The page a join link opens, signed in or out: the course's title, teachers, steps and cover, and whether it can be
// joined now. Never who else is in it. A link that is not one, or of a workspace without courses, is not found.
export async function getJoinLanding(token: string): Promise<JoinLanding> {
  await db();
  // The one read across workspaces names the workspace only; the rest is read inside it.
  const found = await acrossWorkspaces(() => Offering.findOne({ joinToken: token }, { workspaceId: 1 }).lean());
  if (!found) notFound();
  const workspaceId = String(found.workspaceId);
  const offeringId = String(found._id);
  const [workspace, modules, viewer] = await Promise.all([
    Workspace.findOne({ _id: workspaceId, status: 'active' }, { name: 1 }).lean(),
    modulesOf(workspaceId),
    getViewer(),
  ]);
  if (!workspace || !moduleOn(modules, 'courses')) notFound();
  const here = viewer?.workspace?.id === workspaceId ? viewer : null;
  return withWorkspace(workspaceId, async () => {
    // A new link stops the old one at once: only the run's current token finds it.
    const offering = await Offering.findOne(
      { _id: offeringId, joinToken: token },
      { title: 1, status: 1, joinOpen: 1, facultyIds: 1, coverKey: 1 },
    ).lean();
    if (!offering) notFound();
    const [teachers, steps, enrolments, enrolled] = await Promise.all([
      Membership.find({ userId: { $in: offering.facultyIds } }, { name: 1 })
        .limit(10)
        .lean(),
      Lesson.aggregate<{ _id: string; n: number }>([
        { $match: { offeringId: offering._id, published: true } },
        { $group: { _id: '$kind', n: { $sum: 1 } } },
      ]),
      Enrollment.countDocuments({ offeringId }),
      here ? Enrollment.exists({ offeringId, studentId: here.id, status: 'active' }) : null,
    ]);
    const quizzes = steps.find((s) => s._id === 'quiz')?.n ?? 0;
    const state: JoinState =
      !offering.joinOpen || offering.status === 'completed'
        ? 'off'
        : offering.status === 'draft'
          ? 'draft'
          : enrolments >= MAX_ENROLLMENTS
            ? 'full'
            : 'open';
    return {
      state,
      offeringId,
      workspaceId,
      workspaceName: workspace.name,
      enrolled: Boolean(enrolled),
      course: {
        title: offering.title,
        teachers: teachers.map((t) => t.name),
        lessons: steps.reduce((n, s) => n + s.n, 0) - quizzes,
        quizzes,
        coverKey: offering.coverKey ?? null,
      },
    };
  });
}
