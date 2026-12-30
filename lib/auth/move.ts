import 'server-only';
import { sealData, unsealData } from 'iron-session';
import mongoose, { type Types } from 'mongoose';
import { z } from 'zod';
import { writeAudit } from '@/lib/audit';
import { workspaceUrl } from '@/lib/auth/address';
import type { School as Place } from '@/lib/auth/host';
import { presetRoles } from '@/lib/data/members';
import { db, isDuplicateKey } from '@/lib/db';
import { emailChangedEmail, moveEmail } from '@/lib/domain/email-templates';
import { accessOf } from '@/lib/domain/membership';
import { maskEmail } from '@/lib/domain/test-links';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { Membership } from '@/lib/models/membership';
import { Submission } from '@/lib/models/submission';
import { User } from '@/lib/models/user';
import { CODE_FIRST, mailQueue, queueMoveRecords } from '@/lib/queue';
import { objectId } from '@/lib/schemas/common';
import { MOVE_KEEPS } from '@/lib/schemas/workspace';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M19 T8 (WSP-17, §8.11): a student who lost their mailbox, or whose e-mail was mistyped, moves to another. The
// workspace asks; nothing happens until the link sent to the new address is confirmed at the workspace's address.

const DAY_SEC = 24 * 60 * 60;

type School = Pick<Place, 'id' | 'slug' | 'name' | 'kind'>;

// The link names the membership, not the account, and works while it is the last one sent: an address mistyped once is
// shut out by asking again with the right one.
const MoveData = z.object({
  purpose: z.literal('move'),
  membershipId: objectId,
  email: z.email(),
  keep: z.enum(MOVE_KEEPS),
});
type MoveData = z.infer<typeof MoveData>;

const FIELDS = {
  userId: 1,
  name: 1,
  email: 1,
  roleIds: 1,
  status: 1,
  endsAt: 1,
  moveTo: 1,
  moved: 1,
  rollNo: 1,
  employeeId: 1,
  departmentId: 1,
  programId: 1,
  intakeId: 1,
  section: 1,
  apaarId: 1,
  loginId: 1,
} as const;
type Member = { userId: Types.ObjectId; roleIds: Types.ObjectId[]; status: string; endsAt?: Date | null };

const refuse = (message: string) => new AppError('CONFLICT', message);

// What must hold when the move is asked for and again when it is confirmed. Answers the account the e-mail has, if any.
async function checkMove(member: Member, email: string) {
  const student = await presetRoles('student');
  const onlyStudies = (roleIds: Types.ObjectId[]) => roleIds.every((id) => student.some((s) => s.equals(id)));
  if (member.roleIds.length === 0 || !onlyStudies(member.roleIds)) {
    throw refuse('Only a student is moved by the school. They change their own e-mail in Profile.');
  }
  if (accessOf(member, new Date()) !== 'active')
    throw refuse('This person has no access here now. Restore them first.');
  const account = await User.findOne({ email }, { name: 1, status: 1 }).lean();
  if (account?._id.equals(member.userId)) throw refuse('This is their e-mail already.');
  if (account?.status === 'disabled') throw refuse('This e-mail cannot be used. Choose another.');
  const there = account && (await Membership.findOne({ userId: account._id }, FIELDS).lean());
  if (there && !onlyStudies(there.roleIds))
    throw refuse(`${there.name} has this e-mail, and does more here than study.`);
  if (there && !there.moved && there.status !== 'active') {
    throw refuse(`${there.name} has this e-mail and is suspended here. Restore them first.`);
  }
  const people = account ? [member.userId, account._id] : [member.userId];
  if (await Membership.exists({ 'moved.to': { $in: people }, 'moved.finishedAt': null })) {
    throw refuse('Records are still being moved for this student. Try again in a few minutes.');
  }
  return account && { ...account, there };
}

// For the action, after its own check of who may ask.
export async function askMove(
  school: School,
  by: string,
  memberId: string,
  { email, keep }: { email: string; keep?: MoveData['keep'] },
): Promise<void> {
  const member = await Membership.findOne({ userId: memberId }, FIELDS).lean();
  if (!member) throw new AppError('NOT_FOUND', 'This person is not in this workspace.');
  const account = await checkMove(member, email).catch((error: unknown) => {
    // Said beside the field, which is what to change.
    if (error instanceof AppError && error.code === 'CONFLICT') {
      throw new AppError('VALIDATION', 'Please correct the highlighted fields.', { email: [error.message] });
    }
    throw error;
  });
  if (!keep && account && (await Submission.exists({ studentId: account._id }))) {
    throw new AppError('VALIDATION', `${account.name} has this e-mail and has results here too.`, {
      keep: ['Choose which result stays.'],
    });
  }
  const data: MoveData = { purpose: 'move', membershipId: String(member._id), email, keep: keep ?? 'new' };
  const token = await sealData(data, { password: env().SESSION_PASSWORD, ttl: 7 * DAY_SEC });
  await mongoose.connection.transaction(async (session) => {
    await Membership.updateOne({ _id: member._id }, { $set: { moveTo: email } }, { session });
    await writeAudit(
      {
        actorId: by,
        action: 'member.move_asked',
        entity: 'user',
        entityId: memberId,
        after: { email, keep: data.keep },
      },
      session,
    );
  });
  const link = workspaceUrl(school.slug, `/move?token=${encodeURIComponent(token)}`);
  await mailQueue().add('send', moveEmail({ to: email, name: member.name, school, link }), {
    jobId: `mail-move-${String(member._id)}-${Date.now()}`,
    ...CODE_FIRST,
  });
}

async function readMove(school: School, token: string) {
  let data: MoveData;
  try {
    data = MoveData.parse(await unsealData(token, { password: env().SESSION_PASSWORD }));
  } catch (error) {
    log.debug('move link rejected', { error });
    return null;
  }
  await db();
  const member = await withWorkspace(school.id, () => Membership.findById(data.membershipId, FIELDS).lean());
  return member?.moveTo === data.email ? { member, email: data.email, keep: data.keep } : null;
}

// The page the link opens: whose records, and to which e-mail. Null once used, replaced by a newer link, or expired.
export async function pendingMove(school: School, token: string): Promise<{ name: string; email: string } | null> {
  const move = await readMove(school, token);
  return move && { name: move.member.name, email: move.email };
}

// Whoever can read the new address confirms. Nearly always the account only changes its e-mail. When it has a password
// or another school, which stay with whoever has them, or when the new e-mail is an account already, the membership
// passes to the new e-mail's account now and the job moves the records.
export async function confirmMove(school: School, token: string): Promise<{ later: boolean; email: string }> {
  const move = await readMove(school, token);
  if (!move) throw new AppError('CLOSED', `This link no longer works. Ask ${school.name} for a new one.`);
  const { member, email, keep } = move;
  const from = member.userId;
  return withWorkspace(school.id, async () => {
    const account = await checkMove(member, email);
    const people = account ? [from, account._id] : [from];
    if (
      await Submission.exists({ studentId: { $in: people }, status: 'in_progress', deadlineAt: { $gt: new Date() } })
    ) {
      throw refuse('Hand in the test you are taking first, then open this link again.');
    }
    const [old, places] = await Promise.all([
      User.findById(from, { passwordHash: 1 }).lean(),
      acrossWorkspaces(() => Membership.countDocuments({ userId: from })),
    ]);
    const simple = !account && !old?.passwordHash && places === 1;
    try {
      await mongoose.connection.transaction(async (session) => {
        if (simple) {
          await User.updateOne({ _id: from }, { $set: { email }, $inc: { sessionVersion: 1 } }, { session });
          await Membership.updateOne({ _id: member._id }, { $set: { email }, $unset: { moveTo: 1 } }, { session });
          await writeAudit(
            {
              actorId: String(from),
              action: 'member.moved',
              entity: 'user',
              entityId: String(from),
              before: { email: member.email },
              after: { email },
            },
            session,
          );
          return;
        }
        const name = account?.name ?? member.name;
        const to = account?._id ?? (await User.create([{ name, email, status: 'active' }], { session }))[0]?._id;
        if (!to) throw new AppError('INTERNAL', 'The account could not be made. Try again.');
        if (account?.status === 'invited')
          await User.updateOne({ _id: to }, { $set: { status: 'active' } }, { session });
        const pin = await Membership.findById(member._id, { pinHash: 1 }, { session }).lean();
        await Membership.updateOne(
          { _id: member._id },
          {
            $set: { status: 'suspended', moved: { to, email: maskEmail(email), keep, at: new Date(), steps: [] } },
            $unset: { moveTo: 1, loginId: 1, pinHash: 1, rollNo: 1, employeeId: 1, apaarId: 1 },
          },
          { session },
        );
        // The workspace's details go with them; what the old membership lacks, the new one keeps.
        const { rollNo, employeeId, departmentId, programId, intakeId, section, apaarId, loginId } = member;
        const details = {
          rollNo,
          employeeId,
          departmentId,
          programId,
          intakeId,
          section,
          apaarId,
          loginId,
          pinHash: pin?.pinHash,
        };
        const kept = Object.fromEntries(Object.entries(details).filter(([, value]) => value != null));
        const roleIds = member.roleIds;
        await Membership.updateOne(
          { userId: to },
          {
            $set: { ...kept, name, email, roleIds, candidate: false, status: 'active' },
            $unset: { moved: 1, moveTo: 1, endsAt: 1 },
            $setOnInsert: { addedBy: from },
          },
          { upsert: true, session },
        );
        // Records that came to the old account earlier now follow it.
        await Membership.updateMany({ 'moved.to': from }, { $set: { 'moved.to': to } }, { session });
        await queueMoveRecords(String(member._id));
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw refuse('This e-mail was used meanwhile. Open the link again.');
    }
    if (simple && member.email) {
      const link = workspaceUrl(school.slug, '/login');
      await mailQueue().add(
        'send',
        emailChangedEmail({ to: member.email, name: member.name, newEmail: email, school, link }),
        { jobId: `mail-move-told-${String(member._id)}-${Date.now()}`, ...CODE_FIRST },
      );
    }
    return { later: !simple, email };
  });
}
