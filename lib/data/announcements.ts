import 'server-only';
import { instructs, leads, offeringAccess } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { docOf } from '@/lib/domain/rich-text';
import { Announcement } from '@/lib/models/announcement';
import { Membership } from '@/lib/models/membership';
import type { RichTextDoc } from '@/lib/schemas/common';

// M20 (SMP-06): a course's announcements, newest first, without deleted ones.

export type AnnouncementRow = {
  id: string;
  title: string;
  body: RichTextDoc | null;
  author: string;
  createdAt: Date;
  // Its author, while they still teach or assist, or whoever teaches or runs the course.
  canDelete: boolean;
};

const MOST = 10;

// For anyone who may open the course: a student only once it is published, as the course itself.
export async function listAnnouncements(
  offeringId: string,
  { page, size }: { page: number; size: number },
): Promise<{ rows: AnnouncementRow[]; total: number }> {
  const viewer = await requireViewer('member');
  const access = await offeringAccess(viewer, offeringId);
  await db();
  const take = Math.min(Math.max(size, 1), MOST);
  const filter = { offeringId, deletedAt: null };
  const docs = await Announcement.find(filter, { title: 1, body: 1, authorId: 1, createdAt: 1 })
    .sort({ createdAt: -1 })
    .skip((page - 1) * take)
    .limit(take)
    .lean();
  // Every Overview asks for the first few, and most courses have none: a first page that is not full is all of them.
  const all = page === 1 && docs.length < take;
  const [total, authors] = await Promise.all([
    all ? docs.length : Announcement.countDocuments(filter),
    docs.length > 0
      ? Membership.find({ userId: { $in: docs.map((d) => d.authorId) } }, { userId: 1, name: 1 }).lean()
      : [],
  ]);
  const nameOf = new Map(authors.map((a) => [String(a.userId), a.name]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      title: d.title,
      body: docOf(d.body),
      author: nameOf.get(String(d.authorId)) ?? 'A teacher',
      createdAt: d.createdAt,
      canDelete: leads(access) || (instructs(access) && d.authorId.equals(viewer.id)),
    })),
    total,
  };
}

// M20 (SMP-14): the workspace's notices, newest first, at most 10 a page: whoever sends notices sees all of them, anyone
// else those for everyone and those for a group they are in.
export async function listNotices({
  page,
  size,
}: {
  page: number;
  size: number;
}): Promise<{ rows: AnnouncementRow[]; total: number }> {
  const viewer = await requireViewer('member');
  await db();
  const sends = viewer.permissions.has('notices.send');
  const mine = sends
    ? null
    : ((await Membership.findOne({ userId: viewer.id }, { groupIds: 1 }).lean())?.groupIds ?? []);
  const take = Math.min(Math.max(size, 1), MOST);
  const filter = {
    offeringId: null,
    deletedAt: null,
    ...(mine && { $or: [{ groupIds: { $size: 0 } }, { groupIds: { $in: mine } }] }),
  };
  const [docs, total] = await Promise.all([
    Announcement.find(filter, { title: 1, body: 1, authorId: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .skip((page - 1) * take)
      .limit(take)
      .lean(),
    Announcement.countDocuments(filter),
  ]);
  const authors = await Membership.find(
    { userId: { $in: docs.map((d) => d.authorId) } },
    { userId: 1, name: 1 },
  ).lean();
  const nameOf = new Map(authors.map((a) => [String(a.userId), a.name]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      title: d.title,
      body: docOf(d.body),
      author: nameOf.get(String(d.authorId)) ?? 'The workspace',
      createdAt: d.createdAt,
      // A notice is never taken back: a correction is a new one.
      canDelete: false,
    })),
    total,
  };
}
