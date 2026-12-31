import 'server-only';
import { isValidObjectId, Types } from 'mongoose';
import { requirePlatform } from '@/lib/auth/session';
import { handStanding } from '@/lib/data/hand-limit';
import { runningOrders } from '@/lib/data/orders';
import { db } from '@/lib/db';
import { daysAgo, streakOfDays, weekOf } from '@/lib/domain/activity';
import { platformProblems, type QueueReading } from '@/lib/domain/health';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { failuresLately } from '@/lib/failures';
import { ActivityDay } from '@/lib/models/activity-day';
import { Complaint } from '@/lib/models/complaint';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Membership } from '@/lib/models/membership';
import { PlatformDay } from '@/lib/models/platform-day';
import { SiteDomain } from '@/lib/models/site-domain';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { NO_ID } from '@/lib/models/tenant';
import { Upload } from '@/lib/models/upload';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, mediaQueue, syncQueue, workerReports } from '@/lib/queue';
import { pageSize } from '@/lib/schemas/common';
import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';
import { SITE_LIMITS, type AddonFilter, type DomainStatus } from '@/lib/schemas/sites';
import type { WORKSPACE_STATUSES } from '@/lib/schemas/workspace';
import { acrossWorkspaces, jobWorkspace, withWorkspace } from '@/lib/tenancy';

// M19 T9 (WSP-09, J8, 02 §9.5): what the superadmin's console reads, over every workspace.

type Status = (typeof WORKSPACE_STATUSES)[number];

export type WorkspaceRow = {
  id: string;
  name: string;
  slug: string;
  kind: WorkspaceKind;
  status: Status;
  members: number;
  courses: number;
  createdAt: Date;
  // M25 (SIT-01): when its Owner asked for the own-domain add-on, until it is turned on; and its last paid day.
  addon: { askedAt: Date | null; paidUntil: Date | null };
  // People who learned there, today and in each of the last 12 weeks (a sum of each day's), oldest first.
  learnersToday: number;
  trend: number[];
};

// How many people (those let in only by a test's link left out) and courses each workspace has: a page's at a time.
async function countsOf(ids: Types.ObjectId[]) {
  const each = { $group: { _id: '$workspaceId', n: { $sum: 1 } } };
  type Count = { _id: Types.ObjectId; n: number };
  const [members, courses] = await acrossWorkspaces(() =>
    Promise.all([
      Membership.aggregate<Count>([{ $match: { workspaceId: { $in: ids }, candidate: false } }, each]),
      Offering.aggregate<Count>([{ $match: { workspaceId: { $in: ids } } }, each]),
    ]),
  );
  const by = (counts: Count[]) => new Map(counts.map((c) => [String(c._id), c.n]));
  return { members: by(members), courses: by(courses) };
}

// M22b (VID-14): what lesson videos take in storage, in the workspace in scope or across them all: the files as they were
// sent, and the pieces that are watched. Naming the workspace, any of them, is what lets both use their index.
async function videoBytes(): Promise<number> {
  const any = { workspaceId: { $gt: NO_ID } };
  const sum = (field: string) => ({ $group: { _id: null, bytes: { $sum: field } } });
  const sums = await Promise.all([
    Upload.aggregate<{ bytes: number }>([{ $match: { ...any, wholeAt: { $gt: new Date(0) } } }, sum('$size')]),
    VideoPackage.aggregate<{ bytes: number }>([{ $match: any }, sum('$bytes')]),
  ]);
  return sums.flat().reduce((total, { bytes }) => total + bytes, 0);
}

const WEEKS = 12;

// Each workspace's learners from its daily summary: today's, and the sum of each day's in each of the last 12 weeks.
async function trendsOf(ids: Types.ObjectId[], today: string) {
  const from = daysAgo(weekOf(today), 7 * (WEEKS - 1));
  const rows = await acrossWorkspaces(() =>
    ActivityDay.find(
      { workspaceId: { $in: ids }, day: { $gte: from } },
      { workspaceId: 1, day: 1, learners: 1 },
    ).lean(),
  );
  const out = new Map<string, { today: number; trend: number[] }>();
  for (const row of rows) {
    const key = String(row.workspaceId);
    const entry = out.get(key) ?? { today: 0, trend: Array<number>(WEEKS).fill(0) };
    const week = Math.floor((Date.parse(row.day) - Date.parse(from)) / (7 * 86_400_000));
    if (entry.trend[week] !== undefined) entry.trend[week] += row.learners;
    if (row.day === today) entry.today = row.learners;
    out.set(key, entry);
  }
  return out;
}

// The console's list by the add-on: the workspaces that asked for it, the longest wait first; or those that have it
// and whose last paid day is over or within thirty days, the nearest first. Each reads its own index.
function byAddon(addon: AddonFilter, today: Date) {
  if (addon === 'asked') return { query: { siteRequestedAt: { $gt: new Date(0) } }, sort: 'siteRequestedAt' };
  const until = new Date(today.getTime() + SITE_LIMITS.endingDays * 86_400_000);
  return { query: { sitePaidUntil: { $lte: until }, modules: 'site' as const }, sort: 'sitePaidUntil' };
}

// Newest first; a word is looked for in names and addresses.
export async function listWorkspaces(filter: {
  q?: string;
  kind?: WorkspaceKind;
  status?: Status;
  addon?: AddonFilter;
  page: number;
}): Promise<{ rows: WorkspaceRow[]; total: number }> {
  await requirePlatform();
  await db();
  const q = filter.q?.trim();
  const addon = filter.addon ? byAddon(filter.addon, istDateToDate(istDayKey(new Date()))) : null;
  const query = {
    ...(q ? { $or: [{ $text: { $search: q } }, { slug: q.toLowerCase() }] } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...addon?.query,
  };
  const [docs, total] = await Promise.all([
    Workspace.find(query, { name: 1, slug: 1, kind: 1, status: 1, createdAt: 1, siteRequestedAt: 1, sitePaidUntil: 1 })
      .sort(addon?.sort ?? { _id: -1 })
      .skip((filter.page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Workspace.countDocuments(query),
  ]);
  const ids = docs.map((w) => w._id);
  const [{ members, courses }, trends] = await Promise.all([countsOf(ids), trendsOf(ids, istDayKey(new Date()))]);
  return {
    rows: docs.map((w) => ({
      learnersToday: trends.get(String(w._id))?.today ?? 0,
      trend: trends.get(String(w._id))?.trend ?? Array<number>(WEEKS).fill(0),
      id: String(w._id),
      name: w.name,
      slug: w.slug,
      kind: w.kind,
      status: w.status,
      members: members.get(String(w._id)) ?? 0,
      courses: courses.get(String(w._id)) ?? 0,
      createdAt: w.createdAt,
      addon: { askedAt: w.siteRequestedAt ?? null, paidUntil: w.sitePaidUntil ?? null },
    })),
    total,
  };
}

export type WorkspaceDetail = WorkspaceRow & {
  modules: ModuleKey[];
  joinedThisWeek: number;
  learnedThisWeek: number;
  // Learners each day over the last 12 weeks, oldest first; the day-by-day calendar's days, with its shade; the streak.
  daily: { day: string; learners: number }[];
  days: Record<string, number>;
  busiest: number;
  streak: { current: number; best: number };
  suspendedReason: string | null;
  owner: { name: string; email: string | null };
  transfer: { to: string; reason: string; askedAt: Date; readyAt: Date } | null;
  // M21 (STO-19): how many of its students count as added by hand, of how many that are free; null: no limit.
  hand: { used: number; limit: number } | null;
  // M21 (STO-17): what its students paid for and still hold, which suspending may give back: the orders of the last
  // six months (5,000 at most are counted) with their sum, and how many older ones a person would look at.
  paid: { orders: number; amount: number; older: number };
  // M22b (VID-14): what its lesson videos take in storage.
  videoBytes: number;
  // M25 (SIT-02): its own domain, and how that stands.
  ownDomain: { host: string; status: DomainStatus } | null;
};

// One workspace, for its window (`/platform/workspaces?workspace=<id>`). Null when there is none.
export async function getWorkspace(id: string): Promise<WorkspaceDetail | null> {
  await requirePlatform();
  if (!isValidObjectId(id)) return null;
  await db();
  const w = await Workspace.findById(id).lean();
  if (!w) return null;
  const today = istDayKey(new Date());
  const monday = Types.ObjectId.createFromTime(istDateToDate(weekOf(today)).getTime() / 1000);
  const [{ members, courses }, people, trends, year, week, hand, running, videos, domain] = await Promise.all([
    countsOf([w._id]),
    User.find({ _id: { $in: [w.ownerId, w.transfer?.toUserId ?? w.ownerId] } }, { name: 1, email: 1 }).lean(),
    trendsOf([w._id], today),
    withWorkspace(id, () =>
      ActivityDay.find({ day: { $gte: daysAgo(today, 7 * 35) } }, { day: 1, learners: 1 }).lean(),
    ),
    withWorkspace(id, () =>
      Promise.all([
        Membership.countDocuments({ candidate: false, _id: { $gte: monday } }),
        EngagementDaily.aggregate<{ n: number }>([
          { $match: { day: { $gte: weekOf(today) } } },
          { $group: { _id: '$studentId' } },
          { $count: 'n' },
        ]),
      ]),
    ),
    withWorkspace(id, () => handStanding()),
    withWorkspace(id, () => runningOrders(new Date(), 5_000)),
    withWorkspace(id, videoBytes),
    withWorkspace(id, () => SiteDomain.findOne({}, { host: 1, status: 1 }).lean()),
  ]);
  const byDay = new Map(year.map((r) => [r.day, r.learners]));
  const busiest = Math.max(0, ...byDay.values());
  const daily = Array.from({ length: 7 * WEEKS }, (_, i) => {
    const day = daysAgo(today, 7 * WEEKS - 1 - i);
    return { day, learners: byDay.get(day) ?? 0 };
  });
  const who = (userId: Types.ObjectId) => people.find((p) => p._id.equals(userId));
  const owner = who(w.ownerId);
  return {
    id,
    name: w.name,
    slug: w.slug,
    kind: w.kind,
    status: w.status,
    members: members.get(id) ?? 0,
    courses: courses.get(id) ?? 0,
    createdAt: w.createdAt,
    addon: { askedAt: w.siteRequestedAt ?? null, paidUntil: w.sitePaidUntil ?? null },
    ownDomain: domain && { host: domain.host, status: domain.status },
    modules: w.modules,
    learnersToday: trends.get(id)?.today ?? 0,
    trend: trends.get(id)?.trend ?? Array<number>(WEEKS).fill(0),
    joinedThisWeek: week[0],
    learnedThisWeek: week[1][0]?.n ?? 0,
    daily,
    days: Object.fromEntries(byDay),
    busiest,
    streak: streakOfDays(new Set([...byDay].flatMap(([day, n]) => (n > 0 ? [day] : []))), today),
    suspendedReason: w.status === 'suspended' ? (w.suspendedReason ?? null) : null,
    owner: { name: owner?.name ?? 'An account that is gone', email: owner?.email ?? null },
    hand,
    paid: { orders: running.orders.length, amount: running.amount, older: running.older },
    videoBytes: videos,
    transfer: w.transfer
      ? {
          to: who(w.transfer.toUserId)?.name ?? 'An account that is gone',
          reason: w.transfer.reason,
          askedAt: w.transfer.askedAt,
          readyAt: w.transfer.readyAt,
        }
      : null,
  };
}

export const QUEUE_NAMES = ['mail', 'compute', 'media', 'sync'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];
export const queueOf = (name: QueueName) =>
  ({ mail: mailQueue, media: mediaQueue, sync: syncQueue, compute: computeQueue })[name]();

export type QueueHealth = {
  queues: { name: QueueName; waiting: number; running: number; failed: number }[];
  failed: {
    queue: QueueName;
    id: string;
    name: string;
    workspace: string | null;
    reason: string;
    attempts: number;
    at: Date | null;
  }[];
};

const HOUR_MS = 60 * 60_000;

async function readQueue(name: QueueName, now: Date): Promise<QueueReading> {
  const queue = queueOf(name);
  const [running, waiting, [last], failed] = await Promise.all([
    queue.getActiveCount(),
    // The first of each: those with a priority wait in a list of their own.
    queue.getJobs(['waiting', 'prioritized'], 0, 0, true),
    queue.getCompleted(0, 0),
    queue.getFailed(0, 20),
  ]);
  const added = waiting.map((job) => job.timestamp);
  return {
    name,
    running,
    waitingSince: added.length > 0 ? new Date(Math.min(...added)) : null,
    lastDone: last?.finishedOn ? new Date(last.finishedOn) : null,
    failedLately: failed.filter((job) => (job.finishedOn ?? 0) > now.getTime() - HOUR_MS).length,
  };
}

// M26 (LCH-03): what is wrong with the platform now, one line each. It asks for nobody: the route that answers the
// monitor has its key, and the page its superadmin. What it says names no workspace and no person.
export async function readProblems(now: Date): Promise<string[]> {
  await db();
  const [queues, errors, stuckOrders, complaint, workers] = await Promise.all([
    Promise.all(QUEUE_NAMES.map((name) => readQueue(name, now))),
    failuresLately(),
    acrossWorkspaces(() =>
      Order.countDocuments({
        $or: [
          { status: 'paid', problem: 'amount' },
          { status: 'refunding', problem: 'refund' },
        ],
        updatedAt: { $lt: new Date(now.getTime() - HOUR_MS) },
      }),
    ),
    Complaint.findOne({ status: 'open' }, { resolveBy: 1 }).sort({ resolveBy: 1 }).lean(),
    workerReports(),
  ]);
  return platformProblems(now, {
    queues,
    errors,
    stuckOrders,
    complaintBy: complaint?.resolveBy ?? null,
    workers,
  });
}

// The background work of the whole platform, and each queue's latest twenty jobs that ran out of tries.
export async function queueHealth(): Promise<QueueHealth> {
  await requirePlatform();
  const read = await Promise.all(
    QUEUE_NAMES.map(async (name) => {
      const [counts, jobs] = await Promise.all([
        queueOf(name).getJobCounts('waiting', 'prioritized', 'delayed', 'active', 'failed'),
        queueOf(name).getFailed(0, 19),
      ]);
      const of = (state: string) => counts[state] ?? 0;
      return {
        name,
        waiting: of('waiting') + of('prioritized') + of('delayed'),
        running: of('active'),
        failed: of('failed'),
        jobs,
      };
    }),
  );
  await db();
  const ids = read.flatMap(({ jobs }) => jobs.flatMap((job) => (job ? (jobWorkspace(job.data) ?? []) : [])));
  const names = new Map(
    (await Workspace.find({ _id: { $in: ids } }, { name: 1 }).lean()).map((w) => [String(w._id), w.name]),
  );
  return {
    queues: read.map(({ name, waiting, running, failed }) => ({ name, waiting, running, failed })),
    failed: read.flatMap(({ name: queue, jobs }) =>
      jobs.flatMap((job) =>
        job?.id
          ? {
              queue,
              id: job.id,
              name: job.name,
              workspace: names.get(jobWorkspace(job.data) ?? '') ?? null,
              reason: (job.failedReason ?? '').slice(0, 200),
              attempts: job.attemptsMade,
              at: job.finishedOn ? new Date(job.finishedOn) : null,
            }
          : [],
      ),
    ),
  };
}

// M22b (VID-14): what the lesson videos of all workspaces take in storage.
export async function allVideoBytes(): Promise<number> {
  await requirePlatform();
  await db();
  return acrossWorkspaces(videoBytes);
}

export type PlatformOverview = {
  workspaces: { total: number; newThisMonth: number; weekly: number[] };
  accounts: { total: number; newThisWeek: number; growth: number[]; weeks: string[] };
  learnersToday: number;
  activeToday: number;
  members: Record<WorkspaceKind, number> & { workspaces: Record<WorkspaceKind, number> };
  // Learners on each day of the last year, and the busiest day's count, which the calendar's shades are scaled to.
  days: Record<string, number>;
  busiest: number;
  streak: { current: number; best: number };
  bestDay: { day: string; learners: number } | null;
  failed: { count: number; lastAt: Date | null };
};

const startOf = (day: string) => Types.ObjectId.createFromTime(istDateToDate(day).getTime() / 1000);

// J8's overview: the platform at a glance, from counts that stay cheap at any size (accounts by the range of their ids,
// learning from the daily summary).
export async function getPlatformOverview(): Promise<PlatformOverview> {
  await requirePlatform();
  await db();
  const today = istDayKey(new Date());
  const weeks = Array.from({ length: WEEKS }, (_, i) => daysAgo(weekOf(today), 7 * (WEEKS - 1 - i)));
  const between = (from: string, to?: string) => ({ _id: { $gte: startOf(from), ...(to && { $lt: startOf(to) }) } });
  const [workspaceTotal, accountTotal, workspaceWeeks, accountWeeks, days, kinds, health] = await Promise.all([
    Workspace.countDocuments({}),
    User.estimatedDocumentCount(),
    Promise.all(weeks.map((w, i) => Workspace.countDocuments(between(w, weeks[i + 1])))),
    Promise.all(weeks.map((w, i) => User.countDocuments(between(w, weeks[i + 1])))),
    PlatformDay.find({ _id: { $gte: daysAgo(today, 7 * 52) } }).lean(),
    Workspace.aggregate<{ _id: WorkspaceKind; n: number }>([{ $group: { _id: '$kind', n: { $sum: 1 } } }]),
    Promise.all(
      QUEUE_NAMES.map(async (name) => ({
        count: await queueOf(name).getFailedCount(),
        last: await queueOf(name).getFailed(0, 0),
      })),
    ),
  ]);
  const newer = (list: number[], i: number) => list.slice(i + 1).reduce((a, b) => a + b, 0);
  const byDay = new Map(days.map((d) => [d._id, d.learners]));
  const busiest = Math.max(0, ...byDay.values());
  const best = days.reduce<{ day: string; learners: number } | null>(
    (top, d) => (d.learners > (top?.learners ?? 0) ? { day: d._id, learners: d.learners } : top),
    null,
  );
  const todays = days.find((d) => d._id === today);
  const lastAt = Math.max(0, ...health.flatMap((q) => q.last.map((job) => job?.finishedOn ?? 0)));
  const kindCount = (k: WorkspaceKind) => kinds.find((x) => x._id === k)?.n ?? 0;
  return {
    workspaces: {
      total: workspaceTotal,
      newThisMonth: workspaceWeeks.slice(-4).reduce((a, b) => a + b, 0),
      weekly: workspaceWeeks.map((_, i) => workspaceTotal - newer(workspaceWeeks, i)),
    },
    accounts: {
      total: accountTotal,
      newThisWeek: accountWeeks[accountWeeks.length - 1] ?? 0,
      growth: accountWeeks.map((_, i) => Math.max(0, accountTotal - newer(accountWeeks, i))),
      weeks,
    },
    learnersToday: todays?.learners ?? 0,
    activeToday: todays?.workspaces ?? 0,
    members: {
      individual: todays?.members?.individual ?? 0,
      institute: todays?.members?.institute ?? 0,
      university: todays?.members?.university ?? 0,
      workspaces: {
        individual: kindCount('individual'),
        institute: kindCount('institute'),
        university: kindCount('university'),
      },
    },
    days: Object.fromEntries(byDay),
    busiest,
    streak: streakOfDays(new Set(days.flatMap((d) => (d.learners > 0 ? [d._id] : []))), today),
    bestDay: best,
    failed: { count: health.reduce((a, q) => a + q.count, 0), lastAt: lastAt > 0 ? new Date(lastAt) : null },
  };
}
