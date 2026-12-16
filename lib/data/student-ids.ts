import 'server-only';
import { randomInt } from 'node:crypto';
import { hashPassword } from '@/lib/auth/password';
import { db, isDuplicateKey } from '@/lib/db';
import { cleanLoginId, loginIdAt } from '@/lib/domain/student-id';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Workspace } from '@/lib/models/workspace';
import { workspaceInScope } from '@/lib/tenancy';

// M19 T7b (LRN-07, §8.9): IDs and PINs for people of the workspace in scope, for the sheet the teacher prints. The
// caller has checked who may give them. Someone keeps an ID of their own (typed, or one they already have); the rest
// take the next numbers (S001 …), all with one step of `lastStudentNo`. The PINs are drawn here and kept only as hashes;
// this answer is the only time they are seen.

export type GivenId = { userId: string; name: string; loginId: string; pin: string };

const drawPin = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

export async function giveIds(people: { userId: string; ownId?: string }[]): Promise<GivenId[]> {
  await db();
  const workspaceId = await workspaceInScope();
  const members = await Membership.find(
    { userId: { $in: people.map((p) => p.userId) } },
    { userId: 1, name: 1, loginId: 1 },
  ).lean();
  const memberOf = new Map(members.map((m) => [String(m.userId), m]));
  const wanted = people.map((p) => {
    const member = memberOf.get(p.userId);
    if (!member) throw new AppError('NOT_FOUND', 'Someone in the list is not in this workspace.');
    if (p.ownId === undefined) return { member, id: member.loginId ?? null };
    const id = cleanLoginId(p.ownId);
    if (!id) {
      throw new AppError('VALIDATION', `"${p.ownId}" cannot be an ID. Use 2 to 30 letters, digits, / . or -.`);
    }
    return { member, id };
  });

  // The next numbers, passing over any already used by an ID typed by hand, here or before.
  const typed = new Set(wanted.flatMap((w) => (w.id ? [w.id] : [])));
  const given: string[] = [];
  for (let missing = wanted.filter((w) => !w.id).length; missing > 0;) {
    const counter = await Workspace.findOneAndUpdate(
      { _id: workspaceId },
      { $inc: { lastStudentNo: missing } },
      { returnDocument: 'after', projection: { lastStudentNo: 1 } },
    ).lean();
    if (!counter) throw new AppError('NOT_FOUND', 'This workspace no longer exists.');
    const fresh = Array.from({ length: missing }, (_, i) => loginIdAt(counter.lastStudentNo - missing + 1 + i));
    const used = new Set(
      (await Membership.find({ loginId: { $in: fresh } }, { loginId: 1 }).lean()).map((m) => m.loginId),
    );
    const free = fresh.filter((id) => !used.has(id) && !typed.has(id));
    given.push(...free);
    missing -= free.length;
  }

  const rows = wanted.map(({ member, id }) => {
    const loginId = id ?? given.shift();
    if (!loginId) throw new Error('giveIds: fewer numbers than people without an ID');
    return { member, loginId, pin: drawPin() };
  });
  const holder = new Map<string, string>();
  for (const { member, loginId } of rows) {
    const other = holder.get(loginId);
    if (other !== undefined) {
      throw new AppError('CONFLICT', `${other} and ${member.name} cannot both have the ID ${loginId}.`);
    }
    holder.set(loginId, member.name);
  }
  const clash = await Membership.findOne(
    { loginId: { $in: [...holder.keys()] }, userId: { $nin: people.map((p) => p.userId) } },
    { name: 1, loginId: 1 },
  ).lean();
  if (clash) throw new AppError('CONFLICT', `The ID ${clash.loginId} is already ${clash.name}'s.`);

  const hashed = await Promise.all(rows.map(async (row) => ({ ...row, pinHash: await hashPassword(row.pin) })));
  try {
    await Membership.bulkWrite(
      hashed.map(({ member, loginId, pinHash }) => ({
        updateOne: { filter: { _id: member._id }, update: { $set: { loginId, pinHash } } },
      })),
    );
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError('CONFLICT', 'One of these IDs was given to someone else meanwhile. Try again.');
  }
  return rows.map(({ member, loginId, pin }) => ({ userId: String(member.userId), name: member.name, loginId, pin }));
}
