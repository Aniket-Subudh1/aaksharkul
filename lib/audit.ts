import 'server-only';
import { Types, type ClientSession } from 'mongoose';
import { AuditLog } from '@/lib/models/audit-log';
import { scopeOrNull } from '@/lib/tenancy';

export type AuditEntry = {
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  offeringId?: string;
  reason?: string;
  before?: unknown;
  after?: unknown;
};

// The entry names the workspace in scope; with none (signing in, setting a password) it belongs to the account. T9: and
// the superadmin's visit, when it is one. Answers the row's id, which such a visit is known by.
export async function writeAudit(entry: AuditEntry, session?: ClientSession): Promise<string> {
  const scope = await scopeOrNull();
  const { workspaceId = null, entryId, support } = scope && scope !== 'across' ? scope : {};
  const by = { ...(entryId && { entryId }), ...((entryId || support) && { support: true }) };
  const _id = new Types.ObjectId();
  await AuditLog.create([{ _id, ...entry, ...by, workspaceId, at: new Date() }], { session });
  return String(_id);
}
