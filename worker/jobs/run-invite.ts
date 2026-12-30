import mongoose, { Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { assertUnlocked, enrol, noRoom } from '@/lib/data/enrolment';
import { assertHandRoom, byHand } from '@/lib/data/hand-limit';
import { makeMembers, presetRoles, studentsWithIds } from '@/lib/data/members';
import { enqueueInvitations, notify } from '@/lib/data/notify';
import { wordsFor } from '@/lib/domain/words';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { RunInvite } from '@/lib/models/run-invite';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { queueInternalMarks } from '@/lib/queue';
import type { RunInviteJob } from '@/lib/schemas/jobs';
import { RUN_INVITE, type InviteRow } from '@/lib/schemas/runs';
import { workspaceInScope } from '@/lib/tenancy';

const students = (n: number) => `${n.toLocaleString('en-IN')} student${n === 1 ? '' : 's'}`;

type Failure = { row: number; person: string; reason: string };
const kept = (failures: Failure[]) => ({ $each: failures, $slice: RUN_INVITE.failures });

// `compute/runInvite` (M23, INS-03; §8.7): a list of students into a run, RUN_INVITE.chunk at a time, each group in one
// transaction that also writes its number, so a job that runs again goes on where it stopped and counts nobody twice.
// What refuses a whole group by now (the run filled up or ended meanwhile, its marks were locked) is the reason of its
// rows, and the next group is still tried.
export async function runInvite(job: RunInviteJob, lastTry: boolean): Promise<void> {
  const { inviteId, offeringId, rows } = job;
  const invite = await RunInvite.findOne({ _id: inviteId, finishedAt: null }, { by: 1, done: 1 }).lean();
  const run = await Offering.findById(offeringId, { title: 1 }).lean();
  if (!invite || !run) return;
  const by = String(invite.by);
  for (let chunk = 0; chunk * RUN_INVITE.chunk < rows.length; chunk += 1) {
    if (invite.done.includes(chunk)) continue;
    const group = rows.slice(chunk * RUN_INVITE.chunk, (chunk + 1) * RUN_INVITE.chunk);
    try {
      await addGroup(job, { chunk, group, by, title: run.title });
    } catch (error) {
      if (!(error instanceof AppError)) {
        if (!lastTry) throw error;
        log.error('students not added', { inviteId, chunk, error });
      }
      const reason = error instanceof AppError ? error.message : 'Something went wrong here. Add this person again.';
      const failures = group.map(({ row, person }) => ({ row, person, reason }));
      await RunInvite.updateOne(
        { _id: inviteId, done: { $ne: chunk } },
        { $push: { done: chunk, failures: kept(failures) }, $inc: { failed: failures.length } },
      );
    }
  }
  const ended = await RunInvite.findOneAndUpdate(
    { _id: inviteId, finishedAt: null },
    { $set: { finishedAt: new Date() } },
    { returnDocument: 'after', projection: { added: 1, failed: 1 } },
  ).lean();
  if (!ended) return;
  const missed = ended.failed > 0 ? ` ${ended.failed.toLocaleString('en-IN')} could not be added.` : '';
  await notify([by], {
    kind: 'students.added',
    title: `${students(ended.added)} added to ${run.title}.${missed}`.slice(0, 160),
    href: `/courses/${offeringId}/people`,
  });
}

// One group: who each row is, why some cannot be added, and everyone else into the workspace and the run. Then each is
// told as if added by hand: an invitation or "you were added" by e-mail to who is new here, and a notice in the app.
async function addGroup(
  { inviteId, offeringId, source }: RunInviteJob,
  { chunk, group, by, title }: { chunk: number; group: InviteRow[]; by: string; title: string },
): Promise<void> {
  await assertUnlocked(offeringId);
  const now = new Date();
  const typed = group.flatMap(({ person, userId }) => (userId ? [] : [person]));
  const [accounts, byId, run, workspace, [student]] = await Promise.all([
    User.find({ email: { $in: typed.filter((person) => person.includes('@')) } }, { email: 1 }).lean(),
    studentsWithIds(typed.filter((person) => !person.includes('@'))),
    Offering.findById(offeringId, { facultyIds: 1 }).lean(),
    Workspace.findById(await workspaceInScope(), { kind: 1 }).lean(),
    presetRoles('student'),
  ]);
  if (!run || !workspace || !student) throw new AppError('NOT_FOUND', 'Course not found.');
  const byEmail = new Map(accounts.map((account) => [account.email, account._id]));
  const found = group.map((one) => ({
    ...one,
    account: one.userId ? new Types.ObjectId(one.userId) : (byEmail.get(one.person) ?? byId.get(one.person)),
  }));
  const accountIds = found.flatMap((one) => one.account ?? []);
  const [closed, members] = await Promise.all([
    User.find({ _id: { $in: accountIds }, status: 'disabled' }, { _id: 1 }).lean(),
    Membership.distinct('userId', { userId: { $in: accountIds }, candidate: false }),
  ]);
  const has = (ids: Types.ObjectId[]) => {
    const all = new Set(ids.map(String));
    return (account?: Types.ObjectId) => account !== undefined && all.has(String(account));
  };
  const [isClosed, isMember, teaches] = [has(closed.map((one) => one._id)), has(members), has(run.facultyIds)];
  // Only an e-mail address brings someone new here.
  const reasonFor = ({ userId, person, account }: (typeof found)[number]) => {
    if (isClosed(account)) return 'This account is closed.';
    if (teaches(account)) return `Teaches this ${wordsFor(workspace.kind).run}.`;
    if (isMember(account)) return null;
    if (userId) return 'Is not a student here any more.';
    return person.includes('@') ? null : 'No student here has this ID.';
  };
  const failures = found.flatMap((one) => {
    const reason = reasonFor(one);
    return reason ? [{ row: one.row, person: one.person, reason }] : [];
  });
  const taking = found.filter((one) => !reasonFor(one));
  // One person may be in the list by their e-mail address and by their ID.
  const known = [...new Map(taking.flatMap(({ account }) => (account ? [[String(account), account]] : []))).values()];
  const newHere = taking.filter((one) => !isMember(one.account)).map((one) => one.person);
  // Asked for the whole list before it was sent, and again now: others may have been added since.
  await assertHandRoom(known, taking.filter((one) => !one.account).length);

  const written = await mongoose.connection.transaction(async (session) => {
    const claimed = await RunInvite.updateOne(
      { _id: inviteId, done: { $ne: chunk } },
      { $push: { done: chunk } },
      { session },
    );
    if (claimed.modifiedCount === 0) return null;
    const made = await makeMembers(
      newHere.map((email) => ({ email, roleId: student })),
      by,
      session,
    );
    const ids = [...known.filter(isMember), ...made.map((one) => one.id)];
    const seated = await Enrollment.find(
      { offeringId, studentId: { $in: ids }, status: 'active' },
      { studentId: 1 },
      { session },
    ).lean();
    const inRun = has(seated.map((one) => one.studentId));
    const joining = ids.filter((id) => !inRun(id));
    const room = await enrol(offeringId, joining, byHand(source), session, { now });
    if (room.state !== 'open') throw noRoom(room);
    const counts = {
      added: joining.length,
      already: taking.length - joining.length,
      invited: made.filter((one) => one.invited).length,
      failed: failures.length,
    };
    await RunInvite.updateOne({ _id: inviteId }, { $inc: counts, $push: { failures: kept(failures) } }, { session });
    await writeAudit(
      {
        actorId: by,
        action: 'enrollment.changed',
        entity: 'offering',
        entityId: offeringId,
        offeringId,
        after: { ...counts, source, inviteId },
      },
      session,
    );
    return { made, joining };
  });
  if (!written || written.joining.length === 0) return;
  const { made, joining } = written;
  await enqueueInvitations(
    made.map((one) => String(one.id)),
    by,
  );
  const invited = has(made.filter((one) => one.invited).map((one) => one.id));
  await notify(joining.filter((id) => !invited(id)).map(String), {
    kind: 'course.enrolled',
    title: `You were added to ${title}`.slice(0, 160),
    href: `/courses/${offeringId}`,
  });
  await queueInternalMarks(offeringId);
  await expireTags([cacheTags.classroom(offeringId)]);
}
