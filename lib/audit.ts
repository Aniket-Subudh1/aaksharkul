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

// Each entry names the workspace in scope; with none (signing in, setting a password) it belongs to the account. T9: and
// the superadmin's visit, when it is one.
export async function writeAudits(entries: readonly AuditEntry[], session?: ClientSession): Promise<string[]> {
  const scope = await scopeOrNull();
  const { workspaceId = null, entryId, support } = scope && scope !== 'across' ? scope : {};
  const by = { ...(entryId && { entryId }), ...((entryId || support) && { support: true }) };
  const at = new Date();
  const rows = entries.map((entry) => ({ _id: new Types.ObjectId(), ...entry, ...by, workspaceId, at }));
  await AuditLog.insertMany(rows, { session });
  return rows.map((row) => String(row._id));
}

// One entry; answers the row's id, which the superadmin's visit is known by.
export async function writeAudit(entry: AuditEntry, session?: ClientSession): Promise<string> {
  const [id] = await writeAudits([entry], session);
  return id;
}
