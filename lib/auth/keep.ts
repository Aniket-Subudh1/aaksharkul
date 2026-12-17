import 'server-only';
import { sealData, unsealData } from 'iron-session';
import { z } from 'zod';
import { writeAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { transferStoppedEmail } from '@/lib/domain/email-templates';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { log } from '@/lib/log';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { CODE_FIRST, mailQueue } from '@/lib/queue';
import { objectId } from '@/lib/schemas/common';
import { withWorkspace } from '@/lib/tenancy';

// M19 T9 (WSP-18, J8): the owner's answer to a transfer they did not ask for: the link in their e-mail, which needs no
// sign-in, as they may have lost it. It names the one request it was sent for, so it can stop no later one.

const KeepData = z.object({ purpose: z.literal('keep'), workspaceId: objectId, askedAt: z.number().int() });
const TTL_SEC = 60 * 24 * 60 * 60;

export async function keepLink(workspaceId: string, askedAt: Date): Promise<string> {
  const data: z.infer<typeof KeepData> = { purpose: 'keep', workspaceId, askedAt: askedAt.getTime() };
  const link = new URL('/keep', env().APP_URL);
  link.searchParams.set('token', await sealData(data, { password: env().SESSION_PASSWORD, ttl: TTL_SEC }));
  return link.href;
}

async function readKeep(token: string) {
  try {
    const data = KeepData.parse(await unsealData(token, { password: env().SESSION_PASSWORD }));
    await db();
    const workspace = await Workspace.findById(data.workspaceId, { name: 1, ownerId: 1, transfer: 1 }).lean();
    return workspace?.transfer?.askedAt.getTime() === data.askedAt
      ? { ...workspace, transfer: workspace.transfer }
      : null;
  } catch (error) {
    log.debug('keep link rejected', { error });
    return null;
  }
}

// For the page: which workspace, to whom and when. Null once it was stopped, completed, or asked for again.
export async function pendingKeep(token: string): Promise<{ name: string; to: string; readyAt: Date } | null> {
  const found = await readKeep(token);
  if (!found) return null;
  const to = await User.findById(found.transfer.toUserId, { name: 1 }).lean();
  return { name: found.name, to: to?.name ?? 'someone else', readyAt: found.transfer.readyAt };
}

export async function keepWorkspace(token: string): Promise<{ name: string }> {
  const found = await readKeep(token);
  if (!found)
    throw new AppError('CLOSED', 'There is nothing to stop any more: this link was used, or the matter is over.');
  const id = String(found._id);
  const stopped = await Workspace.updateOne(
    { _id: id, 'transfer.askedAt': found.transfer.askedAt },
    { $unset: { transfer: 1 } },
  );
  if (stopped.modifiedCount === 0) throw new AppError('CLOSED', 'There is nothing to stop any more.');
  const owner = String(found.ownerId);
  await withWorkspace(id, () =>
    writeAudit({ actorId: owner, action: 'workspace.transfer_cancelled', entity: 'workspace', entityId: id }),
  );
  const asker = await User.findById(found.transfer.askedBy, { name: 1, email: 1 }).lean();
  if (asker?.email) {
    const link = new URL(`/platform/workspaces?workspace=${id}`, env().APP_URL).href;
    await mailQueue().add(
      'send',
      transferStoppedEmail({ to: asker.email, name: asker.name, workspace: found.name, link }),
      { jobId: `mail-keep-${id}-${found.transfer.askedAt.getTime()}`, ...CODE_FIRST },
    );
  }
  return { name: found.name };
}
