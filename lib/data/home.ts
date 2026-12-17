import 'server-only';
import { Types } from 'mongoose';
import { enrolledOfferingIds } from '@/lib/auth/access';
import { viewerHas } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { dayPoints, daysAgo, streakOfDays, streakOfWeeks, weekDots, weekOf } from '@/lib/domain/activity';
import { countedScore } from '@/lib/domain/attempts';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { ActivityDay } from '@/lib/models/activity-day';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { workspaceInScope } from '@/lib/tenancy';

// The homes in the new look (approved 17 Dec 2026): a teacher's week, streak and charts, a student's week, year, marks
// and progress, and the workspace's learning for whoever runs it. Every number is counted from what the platform
// records; days are India's calendar days.

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const WEEKS_SHOWN = 10;
const STREAK_WEEKS = 26;

export type WeekEvent = {
  id: string;
  kind: 'class' | 'test' | 'meeting';
  title: string;
  detail: string;
  start: Date;
  end: Date;
  href: string;
  live: boolean;
};
export type Week = { days: string[]; today: string; events: WeekEvent[] };
type Dots = ReturnType<typeof weekDots>;

function thisWeek(now: Date) {
  const today = istDayKey(now);
  const monday = weekOf(today);
  const start = istDateToDate(monday);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => daysAgo(monday, -i));
  return { today, monday, days, start, end: new Date(start.getTime() + WEEK_DAYS * DAY_MS) };
}

const titles = (offerings: { _id: Types.ObjectId; title: string }[]) =>
  new Map(offerings.map((o) => [String(o._id), o.title]));

// The week's classes (not cancelled) and its tests in these courses: a test at its opening for whoever teaches, at its
// closing for whoever takes it, and at the other when only that falls in the week. M20: each only with its module.
async function courseEvents(
  offerings: { _id: Types.ObjectId; title: string }[],
  range: { start: Date; end: Date },
  testAt: 'opens' | 'closes',
  on: { live: boolean; assessments: boolean },
): Promise<WeekEvent[]> {
  const ids = offerings.map((o) => o._id);
  if (ids.length === 0) return [];
  const titleOf = titles(offerings);
  const within = { $gte: range.start, $lt: range.end };
  const [classes, tests] = await Promise.all([
    on.live
      ? LiveSession.find(
          { offeringId: { $in: ids }, kind: { $ne: 'meeting' }, scheduledStart: within, status: { $ne: 'cancelled' } },
          { offeringId: 1, title: 1, status: 1, scheduledStart: 1, scheduledEnd: 1 },
        )
          .sort({ scheduledStart: 1 })
          .limit(100)
          .lean()
      : [],
    on.assessments
      ? Assessment.find(
          {
            offeringId: { $in: ids },
            status: { $in: ['published', 'results_published'] },
            $or: [{ opensAt: within }, { closesAt: within }],
          },
          { offeringId: 1, title: 1, opensAt: 1, closesAt: 1 },
        )
          .limit(100)
          .lean()
      : [],
  ]);
  const inWeek = (at: Date) => at >= range.start && at < range.end;
  return [
    ...classes.map((c) => ({
      id: String(c._id),
      kind: 'class' as const,
      title: c.title,
      detail: titleOf.get(String(c.offeringId)) ?? '',
      start: c.scheduledStart,
      end: c.scheduledEnd,
      href: `/courses/${String(c.offeringId)}/live/${String(c._id)}`,
      live: c.status === 'live',
    })),
    ...tests.map((t) => {
      const opens = testAt === 'opens' ? inWeek(t.opensAt) : !inWeek(t.closesAt);
      const at = opens ? t.opensAt : t.closesAt;
      return {
        id: String(t._id),
        kind: 'test' as const,
        title: `${t.title} ${opens ? 'opens' : 'closes'}`,
        detail: titleOf.get(String(t.offeringId ?? '')) ?? '',
        start: at,
        end: new Date(at.getTime() + 30 * 60_000),
        href: `/courses/${String(t.offeringId)}/assessments/${String(t._id)}`,
        live: false,
      };
    }),
  ];
}

export type TeachingBoard = {
  week: Week;
  // Weeks in a row in which the teacher held a class or did something the activity log records (marked, published,
  // changed), and this week's days that had it.
  streak: { current: number; best: number };
  dots: Dots;
  // Hand-ins each day this week, Monday first; days still to come are null.
  handIns: (number | null)[];
  // Students who learned in each of the last ten weeks, oldest first, by Monday.
  learners: { weeks: string[]; counts: number[] };
  // Students who learned in each course this week.
  learnedThisWeek: Record<string, number>;
};

// The courses the viewer teaches or assists in that are running now.
export async function getTeachingBoard(): Promise<TeachingBoard> {
  const viewer = await requireViewer('member');
  await db();
  const staff = new Types.ObjectId(viewer.staffId);
  const now = new Date();
  const week = thisWeek(now);
  const on = { live: viewerHas(viewer, 'live'), assessments: viewerHas(viewer, 'assessments') };
  const offerings = viewerHas(viewer, 'courses')
    ? await Offering.find({ $or: [{ facultyIds: staff }, { assistantIds: staff }], status: 'active' }, { title: 1 })
        .limit(100)
        .lean()
    : [];
  const ids = offerings.map((o) => o._id);
  const since = daysAgo(week.monday, WEEK_DAYS * (STREAK_WEEKS - 1));
  const tenWeeks = Array.from({ length: WEEKS_SHOWN }, (_, i) =>
    daysAgo(week.monday, WEEK_DAYS * (WEEKS_SHOWN - 1 - i)),
  );
  const mine = { offeringId: { $in: ids } };
  const [events, meetings, handIns, learners, thisWeekRows, audited, held] = await Promise.all([
    courseEvents(offerings, week, 'opens', on),
    on.live
      ? LiveSession.find(
          {
            kind: 'meeting',
            'meeting.hostIds': staff,
            scheduledStart: { $gte: week.start, $lt: week.end },
            status: { $ne: 'cancelled' },
          },
          { title: 1, status: 1, scheduledStart: 1, scheduledEnd: 1 },
        )
          .limit(50)
          .lean()
      : [],
    EngagementDaily.aggregate<{ _id: string; n: number }>([
      { $match: { ...mine, day: { $gte: week.monday, $lte: week.today } } },
      { $group: { _id: '$day', n: { $sum: '$submissions' } } },
    ]),
    EngagementDaily.aggregate<{ _id: string; n: number }>([
      { $match: { ...mine, day: { $gte: tenWeeks[0] } } },
      {
        $bucket: {
          groupBy: '$day',
          boundaries: [...tenWeeks, daysAgo(week.monday, -WEEK_DAYS)],
          default: 'later',
          output: { students: { $addToSet: '$studentId' } },
        },
      },
      { $project: { n: { $size: '$students' } } },
    ]),
    EngagementDaily.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { ...mine, day: { $gte: week.monday } } },
      { $group: { _id: { offering: '$offeringId', student: '$studentId' } } },
      { $group: { _id: '$_id.offering', n: { $sum: 1 } } },
    ]),
    // The activity log is one collection for every workspace (M19-A6): its reads name the workspace.
    AuditLog.aggregate<{ _id: string }>([
      {
        $match: {
          workspaceId: new Types.ObjectId(await workspaceInScope()),
          actorId: new Types.ObjectId(viewer.id),
          at: { $gte: istDateToDate(since) },
        },
      },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: 'Asia/Kolkata' } } } },
    ]),
    on.live
      ? LiveSession.find(
          { ...mine, scheduledStart: { $gte: istDateToDate(since) }, startedAt: { $exists: true } },
          { startedAt: 1 },
        )
          .limit(2000)
          .lean()
      : [],
  ]);
  const days = new Set([
    ...audited.map((row) => row._id),
    ...held.flatMap((s) => (s.startedAt ? [istDayKey(s.startedAt)] : [])),
  ]);
  const byDay = new Map(handIns.map((row) => [row._id, row.n]));
  const byWeek = new Map(learners.map((row) => [row._id, row.n]));
  return {
    week: {
      days: week.days,
      today: week.today,
      events: [
        ...events,
        ...meetings.map((m) => ({
          id: String(m._id),
          kind: 'meeting' as const,
          title: m.title,
          detail: 'Meeting',
          start: m.scheduledStart,
          end: m.scheduledEnd,
          href: `/meetings/${String(m._id)}`,
          live: m.status === 'live',
        })),
      ].sort((a, b) => a.start.getTime() - b.start.getTime()),
    },
    streak: streakOfWeeks(new Set([...days].map(weekOf)), week.today),
    dots: weekDots(days, week.today),
    handIns: week.days.map((day) => (day > week.today ? null : (byDay.get(day) ?? 0))),
    learners: { weeks: tenWeeks, counts: tenWeeks.map((w) => byWeek.get(w) ?? 0) },
    learnedThisWeek: Object.fromEntries(thisWeekRows.map((row) => [String(row._id), row.n])),
  };
}

export type LearningBoard = {
  week: Week;
  // The last year, a day's work as points (`dayPoints`), and the streak of days with any.
  days: Record<string, number>;
  streak: { current: number; best: number };
  dots: Dots;
  learnedDays: number;
  hours: number;
  bestMonth: string | null;
  // The last five tests whose results are out and that the student handed in, oldest first, as percentages.
  marks: { title: string; pct: number }[];
  // Each course they are in that is running: lessons finished of those published.
  courses: { id: string; title: string; done: number; published: number }[];
};

export async function getLearningBoard(): Promise<LearningBoard> {
  const viewer = await requireViewer('member');
  await db();
  const me = new Types.ObjectId(viewer.id);
  const now = new Date();
  const week = thisWeek(now);
  const on = { live: viewerHas(viewer, 'live'), assessments: viewerHas(viewer, 'assessments') };
  const offerings = viewerHas(viewer, 'courses')
    ? await Offering.find({ _id: { $in: await enrolledOfferingIds(viewer.id) }, status: 'active' }, { title: 1 })
        .limit(100)
        .lean()
    : [];
  const ids = offerings.map((o) => o._id);
  const [events, year, published, lessons, done] = await Promise.all([
    courseEvents(offerings, week, 'closes', on),
    EngagementDaily.aggregate<{
      _id: string;
      videoSec: number;
      liveSec: number;
      lessonsCompleted: number;
      quizAttempts: number;
      submissions: number;
    }>([
      { $match: { studentId: me, day: { $gte: daysAgo(week.today, 364) } } },
      {
        $group: {
          _id: '$day',
          videoSec: { $sum: '$videoSec' },
          liveSec: { $sum: '$liveSec' },
          lessonsCompleted: { $sum: '$lessonsCompleted' },
          quizAttempts: { $sum: '$quizAttempts' },
          submissions: { $sum: '$submissions' },
        },
      },
    ]),
    on.assessments
      ? Assessment.find(
          { offeringId: { $in: ids }, status: 'results_published' },
          { title: 1, maxMarks: 1, attemptPolicy: 1, closesAt: 1 },
        )
          .sort({ closesAt: -1 })
          .limit(20)
          .lean()
      : [],
    Lesson.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { offeringId: { $in: ids }, published: true } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
    LessonProgress.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { offeringId: { $in: ids }, studentId: me, completedAt: { $ne: null } } },
      { $group: { _id: '$offeringId', n: { $sum: 1 } } },
    ]),
  ]);
  const attempts = await Submission.find(
    { assessmentId: { $in: published.map((a) => a._id) }, studentId: me },
    { assessmentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  const marks = published
    .flatMap((a) => {
      const theirs = attempts.filter((s) => s.assessmentId.equals(a._id));
      if (a.maxMarks <= 0 || !theirs.some((s) => s.status !== 'in_progress')) return [];
      return [{ title: a.title, pct: Math.round((100 * countedScore(theirs, a.attemptPolicy)) / a.maxMarks) }];
    })
    .slice(0, 5)
    .reverse();
  const days = new Map(year.map((row) => [row._id, dayPoints(row)]));
  const learned = new Set([...days.keys()]);
  const months = new Map<string, number>();
  for (const day of learned) months.set(day.slice(0, 7), (months.get(day.slice(0, 7)) ?? 0) + 1);
  const bestMonth = [...months].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? null;
  const count = (rows: { _id: Types.ObjectId; n: number }[]) => new Map(rows.map((r) => [String(r._id), r.n]));
  const [publishedIn, doneIn] = [count(lessons), count(done)];
  return {
    week: { days: week.days, today: week.today, events: events.sort((a, b) => a.start.getTime() - b.start.getTime()) },
    days: Object.fromEntries(days),
    streak: streakOfDays(learned, week.today),
    dots: weekDots(learned, week.today),
    learnedDays: learned.size,
    hours: Math.round(year.reduce((sum, row) => sum + row.videoSec + row.liveSec, 0) / 3600),
    bestMonth,
    marks,
    courses: offerings.map((o) => ({
      id: String(o._id),
      title: o.title,
      done: Math.min(doneIn.get(String(o._id)) ?? 0, publishedIn.get(String(o._id)) ?? 0),
      published: publishedIn.get(String(o._id)) ?? 0,
    })),
  };
}

export type WorkspaceLearning = {
  // Learners each day over the last 12 weeks, oldest first; the year's days for the calendar; the busiest day.
  daily: { day: string; learners: number }[];
  days: Record<string, number>;
  busiest: number;
  streak: { current: number; best: number };
  learnersToday: number;
  // Members on each of the last 12 Mondays (the daily summary's count that day), oldest first.
  members: number[];
};

// For whoever runs the workspace (`workspace.settings`): its daily summary (ActivityDay), a row a day.
export async function getWorkspaceLearning(): Promise<WorkspaceLearning> {
  await requireViewer('workspace.settings');
  await db();
  const today = istDayKey(new Date());
  const rows = await ActivityDay.find(
    { day: { $gte: daysAgo(today, 364) } },
    { day: 1, learners: 1, members: 1 },
  ).lean();
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const daily = Array.from({ length: 84 }, (_, i) => {
    const day = daysAgo(today, 83 - i);
    return { day, learners: byDay.get(day)?.learners ?? 0 };
  });
  const monday = weekOf(today);
  let last = 0;
  const members = Array.from({ length: 12 }, (_, i) => {
    last = byDay.get(daysAgo(monday, WEEK_DAYS * (11 - i)))?.members ?? last;
    return last;
  });
  return {
    daily,
    days: Object.fromEntries(rows.map((r) => [r.day, r.learners])),
    busiest: Math.max(0, ...rows.map((r) => r.learners)),
    streak: streakOfDays(new Set(rows.flatMap((r) => (r.learners > 0 ? [r.day] : []))), today),
    learnersToday: byDay.get(today)?.learners ?? 0,
    members,
  };
}
