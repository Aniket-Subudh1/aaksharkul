import 'server-only';
import mongoose, { type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import type { Viewer } from '@/lib/auth/session';
import { makeMembers } from '@/lib/data/members';
import { enqueueInvitations } from '@/lib/data/notify';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { tally } from '@/lib/rate-limit';
import type { WorkspaceKind } from '@/lib/schemas/modules';

// M19 (J3), moved here in M20 because a course adds students by e-mail too: people added to a workspace by e-mail while
// someone waits, and the day's limit on them. Never reached by the worker, which writes with `makeMembers` what an
// action has counted here.
const DAY = 24 * 60 * 60_000;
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
  const members = await Membership.find({ email: { $in: emails }, candidate: false }, { email: 1, userId: 1 }).lean();
  const memberOf = new Map(members.map((m) => [m.email, m.userId]));
  const adding = emails.filter((email) => !memberOf.has(email));
  await countNew(viewer, 'invite-ws', adding.length);
  const people = await mongoose.connection.transaction(async (session) => {
    const made = await makeMembers(
      adding.map((email) => ({ email, roleId })),
      viewer.id,
      session,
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
