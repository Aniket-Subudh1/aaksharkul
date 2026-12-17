import 'server-only';
import type { ClientSession } from 'mongoose';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import type { Holds } from '@/lib/domain/membership';
import { Assessment } from '@/lib/models/assessment';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { LiveSession } from '@/lib/models/live-session';
import { Offering } from '@/lib/models/offering';
import { Project } from '@/lib/models/project';

// M19 T8 (WSP-15, J5): what is a person's by name in this workspace, and passing it on when they leave or are suspended.
// A run, a test and a meeting name several people; a catalogue course, a question and a project name one.

const toCome = { kind: 'meeting' as const, status: { $in: ['scheduled' as const, 'live' as const] } };

// What someone else has to take over, as their modal says it and `putInPlace` moves it.
export async function whatTheyHold(memberId: string): Promise<Holds> {
  await requireViewer('members.manage');
  await db();
  const [runs, courses, tests, questions, meetings] = await Promise.all([
    Offering.countDocuments({ $or: [{ facultyIds: memberId }, { assistantIds: memberId }] }),
    Course.countDocuments({ coordinatorId: memberId }),
    Assessment.countDocuments({ ownerIds: memberId }),
    BankItem.countDocuments({ ownerId: memberId }),
    LiveSession.countDocuments({ ...toCome, 'meeting.hostIds': memberId }),
  ]);
  return { runs, courses, tests, questions, meetings };
}

// Suspending: the new person is added beside them, so restoring them takes nothing back. What names one person waits.
export async function addBeside(memberId: string, heirId: string, session: ClientSession): Promise<void> {
  await Offering.updateMany(
    { facultyIds: memberId },
    { $addToSet: { facultyIds: heirId }, $pull: { assistantIds: heirId } },
    { session },
  );
  // Whoever teaches a run already is never its assistant too.
  await Offering.updateMany(
    { assistantIds: memberId, facultyIds: { $ne: heirId } },
    { $addToSet: { assistantIds: heirId } },
    { session },
  );
  await Assessment.updateMany({ ownerIds: memberId }, { $addToSet: { ownerIds: heirId } }, { session });
  await LiveSession.updateMany(
    { ...toCome, 'meeting.hostIds': memberId },
    { $addToSet: { 'meeting.hostIds': heirId }, $pull: { 'meeting.memberIds': heirId } },
    { session },
  );
}

// Removing: the new person stands exactly where they stood (a meeting's first host runs it), or, where they were there
// already, stays as they are while the person who leaves is taken out.
export async function putInPlace(memberId: string, heirId: string, session: ClientSession): Promise<void> {
  const at = { session, arrayFilters: [{ leaver: memberId }] };
  const taught = await Offering.find({ facultyIds: memberId }, { _id: 1 }, { session }).lean();
  await Project.updateMany(
    { offeringId: { $in: taught.map((o) => o._id) }, guideId: memberId },
    { $set: { guideId: heirId } },
    { session },
  );
  await Offering.updateMany(
    { facultyIds: { $eq: memberId, $ne: heirId } },
    { $set: { 'facultyIds.$[leaver]': heirId }, $pull: { assistantIds: heirId } },
    at,
  );
  await Offering.updateMany(
    { assistantIds: { $eq: memberId, $ne: heirId }, facultyIds: { $ne: heirId } },
    { $set: { 'assistantIds.$[leaver]': heirId } },
    at,
  );
  await Course.updateMany({ coordinatorId: memberId }, { $set: { coordinatorId: heirId } }, { session });
  await Assessment.updateMany(
    { ownerIds: { $eq: memberId, $ne: heirId } },
    { $set: { 'ownerIds.$[leaver]': heirId } },
    at,
  );
  await BankItem.updateMany({ ownerId: memberId }, { $set: { ownerId: heirId } }, { session });
  await LiveSession.updateMany(
    { ...toCome, 'meeting.hostIds': { $eq: memberId, $ne: heirId } },
    { $set: { 'meeting.hostIds.$[leaver]': heirId }, $pull: { 'meeting.memberIds': heirId } },
    at,
  );
}

// Someone removed is named nowhere any more: where the new person was already there, and as a guest of the meetings to
// come.
export async function takeOut(memberId: string, session: ClientSession): Promise<void> {
  await Offering.updateMany({ facultyIds: memberId }, { $pull: { facultyIds: memberId } }, { session });
  await Offering.updateMany({ assistantIds: memberId }, { $pull: { assistantIds: memberId } }, { session });
  await Assessment.updateMany({ ownerIds: memberId }, { $pull: { ownerIds: memberId } }, { session });
  for (const list of ['meeting.hostIds', 'meeting.memberIds']) {
    await LiveSession.updateMany({ ...toCome, [list]: memberId }, { $pull: { [list]: memberId } }, { session });
  }
}
