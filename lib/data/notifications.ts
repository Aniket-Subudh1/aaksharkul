import 'server-only';
import { cache } from 'react';
import { requireViewer } from '@/lib/auth/session';
import { workspacesOf } from '@/lib/data/workspaces';
import { escapeRegex } from '@/lib/data/courses';
import { db } from '@/lib/db';
import { Lesson } from '@/lib/models/lesson';
import { aboutCourses } from '@/lib/domain/modules';
import {
  NOTICE_MODULES,
  Notification,
  NOTIFICATION_KINDS,
  type NotificationDoc,
  type NotificationKind,
} from '@/lib/models/notification';
import { pageSize } from '@/lib/schemas/common';
import { acrossWorkspaces } from '@/lib/tenancy';

// M19 (§7.6): on the web a person's notifications come from every workspace they are a member of. The mobile app works
// in one workspace at a time (its token's) and can open nothing of another, so it asks for `here`. T7b: so is a
// workspace's address, which shows no other workspace (LRN-03).
export type Reach = 'everywhere' | 'here';

export type NotificationRow = {
  id: string;
  kind: NotificationKind;
  title: string;
  href: string;
  createdAt: Date;
  read: boolean;
  // Set when it belongs to another workspace than the one the viewer is in: opening it goes there first.
  workspace: { slug: string; name: string } | null;
  // A video that is ready, in the workspace the viewer is in: its lesson, to publish from the notice.
  lesson?: { offeringId: string; id: string; published: boolean };
};

// M20b (Q8): the kinds about courses, not shown from a workspace that has none.
const COURSE_KINDS = NOTIFICATION_KINDS.filter((kind) => aboutCourses(NOTICE_MODULES[kind]));

async function mine(reach: Reach) {
  const viewer = await requireViewer('member');
  const everywhere = reach === 'everywhere' && !viewer.learner;
  // M19b (EDG-10): here alone needs no list of the person's workspaces; the session has already checked this one.
  const here = viewer.workspace ? [{ ...viewer.workspace, courses: viewer.workspace.modules.includes('courses') }] : [];
  const workspaces: readonly { id: string; slug: string; name: string; courses: boolean }[] = everywhere
    ? await workspacesOf(viewer.id)
    : here;
  const noCourses = workspaces.filter((w) => !w.courses).map((w) => w.id);
  await db();
  return {
    viewer,
    workspaces,
    filter: {
      userId: viewer.id,
      workspaceId: { $in: workspaces.map((w) => w.id) },
      ...(noCourses.length > 0 && { $nor: [{ workspaceId: { $in: noCourses }, kind: { $in: COURSE_KINDS } }] }),
    },
  };
}

const SHOWN = { kind: 1, title: 1, href: 1, createdAt: 1, readAt: 1, workspaceId: 1, lessonId: 1 };

async function rowsOf(
  docs: readonly (Pick<NotificationDoc, keyof typeof SHOWN> & { _id: unknown })[],
  { viewer, workspaces }: Pick<Awaited<ReturnType<typeof mine>>, 'viewer' | 'workspaces'>,
): Promise<NotificationRow[]> {
  const elsewhere = new Map(workspaces.filter((w) => w.id !== viewer.workspace?.id).map((w) => [w.id, w]));
  const videos = docs.flatMap((doc) =>
    doc.lessonId && !elsewhere.has(String(doc.workspaceId)) ? [String(doc.lessonId)] : [],
  );
  const lessons =
    videos.length > 0 ? await Lesson.find({ _id: { $in: videos } }, { offeringId: 1, published: 1 }).lean() : [];
  const lessonOf = new Map(
    lessons.map(({ _id, offeringId, published }) => [
      String(_id),
      { id: String(_id), offeringId: String(offeringId), published },
    ]),
  );
  return docs.map((doc) => {
    const workspace = elsewhere.get(String(doc.workspaceId));
    const lesson = lessonOf.get(String(doc.lessonId));
    return {
      id: String(doc._id),
      kind: doc.kind,
      title: doc.title,
      href: doc.href,
      createdAt: doc.createdAt,
      read: Boolean(doc.readAt),
      workspace: workspace ? { slug: workspace.slug, name: workspace.name } : null,
      ...(lesson && { lesson }),
    };
  });
}

export async function listMyNotifications(
  page: number,
  { q, kind }: { q?: string; kind?: NotificationKind } = {},
  reach: Reach = 'everywhere',
): Promise<{ rows: NotificationRow[]; total: number }> {
  const { filter: own, ...who } = await mine(reach);
  const filter = {
    ...own,
    ...(kind ? { kind } : {}),
    ...(q ? { title: { $regex: escapeRegex(q), $options: 'i' } } : {}),
  };
  const [docs, total] = await acrossWorkspaces(() =>
    Promise.all([
      Notification.find(filter, SHOWN)
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      Notification.countDocuments(filter),
    ]),
  );
  return { rows: await rowsOf(docs, who), total };
}

const RECENT = 8;

// The bell: the newest few and how many are unread. Once per request, as Home says the number too. Someone with fewer
// than that has them all here, so nothing more is counted.
export const listRecentNotifications = cache(async (): Promise<{ rows: NotificationRow[]; unread: number }> => {
  const { filter, ...who } = await mine('everywhere');
  const docs = await acrossWorkspaces(() =>
    Notification.find(filter, SHOWN).sort({ createdAt: -1 }).limit(RECENT).lean(),
  );
  const [rows, unread] = await Promise.all([
    rowsOf(docs, who),
    docs.length < RECENT ? docs.filter((doc) => !doc.readAt).length : unreadCount(),
  ]);
  return { rows, unread };
});

export async function unreadCount(reach: Reach = 'everywhere'): Promise<number> {
  const { filter } = await mine(reach);
  return acrossWorkspaces(() => Notification.countDocuments({ ...filter, readAt: null }));
}

// Opening one of the viewer's notifications: it becomes read, and the answer is the page it leads to, through the
// switch when that page is in another workspace. Null when it is not theirs.
export async function readNotification(id: string, reach: Reach = 'everywhere'): Promise<string | null> {
  const { viewer, workspaces, filter } = await mine(reach);
  const row = await acrossWorkspaces(() =>
    Notification.findOneAndUpdate(
      { ...filter, _id: id },
      { $min: { readAt: new Date() } },
      { projection: { href: 1, workspaceId: 1 } },
    ).lean(),
  );
  if (!row) return null;
  const workspace = workspaces.find((w) => w.id === String(row.workspaceId));
  if (!workspace || workspace.id === viewer.workspace?.id) return row.href;
  return `/switch?w=${workspace.slug}&next=${encodeURIComponent(row.href)}`;
}

export async function readAllNotifications(reach: Reach = 'everywhere'): Promise<void> {
  const { filter } = await mine(reach);
  await acrossWorkspaces(() => Notification.updateMany({ ...filter, readAt: null }, { $set: { readAt: new Date() } }));
}
