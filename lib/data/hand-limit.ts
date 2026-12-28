import 'server-only';
import type { Types } from 'mongoose';
import { presetRoles } from '@/lib/data/members';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { handAdded, handLimitOf, handRoom } from '@/lib/domain/store';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { NO_ID } from '@/lib/models/tenant';
import { TestGrant } from '@/lib/models/test-grant';
import { Workspace } from '@/lib/models/workspace';
import type { ENROLMENT_SOURCES } from '@/lib/schemas/store';
import { workspaceInScope } from '@/lib/tenancy';

// M21 (STO-19, D22; §10.14): up to 100 students added by hand are free, and students who buy here never count. Asked
// by every action that puts someone into a course, a test or a series without a sale, before it writes anything.
// Every function runs inside the workspace.

// What such an action writes on the enrolment it opens or opens again: how the student came in, and nothing of an
// earlier purchase, whose end would otherwise close the course to someone their teacher added.
export const byHand = (source: Exclude<(typeof ENROLMENT_SOURCES)[number], 'checkout'>) => ({
  $set: { status: 'active' as const, source },
  $unset: { orderId: '', accessUntil: '', accessNoticeAt: '' },
});

async function limitHere(): Promise<number | null> {
  const workspace = await Workspace.findById(await workspaceInScope(), { kind: 1, handLimit: 1 }).lean();
  return workspace ? handLimitOf(workspace) : 0;
}

// Whoever counts now: in a running course no sale gave them, or given a test or a series by name, an active student
// (someone a test's link let in holds no role), and with no purchase here. Read from three indexes; the first holds
// every running enrolment of the workspace, and leaves out those a sale made, so a workspace of buyers reads few.
async function counted(): Promise<string[]> {
  const [enrolled, named] = await Promise.all([
    Enrollment.distinct('studentId', { status: 'active', source: { $ne: 'checkout' } }),
    TestGrant.distinct('userId', { by: { $gt: NO_ID } }),
  ]);
  const ids = [...new Set([...enrolled, ...named].map(String))];
  if (ids.length === 0) return [];
  const [buyers, students] = await Promise.all([
    Order.distinct('learnerId', { learnerId: { $in: ids }, status: 'fulfilled' }),
    Membership.distinct('userId', {
      userId: { $in: ids },
      roleIds: { $in: await presetRoles('student') },
      ...activeOn(new Date()),
    }),
  ]);
  const [bought, student] = [new Set(buyers.map(String)), new Set(students.map(String))];
  return handAdded(ids.map((id) => ({ id, student: student.has(id), byHand: true, bought: bought.has(id) })));
}

// For whoever adds people: how many count of how many are free. Null where there is no limit.
export async function handStanding(): Promise<{ used: number; limit: number } | null> {
  await db();
  const limit = await limitHere();
  return limit === null ? null : { used: (await counted()).length, limit };
}

// Whether a list fits under what is free. `known` are the accounts being added; `strangers` how many more have no
// account yet. Those who already count, and those who bought here, take no room.
export async function handRoomFor(
  known: readonly (string | Types.ObjectId)[],
  strangers = 0,
): Promise<{ fits: boolean; room: number; used: number; limit: number | null }> {
  await db();
  const limit = await limitHere();
  if (limit === null) return { fits: true, room: 0, used: 0, limit };
  const have = new Set(await counted());
  const fresh = [...new Set(known.map(String))].filter((id) => !have.has(id));
  const buyers =
    fresh.length === 0 ? [] : await Order.distinct('learnerId', { learnerId: { $in: fresh }, status: 'fulfilled' });
  return { ...handRoom(limit, have.size, fresh.length - buyers.length + strangers), used: have.size, limit };
}

// Refuses, as a whole, a list that would take the workspace past what is free, in the words of whoever adds people.
export async function assertHandRoom(known: readonly (string | Types.ObjectId)[], strangers = 0): Promise<void> {
  const { fits, room, used, limit } = await handRoomFor(known, strangers);
  if (fits) return;
  if (room > 0) throw new AppError('CONFLICT', `You can add ${room.toLocaleString('en-IN')} more.`);
  const free = used === limit ? 'That is what is free.' : `${(limit ?? 0).toLocaleString('en-IN')} are free.`;
  throw new AppError(
    'CONFLICT',
    `You have ${used.toLocaleString('en-IN')} students who did not buy here. ${free} Students who buy here never count. Write to us to add more.`,
  );
}
