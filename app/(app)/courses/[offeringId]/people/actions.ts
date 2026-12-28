'use server';

import mongoose, { Types } from 'mongoose';
import { refresh } from 'next/cache';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { requireInstructor, requireKeeper } from '@/lib/auth/access';
import type { Viewer } from '@/lib/auth/session';
import { assertRoom, assertUnlocked } from '@/lib/data/enrolment';
import { assertHandRoom } from '@/lib/data/hand-limit';
import { countNew } from '@/lib/data/invitations';
import { studentsWithIds } from '@/lib/data/members';
import { listFillSources } from '@/lib/data/runs';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { inviteState } from '@/lib/domain/runs';
import { AppError } from '@/lib/errors';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { RunInvite } from '@/lib/models/run-invite';
import { User } from '@/lib/models/user';
import { queueEngagementSnapshot, queueRunInvite } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import type { RunInviteJob } from '@/lib/schemas/jobs';
import { OfferingRef } from '@/lib/schemas/marks';
import { AddStudentList, AddStudentsFromRun, RUN_INVITE, type InviteRow } from '@/lib/schemas/runs';

// M10 T3: "Work it out again" on the People tab, for whoever teaches the class and admins, once a minute per class at
// most; it queues the nightly snapshot's job now.
export const requestEngagement = action(
  { input: OfferingRef, can: 'member', module: 'engagement' },
  async ({ offeringId }, viewer) => {
    await requireInstructor(viewer, offeringId);
    await limit('engagement', offeringId, 1, 60_000);
    await queueEngagementSnapshot(offeringId, new Date(), true);
  },
);

const DAY_MS = 86_400_000;

// M23 (INS-03): students into a run in the worker, RUN_INVITE.chunk at a time. Whatever refuses a list as a whole is asked
// here, while someone waits and before anyone is written to: a run that is locked, has ended or has no place for all of
// them, the students that are free, and the day's invitations. One list at a time, as the page shows the latest.
async function start(
  viewer: Viewer,
  { offeringId, source, rows }: Pick<RunInviteJob, 'offeringId' | 'source'> & { rows: InviteRow[] },
  // The accounts in the list, how many of it have none, and how many are new to this workspace.
  { known, strangers, invited }: { known: Types.ObjectId[]; strangers: number; invited: number },
): Promise<{ people: number }> {
  const now = new Date();
  await assertUnlocked(offeringId);
  const last = await RunInvite.findOne({ offeringId }, { finishedAt: 1, updatedAt: 1 }).sort({ _id: -1 }).lean();
  if (last && inviteState(last, now) === 'running') {
    throw new AppError('CONFLICT', 'The list before this one is still being added. Try again when it is done.');
  }
  await assertRoom(offeringId, { known, strangers, now });
  await assertHandRoom(known, strangers);
  await countNew(viewer, 'invite-ws', invited);
  const inviteId = new Types.ObjectId();
  await mongoose.connection.transaction(async (session) => {
    const invite = {
      _id: inviteId,
      offeringId,
      rows: rows.length,
      chunks: Math.ceil(rows.length / RUN_INVITE.chunk),
      by: viewer.id,
      expiresAt: new Date(now.getTime() + RUN_INVITE.keepDays * DAY_MS),
    };
    await RunInvite.create([invite], { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'run.invited',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        after: { inviteId: String(inviteId), rows: rows.length, source },
      },
      session,
    );
  });
  await queueRunInvite({ inviteId: String(inviteId), offeringId, source, rows });
  refresh();
  return { people: rows.length };
}

// INS-03 (J3): up to 10,000 students by e-mail address or ID, as a spreadsheet's column holds them. An ID that is
// nobody's does not stop the list: it is one of the rows that could not be added.
export const addStudentList = action(
  { input: AddStudentList, can: 'member', module: 'courses' },
  async ({ offeringId, people }, viewer) => {
    await requireKeeper(viewer, offeringId);
    await db();
    const emails = people.map((one) => one.person).filter((person) => person.includes('@'));
    const ids = people.map((one) => one.person).filter((person) => !person.includes('@'));
    const [accounts, byId] = await Promise.all([
      User.find({ email: { $in: emails } }, { _id: 1 }).lean(),
      studentsWithIds(ids),
    ]);
    const members = await Membership.countDocuments({ userId: { $in: accounts.map((account) => account._id) } });
    return start(
      viewer,
      { offeringId, source: 'csv', rows: people },
      {
        known: [...accounts.map((account) => account._id), ...byId.values()],
        strangers: emails.length - accounts.length,
        invited: emails.length - members,
      },
    );
  },
);

// The batches to choose from there, asked for when that way of adding is opened: counting them all is not each page's.
export const batchesToAddFrom = action(
  { input: OfferingRef, can: 'member', module: 'batches' },
  async ({ offeringId }) => listFillSources(offeringId),
);

// INS-03: everyone who learns in another batch now, into this one too; they stay in the other.
export const addStudentsFromRun = action(
  { input: AddStudentsFromRun, can: 'member', module: 'batches' },
  async ({ offeringId, fromOfferingId }, viewer) => {
    const refuse = (message: string) => new AppError('VALIDATION', message, { fromOfferingId: [message] });
    if (fromOfferingId === offeringId) throw refuse('Choose another batch.');
    await requireKeeper(viewer, offeringId);
    await requireKeeper(viewer, fromOfferingId);
    await db();
    const students = await Enrollment.find({ offeringId: fromOfferingId, status: 'active' }, { studentId: 1 })
      .limit(RUN_INVITE.rows + 1)
      .lean();
    if (students.length > RUN_INVITE.rows) {
      throw refuse(
        `This batch has more than ${RUN_INVITE.rows.toLocaleString('en-IN')} students. Add them from a file.`,
      );
    }
    const members = await Membership.find(
      { userId: { $in: students.map((one) => one.studentId) }, ...activeOn(new Date()) },
      { userId: 1, name: 1 },
    ).lean();
    if (members.length === 0) throw refuse('No one learns in this batch.');
    return start(
      viewer,
      {
        offeringId,
        source: 'copy',
        rows: members.map(({ userId, name }, at) => ({ row: at + 1, person: name, userId: String(userId) })),
      },
      { known: members.map((member) => member.userId), strangers: 0, invited: 0 },
    );
  },
);
