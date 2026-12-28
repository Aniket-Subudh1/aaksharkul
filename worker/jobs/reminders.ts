import type { QueryFilter, Types } from 'mongoose';
import { modulesOf } from '@/lib/data/workspaces';
import { endOfDay } from '@/lib/domain/membership';
import { assessmentModule, modeOn, moduleOn } from '@/lib/domain/modules';
import { dayItems, reminderWindows, type DayClass, type DayItem, type DayTest } from '@/lib/domain/reminders';
import { assessmentPath } from '@/lib/domain/test-links';
import { istDayKey } from '@/lib/domain/time';
import { formatTime, MODE_LABEL } from '@/lib/format';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { LiveSession, type LiveSessionDoc } from '@/lib/models/live-session';
import { Offering } from '@/lib/models/offering';
import { TestSeries } from '@/lib/models/test-series';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import type { ReminderJob } from '@/lib/schemas/jobs';
import { acrossWorkspaces, withWorkspace, workspaceInScope } from '@/lib/tenancy';

// M23 (INS-06): what students are reminded of. Every five minutes, the classes about to start and the tests that opened;
// each morning, the day of every batch, by e-mail.

const DAY_MS = 86_400_000;
const CHECK_MS = 5 * 60_000;

type Due = { classes: QueryFilter<LiveSessionDoc>; tests: QueryFilter<AssessmentDoc> };
type Name = 'reminderCheck' | 'reminderDigest';

// What each looks for at `now`. Every clause of an "or" names the status, so each is read from its own index.
const DUE: Record<Name, (now: Date) => Due> = {
  reminderCheck: (now) => {
    const { classes, tests } = reminderWindows(now);
    return {
      classes: {
        kind: 'class',
        status: 'scheduled',
        scheduledStart: { $gt: classes.after, $lte: classes.upTo },
        soonNotifiedAt: null,
      },
      tests: {
        status: 'published',
        opensAt: { $gt: tests.after, $lte: tests.upTo },
        closesAt: { $gt: now },
        openNotifiedAt: null,
      },
    };
  },
  reminderDigest: (now) => {
    const today = { $gt: now, $lt: endOfDay(istDayKey(now)) };
    return {
      classes: { kind: 'class', status: 'scheduled', scheduledStart: today },
      tests: {
        $or: [
          { status: 'published', opensAt: today },
          { status: 'published', closesAt: today },
        ],
      },
    };
  },
};

// The scheduler's own run, in no workspace: the workspaces where something is due, and one job for each with what it is.
export async function findReminders(name: Name, now: Date): Promise<void> {
  const { classes, tests } = DUE[name](now);
  type Group = { _id: Types.ObjectId; ids: Types.ObjectId[] };
  const byWorkspace = { $group: { _id: '$workspaceId', ids: { $push: '$_id' } } };
  const [sessions, assessments] = await acrossWorkspaces(() =>
    Promise.all([
      LiveSession.aggregate<Group>([{ $match: classes }, byWorkspace]),
      Assessment.aggregate<Group>([{ $match: tests }, byWorkspace]),
    ]),
  );
  const idsIn = (groups: Group[], workspaceId: Types.ObjectId) =>
    groups.find((group) => group._id.equals(workspaceId))?.ids.map(String) ?? [];
  const open = await Workspace.find(
    { _id: { $in: [...sessions, ...assessments].map((group) => group._id) }, status: 'active' },
    { _id: 1 },
  ).lean();
  const run = name === 'reminderCheck' ? Math.floor(now.getTime() / CHECK_MS) : istDayKey(now);
  for (const { _id } of open) {
    await withWorkspace(String(_id), () =>
      computeQueue().add(
        name,
        { sessionIds: idsIn(sessions, _id), assessmentIds: idsIn(assessments, _id) },
        { jobId: `${name}-${String(_id)}-${run}` },
      ),
    );
  }
}

// In one workspace, every five minutes: each class and test is claimed, so that one run tells its students, and only if
// it is still due: a class that moved or was cancelled since is left alone.
export async function reminderCheck({ sessionIds, assessmentIds }: ReminderJob, now: Date): Promise<void> {
  const { classes, tests } = DUE.reminderCheck(now);
  const modules = await modulesOf(await workspaceInScope());
  const at = now.getTime();
  for (const sessionId of moduleOn(modules, 'live') ? sessionIds : []) {
    const claimed = await LiveSession.updateOne(
      { _id: sessionId, ...classes },
      { $set: { soonNotifiedAt: now } },
      { timestamps: false },
    );
    if (claimed.modifiedCount === 0) continue;
    await mailQueue().add('fanout', { kind: 'liveSoon', sessionId }, { jobId: `live-soon-${sessionId}-${at}` });
  }
  const opened = await Assessment.find({ _id: { $in: assessmentIds }, ...tests }, { offeringId: 1, mode: 1 }).lean();
  for (const test of opened) {
    if (!moduleOn(modules, assessmentModule(Boolean(test.offeringId))) || !modeOn(test.mode, modules)) continue;
    const assessmentId = String(test._id);
    const claimed = await Assessment.updateOne(
      { _id: assessmentId, ...tests },
      { $set: { openNotifiedAt: now } },
      { timestamps: false },
    );
    if (claimed.modifiedCount === 0) continue;
    await mailQueue().add('fanout', { kind: 'testOpen', assessmentId }, { jobId: `test-open-${assessmentId}-${at}` });
  }
}

// "6:00 PM" for a class; "10:00 AM to 1:00 PM", "Opens 10:00 AM" or "Closes 11:59 PM" for a test.
function whenOf({ kind, from, to }: DayItem): string {
  if (from && to) return `${formatTime(from)} to ${formatTime(to)}`;
  if (from) return kind === 'class' ? formatTime(from) : `Opens ${formatTime(from)}`;
  return to ? `Closes ${formatTime(to)}` : '';
}

// In one workspace, each morning: what is still ahead of the day, by the batch it is for, and one e-mail asked for each.
// A test on its own is a batch's when it, or a published series that holds it, is given to the batch.
export async function reminderDigest({ sessionIds, assessmentIds }: ReminderJob, now: Date): Promise<void> {
  const { classes, tests } = DUE.reminderDigest(now);
  const day = istDayKey(now);
  const yesterday = istDayKey(new Date(now.getTime() - DAY_MS));
  const modules = await modulesOf(await workspaceInScope());
  const [sessions, found] = await Promise.all([
    moduleOn(modules, 'live')
      ? LiveSession.find(
          { _id: { $in: sessionIds }, ...classes },
          { offeringId: 1, title: 1, scheduledStart: 1 },
        ).lean()
      : [],
    Assessment.find(
      { _id: { $in: assessmentIds }, ...tests },
      { offeringId: 1, mode: 1, title: 1, opensAt: 1, closesAt: 1, reminderSentAt: 1, givenTo: 1 },
    ).lean(),
  ]);
  const assessments = found.filter(
    (test) => moduleOn(modules, assessmentModule(Boolean(test.offeringId))) && modeOn(test.mode, modules),
  );
  const alone = assessments.filter((test) => !test.offeringId).map((test) => test._id);
  const series = await TestSeries.find(
    { testIds: { $in: alone }, status: 'published', 'givenTo.batchIds.0': { $exists: true } },
    { testIds: 1, givenTo: 1 },
  ).lean();

  const days = new Map<string, { classes: DayClass[]; tests: DayTest[] }>();
  const dayOf = (offeringId: string) => {
    const own = days.get(offeringId) ?? { classes: [], tests: [] };
    days.set(offeringId, own);
    return own;
  };
  for (const { _id, offeringId, title, scheduledStart } of sessions) {
    if (offeringId) dayOf(String(offeringId)).classes.push({ id: String(_id), title, startsAt: scheduledStart });
  }
  for (const { _id, offeringId, title, opensAt, closesAt, reminderSentAt, givenTo } of assessments) {
    const announced = Boolean(reminderSentAt) && istDayKey(reminderSentAt ?? now) === yesterday;
    const runs = offeringId
      ? [offeringId]
      : [
          givenTo,
          ...series.filter((one) => one.testIds.some((id) => id.equals(_id))).map((one) => one.givenTo),
        ].flatMap((to) => to?.batchIds ?? []);
    for (const run of new Set(runs.map(String))) {
      dayOf(run).tests.push({ id: String(_id), title, opensAt, closesAt, announced });
    }
  }

  const modeOf = new Map(assessments.map((test) => [String(test._id), test]));
  for (const [offeringId, own] of days) {
    const items = dayItems(day, own.classes, own.tests).map((item) => {
      const test = modeOf.get(item.id);
      return {
        when: whenOf(item),
        what: test ? MODE_LABEL[test.mode] : 'Live class',
        title: item.title,
        href: test
          ? assessmentPath(test.offeringId ? offeringId : null, item.id)
          : `/courses/${offeringId}/live/${item.id}`,
      };
    });
    if (items.length === 0) continue;
    const claimed = await Offering.updateOne(
      { _id: offeringId, status: 'active', remindedOn: { $ne: day } },
      { $set: { remindedOn: day } },
      { timestamps: false },
    );
    if (claimed.modifiedCount === 0) continue;
    await mailQueue().add(
      'fanout',
      { kind: 'runDay', offeringId, day, items },
      { jobId: `run-day-${offeringId}-${day}` },
    );
  }
}
