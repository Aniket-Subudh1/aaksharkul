import 'server-only';
import type { ClientSession, Types, UpdateQuery } from 'mongoose';
import { db } from '@/lib/db';
import { effectiveModules } from '@/lib/domain/modules';
import { enrolmentLimit, joinState, runPhase, WHOLE_CLASS_MODULES, type JoinState } from '@/lib/domain/runs';
import { istDayKey } from '@/lib/domain/time';
import { wordsFor } from '@/lib/domain/words';
import { AppError } from '@/lib/errors';
import { Enrollment, type EnrollmentDoc } from '@/lib/models/enrollment';
import { Offering } from '@/lib/models/offering';
import { Workspace } from '@/lib/models/workspace';
import { MODULE_NAMES, type ModuleKey, type WorkspaceKind } from '@/lib/schemas/modules';
import { workspaceInScope } from '@/lib/tenancy';

// M23 (INS-01, INS-02): the one way into a run of a course, from its teacher, a file, the join link, a sale or the
// worker, so its limit and its last day hold everywhere. Every function runs inside the workspace and reads no session.

type Id = string | Types.ObjectId;

// Marks that are locked freeze who is in the class.
export async function assertUnlocked(offeringId: Id): Promise<void> {
  const offering = await Offering.findById(offeringId, { lockedAt: 1 }).lean();
  if (!offering) throw new AppError('NOT_FOUND', 'Course offering not found.');
  if (offering.lockedAt) {
    throw new AppError('LOCKED', 'Marks are locked for this offering, so enrollment cannot change.');
  }
}

type Asked = {
  // The accounts that would join, and how many more have no account yet.
  known: readonly Id[];
  strangers?: number;
  now: Date;
  // A teacher adding someone by hand may do so after the run's last day.
  late?: boolean;
  session?: ClientSession;
};

// Whether a run takes these people now, and how many places it has left. `fresh` is how many need a new place: someone
// with a row there already, a dropped one included, holds theirs. `word`: what a run is called in this workspace.
export type Room = { state: JoinState; fresh: number; left: number; limit: number; word: string };

export async function roomFor(
  offeringId: Id,
  { known, strangers = 0, now, late = false, session }: Asked,
): Promise<Room> {
  await db();
  const workspace = await Workspace.findById(await workspaceInScope(), { kind: 1, modules: 1 }).lean();
  // One after another: a transaction runs one read at a time.
  const run = await Offering.findById(offeringId, { startsOn: 1, endsOn: 1 }, { session }).lean();
  if (!workspace || !run) throw new AppError('NOT_FOUND', 'Course not found.');
  const ids = [...new Set(known.map(String))];
  const seated =
    ids.length === 0 ? 0 : await Enrollment.countDocuments({ offeringId, studentId: { $in: ids } }, { session });
  const fresh = ids.length - seated + strangers;
  const taken = await Enrollment.countDocuments({ offeringId }, { session });
  const limit = enrolmentLimit(effectiveModules(workspace.modules));
  const day = (date?: Date | null) => (date ? istDayKey(date) : null);
  const phase = late ? 'running' : runPhase(day(run.startsOn), day(run.endsOn), istDayKey(now));
  // The last of them finds everyone before them seated.
  const state = joinState(phase, fresh === 0 ? 0 : taken + fresh - 1, limit);
  return { state, fresh, left: Math.max(limit - taken, 0), limit, word: wordsFor(workspace.kind).run };
}

// Why a run does not take them, in the words of whoever adds students.
export const noRoom = ({ state, limit, word }: Room): AppError =>
  new AppError(
    'CONFLICT',
    state === 'ended'
      ? `This ${word} has ended.`
      : `A ${word} holds at most ${limit.toLocaleString('en-IN')} students, dropped ones included.`,
  );

// Refuses a list as a whole, before anything is written for any of them.
export async function assertRoom(offeringId: Id, asked: Asked): Promise<void> {
  const room = await roomFor(offeringId, asked);
  if (room.state !== 'open') throw noRoom(room);
}

// Below this many places left, people who join at the same moment go one after the other.
const NEARLY_FULL = 100;

// The one write that puts students into a run, or back into it: `update` says how they came. Only inside a transaction,
// and only when the run takes them all; otherwise nothing is written and the answer says why. Near the limit, and for a
// list, the run itself is written too: of two transactions that would both take the last place, the second then starts
// again and finds it taken.
export async function enrol(
  offeringId: Id,
  studentIds: readonly Id[],
  update: UpdateQuery<EnrollmentDoc>,
  session: ClientSession,
  { now, late }: Pick<Asked, 'now' | 'late'>,
): Promise<Room> {
  const room = await roomFor(offeringId, { known: studentIds, now, late, session });
  if (room.state !== 'open' || studentIds.length === 0) return room;
  if (room.fresh > 1 || (room.fresh === 1 && room.left < NEARLY_FULL)) {
    await Offering.updateOne({ _id: offeringId }, { $set: { updatedAt: now } }, { session });
  }
  await Enrollment.bulkWrite(
    studentIds.map((studentId) => ({
      updateOne: { filter: { offeringId, studentId }, update, upsert: true },
    })),
    { session },
  );
  return room;
}

const list = new Intl.ListFormat('en-IN', { type: 'conjunction' });

// Before a workspace's modules change to `after`: one that reads a whole class at once is not turned on while a run
// here holds more students than it can read.
export async function assertRunsFit(
  { kind, modules }: { kind: WorkspaceKind; modules: readonly ModuleKey[] },
  after: readonly ModuleKey[],
): Promise<void> {
  const on = effectiveModules(after);
  const most = enrolmentLimit(on);
  if (enrolmentLimit(effectiveModules(modules)) <= most) return;
  for await (const run of Offering.find({}, { title: 1 }).lean().cursor()) {
    const students = await Enrollment.countDocuments({ offeringId: run._id });
    if (students <= most) continue;
    const names = WHOLE_CLASS_MODULES.filter((key) => on.includes(key)).map((key) => MODULE_NAMES[key].name);
    throw new AppError(
      'CONFLICT',
      `${run.title} has ${students.toLocaleString('en-IN')} students. ${list.format(names)} ${names.length === 1 ? 'takes' : 'take'} at most ${most.toLocaleString('en-IN')} in a ${wordsFor(kind).run}.`,
    );
  }
}
