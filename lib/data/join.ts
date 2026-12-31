import 'server-only';
import { notFound } from 'next/navigation';
import type { Types } from 'mongoose';
import { requireKeeper } from '@/lib/auth/access';
import { workspaceUrl } from '@/lib/auth/address';
import { getViewer, requireViewer } from '@/lib/auth/session';
import { roomFor } from '@/lib/data/enrolment';
import { modulesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { moduleOn } from '@/lib/domain/modules';
import type { JoinState as RoomState } from '@/lib/domain/runs';
import { Assessment } from '@/lib/models/assessment';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { MAX_LESSONS } from '@/lib/schemas/content';
import type { ModuleKey } from '@/lib/schemas/modules';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M20 (SMP-05): a course's join link. Its token is unique on the platform, so the link finds its workspace by itself.

// `sold`: the page that sells the course for money, where the link then leads instead of joining anyone.
export type JoinLink = { url: string | null; open: boolean; draft: boolean; sold: string | null };

// The page on sale for money that this run's course has, by its path at the workspace's address.
const paidPage = (offeringId: string, modules: readonly ModuleKey[]) =>
  moduleOn(modules, 'store')
    ? Listing.findOne({ offeringId, status: 'published', workspaceActive: true, pricing: 'paid' }, { slug: 1 }).lean()
    : null;

// For whoever fills the run: it is led, or kept (`requireKeeper`). No link before the first.
export async function getJoinLink(offeringId: string): Promise<JoinLink> {
  const viewer = await requireViewer('member');
  await requireKeeper(viewer, offeringId);
  await db();
  const [offering, page] = await Promise.all([
    Offering.findById(offeringId, { joinToken: 1, joinOpen: 1, status: 1 }).lean(),
    paidPage(offeringId, viewer.workspace?.modules ?? []),
  ]);
  if (!offering || !viewer.workspace) notFound();
  return {
    url: offering.joinToken ? workspaceUrl(viewer.workspace, `/j/${offering.joinToken}`) : null,
    open: offering.joinOpen,
    draft: offering.status === 'draft',
    sold: page && workspaceUrl(viewer.workspace, `/c/${page.slug}`),
  };
}

export type JoinState = RoomState | 'off' | 'draft';

export const JOIN_CLOSED: Record<Exclude<JoinState, 'open'>, string> = {
  off: 'This link is turned off. Ask your teacher for a new one.',
  draft: 'This course is not open yet.',
  full: 'This course is full.',
  // M23: only a batch has a last day.
  ended: 'This batch has ended. Ask your teacher for the one running now.',
};

// The steps the page names before "and N more".
const FIRST = 3;

export type JoinLanding = {
  state: JoinState;
  offeringId: string;
  workspaceId: string;
  slug: string;
  // M25: the workspace's own domain while one is connected: the link is answered there.
  domain: string | null;
  // Whether someone is signed in at this workspace, and whether they learn or teach in the course already.
  signedIn: boolean;
  enrolled: boolean;
  // M21: the course is sold for money, on this page of the address: the link leads there, and joins nobody for free.
  sold: string | null;
  course: {
    title: string;
    teachers: string[];
    lessons: number;
    quizzes: number;
    videoSec: number;
    first: { title: string; durationSec: number | null; questions: number | null }[];
  };
};

// The page a join link opens, signed in or out: the course's title, teachers and first steps, and whether it can be
// joined now. Never who else is in it. A link that is not one, or of a workspace without courses, is not found.
export async function getJoinLanding(token: string): Promise<JoinLanding> {
  await db();
  // The one read across workspaces names the workspace only; the rest is read inside it.
  const found = await acrossWorkspaces(() => Offering.findOne({ joinToken: token }, { workspaceId: 1 }).lean());
  if (!found) notFound();
  const workspaceId = String(found.workspaceId);
  const offeringId = String(found._id);
  const [workspace, modules, viewer] = await Promise.all([
    Workspace.findOne({ _id: workspaceId, status: 'active' }, { slug: 1, domain: 1 }).lean(),
    modulesOf(workspaceId),
    getViewer(),
  ]);
  if (!workspace || !moduleOn(modules, 'courses')) notFound();
  const here = viewer?.workspace?.id === workspaceId ? viewer : null;
  return withWorkspace(workspaceId, async () => {
    // A new link stops the old one at once: only the run's current token finds it.
    const offering = await Offering.findOne(
      { _id: offeringId, joinToken: token },
      { title: 1, status: 1, joinOpen: 1, facultyIds: 1, modules: 1 },
    ).lean();
    if (!offering) notFound();
    const [page, teachers, steps, room, enrolment] = await Promise.all([
      paidPage(offeringId, modules),
      Membership.find({ userId: { $in: offering.facultyIds } }, { name: 1 })
        .limit(10)
        .lean(),
      Lesson.find(
        { offeringId, published: true },
        { kind: 1, title: 1, durationSec: 1, moduleId: 1, order: 1, assessmentId: 1 },
      )
        .limit(MAX_LESSONS)
        .lean(),
      roomFor(offeringId, { known: here ? [here.id] : [], strangers: here ? 0 : 1, now: new Date() }),
      here ? Enrollment.exists({ offeringId, studentId: here.id, status: 'active' }) : null,
    ]);
    const moduleOrder = new Map(offering.modules.map((m) => [String(m._id), m.order]));
    const at = (step: (typeof steps)[number]) => moduleOrder.get(String(step.moduleId)) ?? Infinity;
    const first = steps.sort((a, b) => at(a) - at(b) || a.order - b.order).slice(0, FIRST);
    const questions = await Assessment.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { _id: { $in: first.flatMap((step) => step.assessmentId ?? []) } } },
      { $project: { n: { $add: [{ $size: '$items' }, { $sum: '$sections.draw.count' }] } } },
    ]);
    const quizzes = steps.filter((step) => step.kind === 'quiz').length;
    const state: JoinState =
      !offering.joinOpen || offering.status === 'completed'
        ? 'off'
        : offering.status === 'draft'
          ? 'draft'
          : room.state;
    return {
      state,
      offeringId,
      workspaceId,
      slug: workspace.slug,
      domain: workspace.domain ?? null,
      signedIn: here !== null,
      sold: page ? `/c/${page.slug}` : null,
      enrolled: Boolean(enrolment) || offering.facultyIds.some((id) => String(id) === here?.id),
      course: {
        title: offering.title,
        teachers: teachers.map((t) => t.name),
        lessons: steps.length - quizzes,
        quizzes,
        videoSec: steps.reduce((sum, step) => sum + (step.durationSec ?? 0), 0),
        first: first.map((step) => ({
          title: step.title,
          durationSec: step.durationSec ?? null,
          questions: questions.find((q) => step.assessmentId?.equals(q._id))?.n ?? null,
        })),
      },
    };
  });
}
