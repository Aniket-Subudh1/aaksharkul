import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rollUpPlatformDay, rollUpWorkspaceDay } from '@/lib/data/activity';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { daysAgo } from '@/lib/domain/activity';
import { istDayKey } from '@/lib/domain/time';
import { ActivityDay } from '@/lib/models/activity-day';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { PlatformDay } from '@/lib/models/platform-day';
import { mailQueue } from '@/lib/queue';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';
import { makeUser, newId } from '../factories';

// M19 T9 (the new look): the daily summaries the charts read.

const now = new Date();
const today = istDayKey(now);
const expiresAt = new Date(Date.now() + 86_400_000);

beforeAll(async () => {
  await db();
  await Promise.all([ActivityDay, PlatformDay, EngagementDaily].map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await mailQueue().close();
});

async function school(kind: 'individual' | 'university', name: string) {
  const owner = await makeUser({ presets: ['owner'] });
  const { id } = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name, kind);
  return id;
}
// A student's row in a course on a day; two courses on one day still make one learner.
const learned = (studentId = newId(), day = today, offeringId = newId()) =>
  EngagementDaily.create({ offeringId, studentId, day, videoSec: 60, expiresAt });

describe('a workspace’s day', () => {
  it('counts each person once a day, fills its year the first time, and runs again without counting twice', async () => {
    const id = await school('individual', 'Counting school');
    await withWorkspace(id, async () => {
      const [ravi, asha] = [newId(), newId()];
      await learned(ravi);
      await learned(ravi);
      await learned(asha);
      await learned(ravi, daysAgo(today, 1));
      await learned(asha, daysAgo(today, 40));
      await learned(asha, daysAgo(today, 400));
      await rollUpWorkspaceDay(now);
      await rollUpWorkspaceDay(now);
      const rows = await ActivityDay.find({}, { _id: 0, day: 1, learners: 1, members: 1, kind: 1 })
        .sort({ day: 1 })
        .lean();
      expect(rows).toEqual([
        { day: daysAgo(today, 40), learners: 1 },
        { day: daysAgo(today, 1), learners: 1 },
        { day: today, learners: 2, members: 1, kind: 'individual' },
      ]);
      // Later runs look at yesterday and today only.
      await learned(newId(), daysAgo(today, 40));
      await learned(newId());
      await rollUpWorkspaceDay(now);
      expect((await ActivityDay.findOne({ day: daysAgo(today, 40) }).lean())?.learners).toBe(1);
      expect((await ActivityDay.findOne({ day: today }).lean())?.learners).toBe(3);
    });
  });
});

describe('the platform’s day', () => {
  it('adds up the workspaces, with today’s members by kind', async () => {
    await acrossWorkspaces(() => Promise.all([ActivityDay.deleteMany({}), PlatformDay.deleteMany({})]));
    const [one, two] = [await school('individual', 'First'), await school('university', 'Second')];
    await withWorkspace(one, async () => {
      await learned();
      await learned(newId(), daysAgo(today, 3));
      await rollUpWorkspaceDay(now);
    });
    await withWorkspace(two, async () => {
      await learned();
      await learned();
      await rollUpWorkspaceDay(now);
    });
    await rollUpPlatformDay(now);
    expect(await PlatformDay.findById(today).lean()).toEqual({
      _id: today,
      learners: 3,
      workspaces: 2,
      members: { individual: 1, institute: 0, university: 1 },
    });
    expect(await PlatformDay.findById(daysAgo(today, 3)).lean()).toEqual({
      _id: daysAgo(today, 3),
      learners: 1,
      workspaces: 1,
    });
  });
});
