import 'server-only';
import mongoose, { type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import type { Viewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { User } from '@/lib/models/user';
import { mailQueue } from '@/lib/queue';
import { tally } from '@/lib/rate-limit';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// M19 (J3), moved here in M20 because a course adds students by e-mail too: people added to a workspace by e-mail, the
// day's limit on them, and the e-mails that tell them. Never reached by the worker (the limit reads the request).
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const INVITE_CHUNK = 500;
// M19 §11: invitations carry a name a stranger chose, so a workspace sends a limited number a day.
const INVITES_A_DAY: Record<WorkspaceKind, number> = { individual: 100, institute: 10_000, university: 10_000 };
// An account each, with no e-mail to check them by.
const IDS_A_DAY: Record<WorkspaceKind, number> = { individual: 500, institute: 10_000, university: 10_000 };

function workspaceOf(viewer: Viewer) {
  if (!viewer.workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  return viewer.workspace;
}

// Counts the day's new people of this workspace, invited by e-mail or given an ID; a list that goes over is refused
// whole and not counted.
export async function countNew(viewer: Viewer, how: 'invite-ws' | 'ids-ws', people: number): Promise<void> {
  if (people === 0) return;
  const { id, kind } = workspaceOf(viewer);
  const most = (how === 'invite-ws' ? INVITES_A_DAY : IDS_A_DAY)[kind];
  if ((await tally(how, id, DAY, people)) <= most) return;
  await tally(how, id, DAY, -people);
  const does = how === 'invite-ws' ? 'invite' : 'give IDs to';
  throw new AppError(
    'RATE_LIMITED',
    `A workspace can ${does} ${most.toLocaleString('en-IN')} people a day. Add fewer, or go on tomorrow.`,
  );
}

// The e-mails go out through the worker, 500 people a job, naming who added them: an invitation to someone new, "you
// were added" to someone who has an account.
export async function enqueueInvitations(userIds: string[], invitedBy: string): Promise<void> {
  const bucket = Math.floor(Date.now() / MINUTE);
  for (let i = 0; i < userIds.length; i += INVITE_CHUNK) {
    const chunk = userIds.slice(i, i + INVITE_CHUNK);
    await mailQueue().add(
      'fanout',
      { kind: 'invitation', userIds: chunk, invitedBy },
      { jobId: `invitation-${chunk[0]}-${bucket}` },
    );
  }
}

export type AddedPeople = {
  // Given a membership now, with an account they had or one made for them (`invited`).
  added: Types.ObjectId[];
  invited: Types.ObjectId[];
  // Members already, left as they were.
  already: Types.ObjectId[];
};

// People into this workspace with one role, and each of them told. Callers check the role and the viewer's right to
// give it; the day's limit of new people is counted before anything is written.
export async function addMembersByEmail(
  viewer: Viewer,
  emails: readonly string[],
  roleId: Types.ObjectId,
): Promise<AddedPeople> {
  await db();
  const [accounts, members] = await Promise.all([
    User.find({ email: { $in: emails } }, { email: 1, name: 1 }).lean(),
    Membership.find({ email: { $in: emails } }, { email: 1, userId: 1 }).lean(),
  ]);
  const memberOf = new Map(members.map((m) => [m.email, m.userId]));
  const adding = emails.filter((email) => !memberOf.has(email));
  await countNew(viewer, 'invite-ws', adding.length);
  const known = new Map(accounts.map((a) => [a.email, a]));
  const people = await mongoose.connection.transaction(async (session) => {
    const made: { id: Types.ObjectId; name: string; email: string; invited: boolean }[] = [];
    for (const email of adding) {
      const account = known.get(email);
      // Someone new gives their name when they accept; until then the list shows what comes before the @.
      const name = account?.name ?? email.slice(0, email.indexOf('@'));
      const id = account?._id ?? (await User.create([{ name, email, status: 'invited' }], { session }))[0]?._id;
      if (!id) throw new AppError('INTERNAL', 'An account could not be made. Try again.');
      made.push({ id, name, email, invited: !account });
    }
    await Membership.insertMany(
      made.map(({ id, name, email }) => ({ userId: id, name, email, roleIds: [roleId], addedBy: viewer.id })),
      { session },
    );
    for (const { id } of made) {
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'member.add',
          entity: 'user',
          entityId: String(id),
          after: { roleIds: [String(roleId)] },
        },
        session,
      );
    }
    return made;
  });
  await enqueueInvitations(
    people.map((p) => String(p.id)),
    viewer.id,
  );
  return {
    added: people.map((p) => p.id),
    invited: people.filter((p) => p.invited).map((p) => p.id),
    already: [...memberOf.values()],
  };
}
