import 'server-only';
import { isValidObjectId, Types } from 'mongoose';
import { requirePlatform } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, mediaQueue, syncQueue } from '@/lib/queue';
import { pageSize } from '@/lib/schemas/common';
import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';
import type { WORKSPACE_STATUSES } from '@/lib/schemas/workspace';
import { acrossWorkspaces, jobWorkspace } from '@/lib/tenancy';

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

// Newest first; a word is looked for in names and addresses.
export async function listWorkspaces(filter: {
  q?: string;
  kind?: WorkspaceKind;
  status?: Status;
  page: number;
}): Promise<{ rows: WorkspaceRow[]; total: number }> {
  await requirePlatform();
  await db();
  const q = filter.q?.trim();
  const query = {
    ...(q ? { $or: [{ $text: { $search: q } }, { slug: q.toLowerCase() }] } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.status ? { status: filter.status } : {}),
  };
  const [docs, total] = await Promise.all([
    Workspace.find(query, { name: 1, slug: 1, kind: 1, status: 1, createdAt: 1 })
      .sort({ _id: -1 })
      .skip((filter.page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    Workspace.countDocuments(query),
  ]);
  const { members, courses } = await countsOf(docs.map((w) => w._id));
  return {
    rows: docs.map((w) => ({
      id: String(w._id),
      name: w.name,
      slug: w.slug,
      kind: w.kind,
      status: w.status,
      members: members.get(String(w._id)) ?? 0,
      courses: courses.get(String(w._id)) ?? 0,
      createdAt: w.createdAt,
    })),
    total,
  };
}

export type WorkspaceDetail = WorkspaceRow & {
  modules: ModuleKey[];
  suspendedReason: string | null;
  owner: { name: string; email: string | null };
  transfer: { to: string; reason: string; askedAt: Date; readyAt: Date } | null;
};

// One workspace, for its side panel (`/platform?workspace=<id>`). Null when there is none.
export async function getWorkspace(id: string): Promise<WorkspaceDetail | null> {
  await requirePlatform();
  if (!isValidObjectId(id)) return null;
  await db();
  const w = await Workspace.findById(id).lean();
  if (!w) return null;
  const [{ members, courses }, people] = await Promise.all([
    countsOf([w._id]),
    User.find({ _id: { $in: [w.ownerId, w.transfer?.toUserId ?? w.ownerId] } }, { name: 1, email: 1 }).lean(),
  ]);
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
    modules: w.modules,
    suspendedReason: w.status === 'suspended' ? (w.suspendedReason ?? null) : null,
    owner: { name: owner?.name ?? 'An account that is gone', email: owner?.email ?? null },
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
