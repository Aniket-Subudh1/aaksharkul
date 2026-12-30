import 'server-only';
import { randomInt } from 'node:crypto';
import mongoose, { type ClientSession } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { hashPassword } from '@/lib/auth/password';
import { presetRoles } from '@/lib/data/members';
import { db, isDuplicateKey } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { cleanLoginId, ID_LINES, loginIdAt } from '@/lib/domain/student-id';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { workspaceInScope } from '@/lib/tenancy';

// M19 (LRN-07, §8.9): IDs and PINs for people of the workspace in scope, for the sheet the teacher prints. The caller
// has checked who may give them. Someone keeps an ID of their own (typed, or one they already have); the rest take the
// next numbers (S001 …), all with one step of `lastStudentNo`. The PINs are drawn here and kept only as hashes; the
// answer is the only time they are seen.

export type GivenId = { userId: string; name: string; loginId: string; pin: string };

const drawPin = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const TAKEN = 'One of these IDs was given to someone else meanwhile. Try again.';

// An ID and a PIN for each, in order. `holders` are the accounts the IDs are for, when they are here already.
async function draw(people: { name: string; id: string | null }[], holders: string[]) {
  // The next numbers, passing over any already used by an ID typed by hand, here or before.
  const typed = new Set(people.flatMap((p) => (p.id ? [p.id] : [])));
  const given: string[] = [];
  const workspaceId = await workspaceInScope();
  for (let missing = people.filter((p) => !p.id).length; missing > 0;) {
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

  const rows = people.map(({ name, id }) => {
    const loginId = id ?? given.shift();
    if (!loginId) throw new Error('draw: fewer numbers than people without an ID');
    return { name, loginId, pin: drawPin() };
  });
  const holder = new Map<string, string>();
  for (const { name, loginId } of rows) {
    const other = holder.get(loginId);
    if (other !== undefined) throw new AppError('CONFLICT', `${other} and ${name} cannot both have the ID ${loginId}.`);
    holder.set(loginId, name);
  }
  const clash = await Membership.findOne(
    { loginId: { $in: [...holder.keys()] }, userId: { $nin: holders } },
    { name: 1, loginId: 1 },
  ).lean();
  if (clash) throw new AppError('CONFLICT', `The ID ${clash.loginId} is already ${clash.name}'s.`);
  return Promise.all(rows.map(async (row) => ({ ...row, pinHash: await hashPassword(row.pin) })));
}

// M24 (UNI-01): a batch, or one of its sections.
export type Place = { intakeId: string; section?: string };

// Who there has an ID and no PIN yet, by roll number: a file brought them in without an e-mail. The next whose slips are
// printed, and how many they are in all.
export async function waitingForSlips({ intakeId, section }: Place): Promise<{ next: string[]; total: number }> {
  await db();
  const waiting = {
    intakeId,
    ...(section && { section }),
    ...activeOn(new Date()),
    loginId: { $gt: '' },
    pinHash: { $exists: false },
  };
  const [next, total] = await Promise.all([
    Membership.find(waiting, { userId: 1 }).sort({ rollNo: 1, _id: 1 }).limit(ID_LINES).lean(),
    Membership.countDocuments(waiting),
  ]);
  return { next: next.map((member) => String(member.userId)), total };
}

// For people who are members already.
export async function giveIds(
  people: { userId: string; ownId?: string }[],
  session?: ClientSession,
): Promise<GivenId[]> {
  await db();
  const userIds = people.map((p) => p.userId);
  const members = await Membership.find({ userId: { $in: userIds } }, { userId: 1, name: 1, loginId: 1 }).lean();
  const memberOf = new Map(members.map((m) => [String(m.userId), m]));
  const wanted = people.map((p) => {
    const member = memberOf.get(p.userId);
    if (!member) throw new AppError('NOT_FOUND', 'Someone in the list is not in this workspace.');
    const id = p.ownId === undefined ? (member.loginId ?? null) : cleanLoginId(p.ownId);
    if (p.ownId !== undefined && !id) {
      throw new AppError('VALIDATION', `"${p.ownId}" cannot be an ID. Use 2 to 30 letters, digits, / . or -.`);
    }
    return { userId: p.userId, name: member.name, id };
  });
  const rows = (await draw(wanted, userIds)).map((row, i) => ({ ...row, userId: wanted[i].userId }));
  try {
    await Membership.bulkWrite(
      rows.map(({ userId, loginId, pinHash }) => ({
        updateOne: { filter: { userId }, update: { $set: { loginId, pinHash } } },
      })),
      { session },
    );
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError('CONFLICT', TAKEN);
  }
  return rows.map(({ userId, name, loginId, pin }) => ({ userId, name, loginId, pin }));
}

// J2 step 5: new students without an e-mail. Each gets an account with no password, active from the start as nothing has
// to be accepted, and is a Student here. The PINs are hashed before the transaction, which would otherwise hold its locks
// for as long as 200 of them take.
export async function makeStudents(people: { name: string; ownId?: string }[], addedBy: string): Promise<GivenId[]> {
  await db();
  const [roleIds, rows] = await Promise.all([
    presetRoles('student'),
    draw(
      people.map(({ name, ownId }) => ({ name, id: ownId ?? null })),
      [],
    ),
  ]);
  try {
    return await mongoose.connection.transaction(async (session) => {
      const accounts = await User.insertMany(
        rows.map(({ name }) => ({ name, status: 'active' })),
        { session },
      );
      const made = rows.map((row, i) => ({ ...row, userId: accounts[i]._id }));
      await Membership.insertMany(
        made.map(({ userId, name, loginId, pinHash }) => ({ userId, name, loginId, pinHash, roleIds, addedBy })),
        { session },
      );
      await writeAudit(
        {
          actorId: addedBy,
          action: 'member.ids',
          entity: 'workspace',
          entityId: await workspaceInScope(),
          after: { added: made.length },
        },
        session,
      );
      return made.map(({ userId, name, loginId, pin }) => ({ userId: String(userId), name, loginId, pin }));
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    throw new AppError('CONFLICT', TAKEN);
  }
}
