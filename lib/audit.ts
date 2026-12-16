import 'server-only';
import type { ClientSession } from 'mongoose';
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

// The entry names the workspace in scope; with none (signing in, setting a password) it belongs to the account.
export async function writeAudit(entry: AuditEntry, session?: ClientSession): Promise<void> {
  const scope = await scopeOrNull();
  const workspaceId = scope && scope !== 'across' ? scope.workspaceId : null;
  await AuditLog.create([{ ...entry, workspaceId, at: new Date() }], { session });
}
