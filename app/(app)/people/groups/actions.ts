'use server';

import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { requireWhole } from '@/lib/auth/access';
import { presetRoles } from '@/lib/data/members';
import { db, isDuplicateKey } from '@/lib/db';
import { cleanLoginId } from '@/lib/domain/student-id';
import { AppError } from '@/lib/errors';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { queueTakenOut } from '@/lib/queue';
import { AddToGroupInput, GROUP_LIMITS, GroupRef, SaveGroupInput, TakeFromGroupInput } from '@/lib/schemas/workspace';

// M20 (SMP-15): groups of students, kept by whoever manages the workspace's people. A group is a list to write to and
// give tests to; it gives no permission and no access to a course.

// M23: a group holds people of the whole workspace.
const DOING = 'change its groups';
const counted = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'student' : 'students'}`;

async function groupNamed(groupId: string) {
  const group = await Group.findById(groupId, { name: 1 }).lean();
  if (!group) throw new AppError('NOT_FOUND', 'Group not found.');
  return group;
}

export const saveGroup = action({ input: SaveGroupInput, can: 'members.manage' }, async ({ groupId, name }, viewer) => {
  requireWhole(viewer, DOING);
  await db();
  const before = groupId ? await groupNamed(groupId) : null;
  if (!before && (await Group.countDocuments({})) >= GROUP_LIMITS.perWorkspace) {
    throw new AppError('CONFLICT', `A workspace has at most ${GROUP_LIMITS.perWorkspace} groups.`);
  }
  try {
    await mongoose.connection.transaction(async (session) => {
      const id = before
        ? (await Group.updateOne({ _id: before._id }, { $set: { name } }, { session }), String(before._id))
        : String((await Group.create([{ name, createdBy: viewer.id }], { session }))[0]?._id);
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'group.saved',
          entity: 'group',
          entityId: id,
          ...(before && { before: { name: before.name } }),
          after: { name },
        },
        session,
      );
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const taken = 'There is a group with this name already.';
    throw new AppError('CONFLICT', taken, { name: [taken] });
  }
  refresh();
});

// Its people stay; only the list goes.
export const deleteGroup = action({ input: GroupRef, can: 'members.manage' }, async ({ groupId }, viewer) => {
  requireWhole(viewer, DOING);
  await db();
  const group = await groupNamed(groupId);
  const people = await Membership.distinct('userId', { groupIds: group._id });
  await mongoose.connection.transaction(async (session) => {
    await Membership.updateMany({ groupIds: group._id }, { $pull: { groupIds: group._id } }, { session });
    await Group.deleteOne({ _id: group._id }, { session });
    await writeAudit(
      { actorId: viewer.id, action: 'group.deleted', entity: 'group', entityId: groupId, before: { name: group.name } },
      session,
    );
  });
  await queueTakenOut({ userIds: people.map(String) });
  refresh();
});

// Students ticked in the search, or pasted one a line as e-mails or IDs: the first line that is not a student here
// is named, and nothing changes. Nobody is in more than 20 groups.
export const addToGroup = action(
  { input: AddToGroupInput, can: 'members.manage' },
  async ({ groupId, people, 'memberIds[]': memberIds }, viewer) => {
    requireWhole(viewer, DOING);
    await db();
    const group = await groupNamed(groupId);
    const students = { $in: await presetRoles('student') };
    const typed = people.map((line) =>
      line.includes('@') ? { email: line.toLowerCase() } : { loginId: cleanLoginId(line) },
    );
    const [byLine, ticked] = await Promise.all([
      typed.length > 0
        ? Membership.find(
            {
              roleIds: students,
              $or: [
                { email: { $in: typed.flatMap((t) => ('email' in t ? [t.email] : [])) } },
                { loginId: { $in: typed.flatMap((t) => ('loginId' in t && t.loginId ? [t.loginId] : [])) } },
              ],
            },
            { email: 1, loginId: 1, name: 1, groupIds: 1 },
          ).lean()
        : [],
      memberIds.length > 0
        ? Membership.find({ _id: { $in: memberIds }, roleIds: students }, { name: 1, groupIds: 1 }).lean()
        : [],
    ]);
    const wrong = typed.findIndex((t) =>
      'email' in t
        ? !byLine.some((m) => m.email === t.email)
        : !t.loginId || !byLine.some((m) => m.loginId === t.loginId),
    );
    if (wrong >= 0) {
      const message = `Line ${wrong + 1}: '${people[wrong]}' is not a student here.`;
      throw new AppError('VALIDATION', message, { people: [message] });
    }
    if (ticked.length !== new Set(memberIds).size) {
      throw new AppError('VALIDATION', 'Choose students of this workspace.', {
        'memberIds[]': ['Choose students of this workspace.'],
      });
    }
    const chosen = [...new Map([...byLine, ...ticked].map((m) => [String(m._id), m])).values()];
    const joining = chosen.filter((m) => !m.groupIds?.some((id) => id.equals(group._id)));
    const full = joining.find((m) => (m.groupIds?.length ?? 0) >= GROUP_LIMITS.perPerson);
    if (full) throw new AppError('CONFLICT', `${full.name} is in ${GROUP_LIMITS.perPerson} groups already.`);
    if (joining.length > 0) {
      await mongoose.connection.transaction(async (session) => {
        await Membership.updateMany(
          { _id: { $in: joining.map((m) => m._id) }, groupIds: { $ne: group._id } },
          { $addToSet: { groupIds: group._id } },
          { session },
        );
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'group.people',
            entity: 'group',
            entityId: groupId,
            after: { added: joining.length },
          },
          session,
        );
      });
    }
    refresh();
    return { message: `${counted(joining.length)} added to ${group.name}.` };
  },
);

export const takeFromGroup = action(
  { input: TakeFromGroupInput, can: 'members.manage' },
  async ({ groupId, memberId }, viewer) => {
    requireWhole(viewer, DOING);
    await db();
    const group = await groupNamed(groupId);
    const taken = await mongoose.connection.transaction(async (session) => {
      const before = await Membership.findOneAndUpdate(
        { _id: memberId, groupIds: group._id },
        { $pull: { groupIds: group._id } },
        { session, projection: { userId: 1 } },
      ).lean();
      if (!before) return null;
      await writeAudit(
        { actorId: viewer.id, action: 'group.people', entity: 'group', entityId: groupId, after: { removed: 1 } },
        session,
      );
      return String(before.userId);
    });
    if (taken) await queueTakenOut({ userIds: [taken] });
    refresh();
  },
);
