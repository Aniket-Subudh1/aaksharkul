import 'server-only';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { istDayKey } from '@/lib/domain/time';
import { AuditLog } from '@/lib/models/audit-log';
import { User } from '@/lib/models/user';
import { pageSize } from '@/lib/schemas/common';
import { workspaceInScope } from '@/lib/tenancy';

export type AuditRow = {
  id: string;
  at: Date;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  reason: string | null;
  before: unknown;
  after: unknown;
};

export type AuditFilters = {
  entity?: string;
  entityId?: string;
  actorEmail?: string;
  offeringId?: string;
  // Calendar days in IST (YYYY-MM-DD), both ends included.
  from?: string;
  to?: string;
};

const DAY = 24 * 60 * 60 * 1000;
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

export type AuditStats = { total: number; today: number; week: number; people: number };

// The log is platform-wide (lib/models/audit-log.ts): every read here names the viewer's workspace.
const own = async () => ({ workspaceId: await workspaceInScope() });

// The tiles above the audit log: entries in all, today and in the last seven IST days, and who made the week's.
export async function getAuditStats(): Promise<AuditStats> {
  await requireViewer('audit.view');
  await db();
  const today = istStart(istDayKey(new Date()));
  const week = new Date(today.getTime() - 6 * DAY);
  const workspace = await own();
  const [total, todayCount, weekCount, people] = await Promise.all([
    AuditLog.countDocuments(workspace),
    AuditLog.countDocuments({ ...workspace, at: { $gte: today } }),
    AuditLog.countDocuments({ ...workspace, at: { $gte: week } }),
    AuditLog.distinct('actorId', { ...workspace, at: { $gte: week } }),
  ]);
  return { total, today: todayCount, week: weekCount, people: people.length };
}

// The kinds of record the log holds, for its filter. The { workspaceId, entity, at } index serves a distinct scan.
export async function listAuditEntities(): Promise<string[]> {
  await requireViewer('audit.view');
  await db();
  const entities: string[] = await AuditLog.distinct('entity', await own());
  return entities.toSorted();
}

export async function listAudit(page: number, filters: AuditFilters): Promise<{ rows: AuditRow[]; total: number }> {
  await requireViewer('audit.view');
  await db();
  const actor = filters.actorEmail
    ? await User.findOne({ email: filters.actorEmail.toLowerCase() }, { _id: 1 }).lean()
    : null;
  const at = {
    ...(filters.from ? { $gte: istStart(filters.from) } : {}),
    ...(filters.to ? { $lt: new Date(istStart(filters.to).getTime() + DAY) } : {}),
  };
  const filter = {
    ...(await own()),
    ...(filters.entity ? { entity: filters.entity } : {}),
    ...(filters.entityId ? { entityId: filters.entityId } : {}),
    ...(filters.offeringId ? { offeringId: filters.offeringId } : {}),
    // An address nobody has can never have acted: match nothing rather than everything.
    ...(filters.actorEmail ? { actorId: actor?._id ?? null } : {}),
    ...(Object.keys(at).length > 0 ? { at } : {}),
  };
  const [docs, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ at: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);
  const actors = await User.find({ _id: { $in: docs.map((d) => d.actorId) } }, { name: 1, email: 1 }).lean();
  const names = new Map(actors.map((u) => [String(u._id), `${u.name} (${u.email})`]));
  return {
    rows: docs.map((d) => ({
      id: String(d._id),
      at: d.at,
      // M19 (Q7): whose account it was stays in the record, for the platform.
      actor: d.support ? 'Platform support' : (names.get(String(d.actorId)) ?? String(d.actorId)),
      action: d.action,
      entity: d.entity,
      entityId: String(d.entityId),
      reason: d.reason ?? null,
      before: d.before,
      after: d.after,
    })),
    total,
  };
}
