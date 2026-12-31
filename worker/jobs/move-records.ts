import mongoose, { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { recordsMovedEmail, type School } from '@/lib/domain/email-templates';
import { maskEmail } from '@/lib/domain/test-links';
import { workspaceUrl } from '@/lib/auth/address';
import { log } from '@/lib/log';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { PERSON_FIELDS, type PersonField } from '@/lib/models/person-fields';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestStats } from '@/lib/models/test-stats';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, queueInternalMarks, queueTestStats } from '@/lib/queue';
import type { MoveRecordsJob } from '@/lib/schemas/jobs';
import type { MOVE_KEEPS } from '@/lib/schemas/workspace';
import { workspaceInScope } from '@/lib/tenancy';
import '@/lib/models/assessment';
import '@/lib/models/attendance';
import '@/lib/models/commit';
import '@/lib/models/end-sem-mark';
import '@/lib/models/engagement-daily';
import '@/lib/models/grade-sheet';
import '@/lib/models/internal-mark';
import '@/lib/models/lesson-progress';
import '@/lib/models/live-session';
import '@/lib/models/notification';
import '@/lib/models/order';
import '@/lib/models/poll-answer';
import '@/lib/models/project';
import '@/lib/models/project-review';
import '@/lib/models/project-task';
import '@/lib/models/review';
import '@/lib/models/rubric-mark';
import '@/lib/models/survey-response';

// `compute/moveRecords` (M19 T8, WSP-17, §8.11): everything in this workspace that names a student goes to the account
// of their new e-mail. Each field is one transaction with its row in `moved.steps`, so a job that stops goes on from
// where it was and never does one twice. Nothing is deleted: where both have a record of the same thing, `keep` says
// which stays with the new account, and the other stays with the old one.

type Move = { from: Types.ObjectId; to: Types.ObjectId; keep: (typeof MOVE_KEEPS)[number]; session: ClientSession };
type Counts = { moved: number; clashes: number };
type Row = { _id: Types.ObjectId } & Record<string, unknown>;

// Who a record names is no change to the record: its `updatedAt` stays, and a file made from it stays current.
const quiet = (session: ClientSession) => ({ session, timestamps: false });

async function moveOwn(step: PersonField & { shape: 'own' }, { from, to, keep, session }: Move): Promise<Counts> {
  const model = mongoose.model<Row>(step.model);
  const { field, thing } = step;
  const give = async (filter: QueryFilter<Row>, whom: Types.ObjectId) =>
    (await model.updateMany(filter, { $set: { [field]: whom } }, quiet(session))).modifiedCount;
  const first = thing.at(0);
  if (first === undefined) return { moved: await give({ [field]: from }, to), clashes: 0 };

  const keys = Object.fromEntries(thing.map((name) => [name, 1 as const]));
  const keyOf = (row: Row) => thing.map((name) => String(row[name])).join('|');
  const mine = await model.find({ [field]: from }, keys, { session }).lean<Row[]>();
  const theirs = await model
    .find({ [field]: to, [first]: { $in: mine.map((row) => row[first]) } }, keys, { session })
    .lean<Row[]>();
  const has = new Set(theirs.map(keyOf));
  const had = new Set(mine.map(keyOf));
  const ids = (rows: Row[], clash: boolean, others: Set<string>) => ({
    _id: { $in: rows.filter((row) => others.has(keyOf(row)) === clash).map((row) => row._id) },
  });
  const clashes = [...had].filter((k) => has.has(k)).length;
  let moved = await give(ids(mine, false, has), to);
  if (clashes > 0 && keep === 'old') {
    // Swapped by way of nobody, as the unique index allows neither to hold both.
    const nobody = new Types.ObjectId();
    const [old, own] = [ids(mine, true, has), ids(theirs, true, had)];
    await give(own, nobody);
    moved += await give(old, to);
    await give(own, from);
  }
  return { moved, clashes };
}

// Lists of accounts, and of rows that name one each. `near` keeps the search to what the two could be in.
async function moveListed(
  step: PersonField & { shape: 'ids' | 'rows' | 'idsInRows' },
  near: QueryFilter<Row>,
  { from, to, keep, session }: Move,
): Promise<Counts> {
  const model = mongoose.model<Row>(step.model);
  const { field } = step;
  const cut = field.lastIndexOf('.');
  if (step.shape === 'idsInRows') {
    // M20b: a row that names both loses the old account; then every other mention of the old one is the new one.
    const [rows, leaf] = [field.slice(0, cut), field.slice(cut + 1)];
    const named = { $and: [near, { [field]: from }] };
    const merged = await model.updateMany(
      named,
      { $pull: { [`${rows}.$[both].${leaf}`]: from } },
      { ...quiet(session), arrayFilters: [{ $and: [{ [`both.${leaf}`]: from }, { [`both.${leaf}`]: to }] }] },
    );
    const moved = await model.updateMany(
      named,
      { $set: { [`${rows}.$[].${leaf}.$[old]`]: to } },
      { ...quiet(session), arrayFilters: [{ old: from }] },
    );
    return { moved: merged.modifiedCount + moved.modifiedCount, clashes: 0 };
  }
  const at = (who: string) =>
    step.shape === 'ids' ? `${field}.$[${who}]` : `${field.slice(0, cut)}.$[${who}].${field.slice(cut + 1)}`;
  const is = (who: string, id: Types.ObjectId) => ({
    [step.shape === 'ids' ? who : `${who}.${field.slice(cut + 1)}`]: id,
  });
  const only = await model.updateMany(
    { $and: [near, { [field]: { $eq: from, $ne: to } }] },
    { $set: { [at('old')]: to } },
    { ...quiet(session), arrayFilters: [is('old', from)] },
  );
  const both = { $and: [near, { [field]: { $all: [from, to] } }] };
  if (step.shape === 'ids') {
    const merged = await model.updateMany(both, { $pull: { [field]: from } }, quiet(session));
    return { moved: only.modifiedCount + merged.modifiedCount, clashes: 0 };
  }
  if (keep === 'new') return { moved: only.modifiedCount, clashes: await model.countDocuments(both, { session }) };
  const swapped = await model.updateMany(
    both,
    { $set: { [at('old')]: to, [at('own')]: from } },
    { ...quiet(session), arrayFilters: [is('old', from), is('own', to)] },
  );
  return { moved: only.modifiedCount + swapped.modifiedCount, clashes: swapped.modifiedCount };
}

// Someone enrolled on either account goes on being enrolled, and the old one leaves the class lists.
async function settleEnrolments({ from, to, session }: Move): Promise<void> {
  const left = await Enrollment.find({ studentId: from, status: 'active' }, { offeringId: 1 }, { session }).lean();
  if (left.length === 0) return;
  await Enrollment.updateMany(
    { studentId: to, offeringId: { $in: left.map((e) => e.offeringId) } },
    { $set: { status: 'active' } },
    { session },
  );
  await Enrollment.updateMany({ _id: { $in: left.map((e) => e._id) } }, { $set: { status: 'dropped' } }, { session });
}

export async function moveRecords({ membershipId }: MoveRecordsJob, now: Date): Promise<void> {
  const old = await Membership.findById(membershipId, { userId: 1, name: 1, email: 1, moved: 1 }).lean();
  // Queued just before the move commits; tried again until it has.
  if (!old?.moved) throw new Error(`no move to make for membership ${membershipId}`);
  if (old.moved.finishedAt) return;
  const { to, keep } = old.moved;
  const from = old.userId;
  const people = { $in: [from, to] };
  const done = new Set(old.moved.steps.map((s) => s.field));
  for (const step of PERSON_FIELDS) {
    const name = `${step.model}.${step.field}`;
    if (done.has(name)) continue;
    await mongoose.connection.transaction(async (session) => {
      const move: Move = { from, to, keep, session };
      let counts: Counts;
      if (step.shape === 'own') counts = await moveOwn(step, move);
      else {
        const [offerings, tests] = await Promise.all([
          Enrollment.find({ studentId: people }, { offeringId: 1 }).lean(),
          TestGrant.find({ userId: people }, { assessmentId: 1 }).lean(),
        ]);
        const inCourse = { offeringId: { $in: offerings.map((e) => e.offeringId) } };
        const near: QueryFilter<Row> =
          step.model === 'Assessment'
            ? { $or: [inCourse, { _id: { $in: tests.map((t) => t.assessmentId) } }, { 'chances.userIds': people }] }
            : step.model === 'LiveSession'
              ? { $or: [inCourse, { 'meeting.memberIds': people }] }
              : inCourse;
        counts = await moveListed(step, near, move);
      }
      if (step.model === 'Enrollment') await settleEnrolments(move);
      await Membership.updateOne(
        { _id: membershipId, 'moved.steps.field': { $ne: name } },
        { $push: { 'moved.steps': { field: name, ...counts } } },
        { session },
      );
    });
  }

  // Ranks and internal marks follow whoever the hand-ins name now.
  const [assessmentIds, offeringIds] = await Promise.all([
    Submission.distinct('assessmentId', { studentId: people }),
    Enrollment.distinct('offeringId', { studentId: people }),
  ]);
  for (const { _id } of await TestStats.find({ _id: { $in: assessmentIds } }, { _id: 1 }).lean()) {
    await queueTestStats(String(_id));
  }
  const credit = { _id: { $in: offeringIds }, category: 'ugc', status: 'active', lockedAt: null } as const;
  for (const { _id } of await Offering.find(credit, { _id: 1 }).lean()) await queueInternalMarks(String(_id));

  const finished = await mongoose.connection.transaction(async (session) => {
    const ended = await Membership.findOneAndUpdate(
      { _id: membershipId, 'moved.finishedAt': null },
      { $set: { 'moved.finishedAt': now } },
      { session, returnDocument: 'after', projection: { moved: 1 } },
    ).lean();
    if (!ended?.moved) return null;
    const steps = ended.moved.steps.filter((s) => (s.moved ?? 0) > 0 || (s.clashes ?? 0) > 0);
    await writeAudit(
      {
        actorId: String(to),
        action: 'member.moved',
        entity: 'user',
        entityId: String(to),
        before: { user: String(from) },
        after: {
          keep,
          records: Object.fromEntries(steps.map((s) => [(s.field ?? '').replaceAll('.', ' '), s.moved])),
          clashes: Object.fromEntries(
            steps.flatMap((s) => (s.clashes ? [[(s.field ?? '').replaceAll('.', ' '), s.clashes]] : [])),
          ),
        },
      },
      session,
    );
    return ended.moved;
  });
  if (!finished) return;
  await tellBoth(old, to);
  log.info('records moved', { membershipId, steps: finished.steps.length });
}

async function tellBoth(old: { name: string; email?: string | null }, to: Types.ObjectId): Promise<void> {
  const [workspace, account] = await Promise.all([
    Workspace.findById(await workspaceInScope(), { name: 1, kind: 1, slug: 1, domain: 1, modules: 1 }).lean(),
    User.findById(to, { email: 1, name: 1 }).lean(),
  ]);
  if (!workspace || !account?.email) return;
  const school: School = { name: workspace.name, kind: workspace.kind, ownName: workspace.modules.includes('site') };
  const link = workspaceUrl(workspace, '/login');
  const mails = [recordsMovedEmail({ to: account.email, name: account.name, school, link, movedTo: null })];
  if (old.email && old.email !== account.email) {
    mails.push(recordsMovedEmail({ to: old.email, name: old.name, school, link, movedTo: maskEmail(account.email) }));
  }
  for (const [i, mail] of mails.entries()) {
    await mailQueue().add('send', mail, { jobId: `mail-moved-${to}-${i}-${Math.floor(Date.now() / 60_000)}` });
  }
}
