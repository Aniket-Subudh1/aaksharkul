import 'server-only';
import type { ClientSession } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { activeOn } from '@/lib/domain/membership';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { workspaceInScope } from '@/lib/tenancy';

// M19 (J5; T9, WSP-18): the workspace in scope passes to someone active in it, by its owner's hand or by the
// superadmin's after the notice. Whoever owned it, if still there, becomes an Admin; the new owner has no last day; a
// transfer that was waiting is over either way.
export async function passOwnership(
  { from, to, by }: { from: string; to: string; by: string },
  session: ClientSession,
): Promise<void> {
  const workspaceId = await workspaceInScope();
  // One after another: a transaction takes no reads side by side.
  const owner = await Role.findOne({ preset: 'owner' }, { _id: 1 }, { session }).lean();
  const admin = await Role.findOne({ preset: 'admin' }, { _id: 1 }, { session }).lean();
  if (!owner || !admin) throw new AppError('INTERNAL', 'This workspace has no Owner or Admin role.');
  const theirs = await Membership.findOne({ userId: to, ...activeOn(new Date()) }, { roleIds: 1 }, { session }).lean();
  const mine = await Membership.findOne({ userId: from }, { roleIds: 1 }, { session }).lean();
  if (!theirs) throw new AppError('NOT_FOUND', 'Choose someone active in this workspace.');
  const others = (member: { roleIds: (typeof owner._id)[] }) =>
    member.roleIds.filter((id) => !id.equals(owner._id) && !id.equals(admin._id));
  if (mine) {
    await Membership.updateOne({ _id: mine._id }, { $set: { roleIds: [...others(mine), admin._id] } }, { session });
  }
  await Membership.updateOne(
    { _id: theirs._id },
    { $set: { roleIds: [owner._id, ...others(theirs)] }, $unset: { endsAt: 1 } },
    { session },
  );
  await Workspace.updateOne({ _id: workspaceId }, { $set: { ownerId: to }, $unset: { transfer: 1 } }, { session });
  await writeAudit(
    {
      actorId: by,
      action: 'workspace.owner',
      entity: 'workspace',
      entityId: workspaceId,
      before: { owner: from },
      after: { owner: to },
    },
    session,
  );
}
