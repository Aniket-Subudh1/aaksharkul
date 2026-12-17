import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from '@/lib/audit';
import { setWorkspace } from '@/lib/auth/session';
import { getLearningBoard, getTeachingBoard, getWorkspaceLearning } from '@/lib/data/home';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { daysAgo, weekOf } from '@/lib/domain/activity';
import { istDayKey } from '@/lib/domain/time';
import { ActivityDay } from '@/lib/models/activity-day';
import { AuditLog } from '@/lib/models/audit-log';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LiveSession } from '@/lib/models/live-session';
import { Submission } from '@/lib/models/submission';
import { mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { enroll, makeAssessment, makeOffering, makeUser, newId, signInAs } from '../factories';

// The homes in the new look (17 Dec 2026): what a teacher's, a student's and an admin's boards count.

const HOUR = 3_600_000;
const expiresAt = new Date(Date.now() + 30 * 24 * HOUR);
const today = istDayKey(new Date());
const monday = weekOf(today);

beforeAll(async () => {
  await db();
  await Promise.all([EngagementDaily, AuditLog, ActivityDay, LiveSession].map((m) => m.syncIndexes()));
});

afterAll(async () => {
  await mailQueue().close();
});

const session = (over: Record<string, unknown>) => {
  const _id = newId();
  return LiveSession.create({
    _id,
    roomName: `ls-${_id}`,
    attendanceMode: 'derived',
    createdBy: newId(),
    scheduledStart: new Date(),
    scheduledEnd: new Date(Date.now() + HOUR),
    ...over,
  });
};

describe('a teacher’s board', () => {
  it('counts only their courses: the week, hand-ins by day, students by week, and who learned this week', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const physics = await makeOffering({ facultyIds: [teacher._id], title: 'Physics' });
    const theirs = await makeOffering({ title: 'Someone else’s' });
    const [ravi, asha] = [newId(), newId()];
    await EngagementDaily.create([
      { offeringId: physics._id, studentId: ravi, day: today, submissions: 2, expiresAt },
      { offeringId: physics._id, studentId: asha, day: today, submissions: 1, expiresAt },
      { offeringId: physics._id, studentId: ravi, day: daysAgo(monday, 7), videoSec: 600, expiresAt },
      { offeringId: theirs._id, studentId: newId(), day: today, submissions: 5, expiresAt },
    ]);
    await session({ offeringId: physics._id, title: 'Mechanics' });
    await session({ offeringId: physics._id, title: 'Called off', status: 'cancelled' });
    await session({ offeringId: theirs._id, title: 'Not theirs' });
    await session({ kind: 'meeting', title: 'Parents', meeting: { hostIds: [teacher._id] } });
    await makeAssessment({ offeringId: physics._id, title: 'Unit test', opensAt: new Date(), closesAt: new Date() });

    await signInAs(teacher);
    const board = await getTeachingBoard();
    const at = board.week.days.indexOf(today);
    expect(board.week.days[0]).toBe(monday);
    expect(board.handIns[at]).toBe(3);
    expect(board.handIns.slice(at + 1).every((n) => n === null)).toBe(true);
    expect(board.learners.counts.slice(-2)).toEqual([1, 2]);
    expect(board.learnedThisWeek).toEqual({ [String(physics._id)]: 2 });
    expect(board.week.events.map((e) => `${e.kind}: ${e.title}`).sort()).toEqual([
      'class: Mechanics',
      'meeting: Parents',
      'test: Unit test opens',
    ]);
  });

  it('keeps a streak of weeks with a class held or something in the activity log', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const course = await makeOffering({ facultyIds: [teacher._id] });
    await signInAs(teacher);
    expect((await getTeachingBoard()).streak).toEqual({ current: 0, best: 0 });
    // A class held last week, and work marked this week: two weeks in a row.
    const lastWeek = new Date(Date.now() - 7 * 24 * HOUR);
    await session({ offeringId: course._id, title: 'Held', scheduledStart: lastWeek, startedAt: lastWeek });
    await writeAudit({
      actorId: String(teacher._id),
      action: 'submission.grade',
      entity: 'submission',
      entityId: String(newId()),
    });
    const board = await getTeachingBoard();
    expect(board.streak).toEqual({ current: 2, best: 2 });
    expect(board.dots.find((d) => d.today)?.done).toBe(true);
  });
});

describe('a student’s board', () => {
  it('counts their year and streak, marks only from published results, and lessons done of those published', async () => {
    const student = await makeUser();
    const course = await makeOffering({ title: 'Optics' });
    await enroll(course._id, student._id);
    await EngagementDaily.create(
      [0, 1, 2, 5].map((n) => ({
        offeringId: course._id,
        studentId: student._id,
        day: daysAgo(today, n),
        videoSec: 1800,
        lessonsCompleted: 1,
        expiresAt,
      })),
    );
    // Someone else's day is not theirs.
    await EngagementDaily.create({ offeringId: course._id, studentId: newId(), day: daysAgo(today, 3), expiresAt });
    const out = await makeAssessment({
      offeringId: course._id,
      title: 'Lenses',
      status: 'results_published',
      maxMarks: 20,
    });
    const waiting = await makeAssessment({
      offeringId: course._id,
      title: 'Mirrors',
      status: 'published',
      maxMarks: 20,
    });
    for (const a of [out, waiting]) {
      await Submission.create({
        assessmentId: a._id,
        offeringId: course._id,
        studentId: student._id,
        attemptNo: 1,
        status: 'graded',
        total: 15,
        startedAt: new Date(),
        deadlineAt: new Date(),
      });
    }
    const lesson = (order: number, published: boolean) => ({
      offeringId: course._id,
      moduleId: newId(),
      title: `Lesson ${order}`,
      order,
      kind: 'link' as const,
      url: 'https://example.com',
      published,
    });
    const done = await Lesson.create(lesson(0, true));
    await Lesson.create([lesson(1, true), lesson(2, true), lesson(3, false)]);
    await LessonProgress.create({
      lessonId: done._id,
      offeringId: course._id,
      studentId: student._id,
      completedAt: new Date(),
    });

    await signInAs(student);
    const board = await getLearningBoard();
    expect(board.streak).toEqual({ current: 3, best: 3 });
    expect(board.learnedDays).toBe(4);
    expect(board.hours).toBe(2);
    expect(Object.keys(board.days)).not.toContain(daysAgo(today, 3));
    expect(board.marks).toEqual([{ title: 'Lenses', pct: 75 }]);
    expect(board.courses).toEqual([{ id: String(course._id), title: 'Optics', done: 1, published: 3 }]);
  });
});

describe('the workspace’s learning, for whoever runs it', () => {
  it('reads the daily summary of its own workspace only', async () => {
    const owner = await makeUser({ presets: ['student'] });
    const { id } = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email },
      'Asha’s',
      'individual',
    );
    await withWorkspace(id, () =>
      ActivityDay.create([
        { day: today, learners: 4, members: 9 },
        { day: daysAgo(today, 1), learners: 2, members: 8 },
      ]),
    );
    await ActivityDay.create({ day: today, learners: 50, members: 60 });
    await signInAs(owner);
    await setWorkspace(id);
    // The tests' own workspace is the fallback scope, so the read names this one.
    const learning = await withWorkspace(id, () => getWorkspaceLearning());
    expect(learning.learnersToday).toBe(4);
    expect(learning.busiest).toBe(4);
    expect(learning.streak.current).toBe(2);
    expect(learning.daily.at(-1)).toEqual({ day: today, learners: 4 });
    expect(Object.keys(learning.days).sort()).toEqual([daysAgo(today, 1), today]);
  });
});
