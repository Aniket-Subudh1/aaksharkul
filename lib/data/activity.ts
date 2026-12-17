import 'server-only';
import { daysAgo } from '@/lib/domain/activity';
import { istDayKey } from '@/lib/domain/time';
import { ActivityDay } from '@/lib/models/activity-day';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Membership } from '@/lib/models/membership';
import { PlatformDay } from '@/lib/models/platform-day';
import { Workspace } from '@/lib/models/workspace';
import { WORKSPACE_KINDS, type WorkspaceKind } from '@/lib/schemas/modules';
import { acrossWorkspaces, workspaceInScope } from '@/lib/tenancy';

// M19 T9 (the new look): the daily summaries charts read. The worker writes them, so this file imports nothing from
// next/* or the session.

const YEAR = 365;

// Learners on each of these days in the workspace in scope: distinct students with an engagement row that day.
async function learnersOn(from: string, to: string): Promise<Map<string, number>> {
  const rows = await EngagementDaily.aggregate<{ _id: string; n: number }>([
    { $match: { day: { $gte: from, $lte: to } } },
    { $group: { _id: { day: '$day', student: '$studentId' } } },
    { $group: { _id: '$_id.day', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.n]));
}

// `compute/activityDay`, every half hour in each workspace: yesterday's final count and today's so far, with today's
// members and kind; a workspace with no summary yet gets its year at once.
export async function rollUpWorkspaceDay(now: Date): Promise<void> {
  const today = istDayKey(now);
  const workspaceId = await workspaceInScope();
  const fresh = !(await ActivityDay.exists({}));
  const [counts, members, workspace] = await Promise.all([
    learnersOn(daysAgo(today, fresh ? YEAR : 1), today),
    Membership.countDocuments({ candidate: false }),
    Workspace.findById(workspaceId, { kind: 1 }).lean(),
  ]);
  const days = fresh ? [...counts.keys(), today] : [daysAgo(today, 1), today];
  await ActivityDay.bulkWrite(
    [...new Set(days)].map((day) => ({
      updateOne: {
        filter: { day },
        update: {
          $set: {
            learners: counts.get(day) ?? 0,
            ...(day === today && workspace && { members, kind: workspace.kind }),
          },
        },
        upsert: true,
      },
    })),
  );
}

// `compute/platformDay`, ten minutes after each: the workspaces' yesterday and today added up, and today's members by
// kind; the first run adds up the whole year.
export async function rollUpPlatformDay(now: Date): Promise<void> {
  const today = istDayKey(now);
  const fresh = !(await PlatformDay.exists({}));
  const from = daysAgo(today, fresh ? YEAR : 1);
  const [days, kinds] = await acrossWorkspaces(() =>
    Promise.all([
      ActivityDay.aggregate<{ _id: string; learners: number; workspaces: number }>([
        { $match: { day: { $gte: from, $lte: today } } },
        {
          $group: {
            _id: '$day',
            learners: { $sum: '$learners' },
            workspaces: { $sum: { $cond: [{ $gt: ['$learners', 0] }, 1, 0] } },
          },
        },
      ]),
      ActivityDay.aggregate<{ _id: WorkspaceKind | null; members: number }>([
        { $match: { day: today } },
        { $group: { _id: '$kind', members: { $sum: '$members' } } },
      ]),
    ]),
  );
  const members = Object.fromEntries(WORKSPACE_KINDS.map((k) => [k, kinds.find((x) => x._id === k)?.members ?? 0]));
  await PlatformDay.bulkWrite(
    days.map(({ _id, learners, workspaces }) => ({
      updateOne: {
        filter: { _id },
        update: { $set: { learners, workspaces, ...(_id === today && { members }) } },
        upsert: true,
      },
    })),
  );
}
