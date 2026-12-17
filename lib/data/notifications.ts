import 'server-only';
import { cache } from 'react';
import { requireViewer } from '@/lib/auth/session';
import { workspacesOf } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Notification, type NotificationKind } from '@/lib/models/notification';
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
};

async function mine(reach: Reach) {
  const viewer = await requireViewer('member');
  const everywhere = reach === 'everywhere' && !viewer.learner;
  // M19b (EDG-10): here alone needs no list of the person's workspaces; the session has already checked this one.
  const here = viewer.workspace ? [viewer.workspace] : [];
  const workspaces: readonly { id: string; slug: string; name: string }[] = everywhere
    ? await workspacesOf(viewer.id)
    : here;
  await db();
  return { viewer, workspaces, filter: { userId: viewer.id, workspaceId: { $in: workspaces.map((w) => w.id) } } };
}

export async function listMyNotifications(
  page: number,
  reach: Reach = 'everywhere',
): Promise<{ rows: NotificationRow[]; total: number }> {
  const { viewer, workspaces, filter } = await mine(reach);
  const [docs, total] = await acrossWorkspaces(() =>
    Promise.all([
      Notification.find(filter, { kind: 1, title: 1, href: 1, createdAt: 1, readAt: 1, workspaceId: 1 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean(),
      Notification.countDocuments(filter),
    ]),
  );
  const elsewhere = new Map(workspaces.filter((w) => w.id !== viewer.workspace?.id).map((w) => [w.id, w]));
  return {
    rows: docs.map((doc) => {
      const workspace = elsewhere.get(String(doc.workspaceId));
      return {
        id: String(doc._id),
        kind: doc.kind,
        title: doc.title,
        href: doc.href,
        createdAt: doc.createdAt,
        read: Boolean(doc.readAt),
        workspace: workspace ? { slug: workspace.slug, name: workspace.name } : null,
      };
    }),
    total,
  };
}

// Once per request: the app layout's bell and Home both read it.
export const unreadCount = cache(async (reach: Reach = 'everywhere'): Promise<number> => {
  const { filter } = await mine(reach);
  return acrossWorkspaces(() => Notification.countDocuments({ ...filter, readAt: null }));
});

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
