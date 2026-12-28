import 'server-only';
import { notFound } from 'next/navigation';
import { Types } from 'mongoose';
import { can } from '@/lib/auth/access';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { contactOf } from '@/lib/domain/student-id';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { GROUP_LIMITS } from '@/lib/schemas/workspace';

// M20 (SMP-15): the workspace's groups of students, for whoever may see its people.

export type GroupRow = { id: string; name: string; people: number };

// M20b: whoever makes or runs tests reads them too, to give a test or a second chance to a group. M23: someone who sees
// the people of a part of the workspace does not: a group holds people of all of it.
export async function listGroups(): Promise<GroupRow[]> {
  const viewer = await requireViewer('member');
  const tests = (['tests.create', 'tests.manage'] as const).some((p) => viewer.permissions.has(p));
  const reads = tests || can(viewer, 'members.view', {});
  if (!reads) notFound();
  await db();
  const groups = await Group.find({}, { name: 1 })
    .collation({ locale: 'en', strength: 2 })
    .sort({ name: 1 })
    .limit(GROUP_LIMITS.perWorkspace)
    .lean();
  const counts = await Membership.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { groupIds: { $in: groups.map((g) => g._id) } } },
    { $unwind: '$groupIds' },
    { $match: { groupIds: { $in: groups.map((g) => g._id) } } },
    { $group: { _id: '$groupIds', n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
  return groups.map((g) => ({ id: String(g._id), name: g.name, people: countOf.get(String(g._id)) ?? 0 }));
}

export type GroupMember = { id: string; name: string; contact: string };
const PAGE = 10;

// A group's people, ten a page, by name.
export async function listGroupMembers(
  groupId: string,
  page: number,
): Promise<{ name: string; rows: GroupMember[]; total: number }> {
  if (!can(await requireViewer('members.view'), 'members.view', {})) notFound();
  await db();
  const group = Types.ObjectId.isValid(groupId) ? await Group.findById(groupId, { name: 1 }).lean() : null;
  if (!group) notFound();
  const filter = { groupIds: group._id };
  const [rows, total] = await Promise.all([
    Membership.find(filter, { name: 1, email: 1, loginId: 1 })
      .sort({ name: 1, _id: 1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    Membership.countDocuments(filter),
  ]);
  return {
    name: group.name,
    rows: rows.map((m) => ({ id: String(m._id), name: m.name, contact: contactOf(m) })),
    total,
  };
}
