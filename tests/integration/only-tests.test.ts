import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnyKeys, Types } from 'mongoose';
import { setUses } from '@/app/(app)/settings/actions';
import { saveSeries } from '@/app/(app)/tests/series/actions';
import { createWorkspace } from '@/app/(auth)/signup/actions';
import { assessmentAccess } from '@/lib/auth/access';
import { listTests } from '@/lib/data/assessments';
import { getBank } from '@/lib/data/bank';
import { getViewerFacts, listMyOfferings } from '@/lib/data/classroom';
import { listMySchools } from '@/lib/data/learning';
import { listMyNotifications, unreadCount } from '@/lib/data/notifications';
import { getMember } from '@/lib/data/people';
import { getSeries, listSeries } from '@/lib/data/series';
import { getTestHome } from '@/lib/data/test-home';
import { whoTakes } from '@/lib/data/test-people';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { effectiveModules, usesOf, withUses } from '@/lib/domain/modules';
import { istDayKey, istMonth, parseIstLocal, tomorrowFromEvening } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { formatTime } from '@/lib/format';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Notification, type NotificationKind } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Submission } from '@/lib/models/submission';
import { TestSeries } from '@/lib/models/test-series';
import { TestStats } from '@/lib/models/test-stats';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import type { ModuleKey } from '@/lib/schemas/modules';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  enroll,
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  TEST_WORKSPACE_ID,
  viewerOf,
} from '../factories';

// M20b (TST-01, TST-08): a workspace for courses and tests, only courses, or only tests; its Home where there are only
// tests; the notice of the day before.
const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const OFF = { ok: false, code: 'NOT_FOUND', message: 'This is not available in this workspace.' };
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);
let n = 0;

let stored: ModuleKey[] = [];
let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  stored = (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterEach(async () => {
  vi.useRealTimers();
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
});

afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

type Person = Awaited<ReturnType<typeof makeUser>>;

const mock = (owner: Person, over: AnyKeys<AssessmentDoc> = {}) =>
  makeAssessment({
    offeringId: null,
    ownerIds: [owner._id],
    mode: 'written_test',
    title: `Unit Test ${++n}`,
    maxMarks: 100,
    createdBy: owner._id,
    ...over,
  });

async function group(...students: { _id: Types.ObjectId }[]) {
  const made = await Group.create({ name: `Batch ${++n}`, createdBy: newId() });
  await Membership.updateMany({ userId: { $in: students.map((s) => s._id) } }, { $addToSet: { groupIds: made._id } });
  return made;
}

const modulesNow = async () => (await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1 }).lean())?.modules ?? [];

describe('what a workspace is for (TST-01)', () => {
  it('is chosen when it is made: courses and tests, only courses, or only tests', async () => {
    const owner = await makeUser({ presets: [] });
    const person = { id: String(owner._id), name: owner.name, email: owner.email };
    const made = async (uses?: 'both' | 'courses' | 'tests') => {
      const { id } = await createWorkspaceFor(person, `Classes ${++n}`, 'individual', person.id, uses);
      return (await Workspace.findById(id, { modules: 1 }).lean())?.modules ?? [];
    };
    expect(await made()).toEqual(['core', 'courses', 'assessments', 'tests', 'store']);
    expect(await made('courses')).toEqual(['core', 'courses', 'assessments', 'store']);
    const onlyTests = await made('tests');
    // What needs courses stays in the list, without effect, and comes back with them.
    expect(onlyTests).toEqual(['core', 'assessments', 'tests', 'store']);
    expect(effectiveModules(onlyTests)).toEqual(['core', 'tests', 'store']);

    // Through the form: the answer is one of the three, and courses and tests when none is sent.
    await signInAs(owner);
    expect(await createWorkspace({ name: 'Sunday Mock Tests', uses: 'tests' })).toMatchObject({
      ok: true,
      data: { next: expect.stringContaining('/switch?w=sunday-mock-tests') },
    });
    const sunday = await Workspace.findOne({ name: 'Sunday Mock Tests', ownerId: owner._id }).lean();
    expect(usesOf(sunday?.modules ?? [])).toBe('tests');
    expect(
      await AuditLog.findOne({ action: 'workspace.create', workspaceId: sunday?._id }, { after: 1 }).lean(),
    ).toMatchObject({ after: { uses: 'tests', kind: 'individual' } });
    expect(await createWorkspace({ name: 'Evening Classes' })).toMatchObject({ ok: true });
    expect(usesOf((await Workspace.findOne({ name: 'Evening Classes' }).lean())?.modules ?? [])).toBe('both');
    expect(await createWorkspace({ name: 'Something else', uses: 'exams' as 'tests' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { uses: ['Choose what you will do here.'] },
    });
  });

  it('is changed by the Owner alone, and courses stay while a student is in one that is not finished', async () => {
    const [owner, admin, teacher, first, second] = await Promise.all([
      makeUser({ presets: ['owner'] }),
      makeUser({ presets: ['admin'] }),
      makeUser({ presets: ['teacher'] }),
      makeUser(),
      makeUser(),
    ]);
    const [running, other] = await Promise.all([
      makeOffering({ facultyIds: [teacher._id], status: 'active' }),
      makeOffering({ facultyIds: [teacher._id], status: 'draft' }),
    ]);
    await Promise.all([enroll(running._id, first._id), enroll(running._id, second._id), enroll(other._id, first._id)]);
    const quiz = await makeAssessment({ offeringId: running._id, createdBy: teacher._id });
    const test = await mock(teacher, { opensAt: at(24), closesAt: at(26) });

    await signInAs(admin);
    expect(await setUses({ uses: 'tests' })).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Only the Owner can change what the workspace is for.',
    });
    await signInAs(owner);
    expect(await setUses({ uses: 'tests' })).toMatchObject({
      code: 'CONFLICT',
      message: '2 students are in 2 courses. Take them out first.',
    });
    expect(await modulesNow()).toEqual(stored);
    // One course finishes; the other still has its two students, and someone who dropped a course is in nobody's way.
    await Offering.updateOne({ _id: other._id }, { $set: { status: 'completed' } });
    const dropped = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
    await enroll(dropped._id, (await makeUser())._id, 'dropped');
    expect(await setUses({ uses: 'tests' })).toMatchObject({
      code: 'CONFLICT',
      message: '2 students are in 1 course. Take them out first.',
    });
    await Offering.updateOne({ _id: running._id }, { $set: { status: 'completed' } });
    expect(await setUses({ uses: 'tests' })).toMatchObject({ ok: true });

    // Only tests: the modules that need courses are kept and have no effect; nothing of a course is found.
    const now = await modulesNow();
    expect([...now].sort()).toEqual(stored.filter((key) => key !== 'courses').sort());
    expect(usesOf(now)).toBe('tests');
    expect(
      await AuditLog.findOne({ action: 'workspace.modules', entityId: TEST_WORKSPACE_ID }).sort({ _id: -1 }).lean(),
    ).toMatchObject({ actorId: owner._id, before: { modules: stored }, after: { modules: now } });
    await signInAs(teacher);
    await expect(listMyOfferings(1, {})).rejects.toThrow(NOT_FOUND);
    await expect(assessmentAccess(await viewerOf(teacher), String(quiz._id))).rejects.toThrow(NOT_FOUND);
    expect((await assessmentAccess(await viewerOf(teacher), String(test._id))).access).toBe('manage');
    expect((await listTests('own', {}, 1)).rows.map((row) => row.id)).toContain(String(test._id));

    // The same answer again changes nothing; back to both, all of it is there.
    await signInAs(owner);
    const logged = await AuditLog.countDocuments({ action: 'workspace.modules' });
    expect(await setUses({ uses: 'tests' })).toMatchObject({ ok: true });
    expect(await AuditLog.countDocuments({ action: 'workspace.modules' })).toBe(logged);
    expect(await setUses({ uses: 'both' })).toMatchObject({ ok: true });
    expect([...(await modulesNow())].sort()).toEqual([...stored].sort());
    expect((await assessmentAccess(await viewerOf(teacher), String(quiz._id))).access).toBe('manage');
  });

  it('keeps tests while one is open, and with only courses finds no test, series or shared bank', async () => {
    const [owner, teacher] = await Promise.all([makeUser({ presets: ['owner'] }), makeUser({ presets: ['teacher'] })]);
    const offering = await makeOffering({ facultyIds: [teacher._id], status: 'active' });
    const quiz = await makeAssessment({ offeringId: offering._id, createdBy: teacher._id });
    const closes = at(2);
    const test = await mock(teacher, { closesAt: closes });
    const series = await TestSeries.create({ title: 'Mock series', testIds: [test._id], createdBy: teacher._id });

    await signInAs(owner);
    // Until its time today, or its day and time when that is after midnight.
    const refused = await setUses({ uses: 'courses' });
    expect(refused).toMatchObject({ code: 'CONFLICT' });
    const said = refused.ok ? '' : refused.message;
    expect(said.startsWith(`${test.title} is open until `)).toBe(true);
    expect(said).toContain(formatTime(closes));
    expect(said.endsWith('. Try again after it closes.')).toBe(true);
    await Assessment.updateOne({ _id: test._id }, { $set: { opensAt: at(-3), closesAt: at(-1) } });
    expect(await setUses({ uses: 'courses' })).toMatchObject({ ok: true });
    expect(usesOf(await modulesNow())).toBe('courses');

    await signInAs(teacher);
    await expect(listTests('own', {}, 1)).rejects.toThrow(NOT_FOUND);
    await expect(listSeries('own', 1)).rejects.toThrow(NOT_FOUND);
    await expect(getSeries(String(series._id), 1)).rejects.toThrow(NOT_FOUND);
    await expect(whoTakes(String(test._id), 1)).rejects.toThrow(NOT_FOUND);
    await expect(getTestHome()).rejects.toThrow(NOT_FOUND);
    await expect(getBank(undefined, { bank: 'shared' }, 1)).rejects.toThrow(NOT_FOUND);
    expect(await saveSeries({ title: 'Another series' })).toEqual(OFF);
    // A course keeps its quizzes.
    expect((await assessmentAccess(await viewerOf(teacher), String(quiz._id))).access).toBe('manage');

    await signInAs(owner);
    expect(await setUses({ uses: 'both' })).toMatchObject({ ok: true });
    await signInAs(teacher);
    expect((await getSeries(String(series._id), 1)).tests.total).toBe(1);
  });
});

describe('Home where there are only tests (TST-01)', () => {
  it('says there is no test yet, then shows whoever runs tests what is open, what comes and the latest', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    await signInAs(teacher);
    expect(await getTestHome()).toEqual({
      side: 'staff',
      canCreate: true,
      tests: 0,
      open: [],
      coming: [],
      latest: [],
      toMark: [],
      toPublish: [],
      averages: [],
    });
    const [closesLater, closesSoon, nextWeek, tomorrow, closed] = await Promise.all([
      mock(teacher, { closesAt: at(5) }),
      mock(teacher, { closesAt: at(1) }),
      mock(teacher, { opensAt: at(168), closesAt: at(170) }),
      mock(teacher, { opensAt: at(24), closesAt: at(26) }),
      mock(teacher, { opensAt: at(-30), closesAt: at(-28) }),
    ]);
    const home = await getTestHome();
    if (home.side !== 'staff') throw new Error('The teacher was shown the student’s Home.');
    expect(home.tests).toBe(5);
    expect(home.open.map((row) => row.id)).toEqual([closesSoon, closesLater].map((t) => String(t._id)));
    expect(home.coming.map((row) => row.id)).toEqual([tomorrow, nextWeek].map((t) => String(t._id)));
    expect(home.latest.map((row) => row.id)).toEqual(
      [nextWeek, tomorrow, closesLater, closesSoon, closed].map((t) => String(t._id)),
    );
    expect(home.open[0]).toMatchObject({ state: 'open', yours: true, handedIn: 0 });
    expect(home.toMark).toEqual([]);
    expect(home.toPublish).toEqual([]);

    // One closed test has answers to mark, another is all marked and waits for its results, a third has them out.
    const [toMark, toPublish, out] = await Promise.all([
      mock(teacher, { opensAt: at(-50), closesAt: at(-48) }),
      mock(teacher, { opensAt: at(-40), closesAt: at(-38) }),
      mock(teacher, { opensAt: at(-30), closesAt: at(-28), status: 'results_published' }),
    ]);
    const handIn = (test: { _id: Types.ObjectId }, status: 'submitted' | 'graded') =>
      Submission.create({
        assessmentId: test._id,
        offeringId: null,
        studentId: newId(),
        attemptNo: 1,
        status,
        startedAt: at(-50),
        deadlineAt: at(-48),
        submittedAt: at(-49),
        ...(status === 'graded' ? { total: 60 } : {}),
      });
    await Promise.all([handIn(toMark, 'submitted'), handIn(toPublish, 'graded'), handIn(out, 'graded')]);
    await TestStats.create({ _id: out._id, computedAt: new Date(), takers: 1, averagePct: 60 });
    const later = await getTestHome();
    if (later.side !== 'staff') throw new Error('The teacher was shown the student’s Home.');
    expect(later.toMark.map((row) => [row.id, row.toGrade])).toEqual([[String(toMark._id), 1]]);
    expect(later.toPublish.map((row) => row.id)).toEqual([String(toPublish._id)]);
    expect(later.averages).toEqual([{ id: String(out._id), title: out.title, pct: 60 }]);
  });

  it('shows a student the test open now, those to come, the last results and their series', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [student, other] = await Promise.all([makeUser(), makeUser()]);
    const batch = await group(student);
    const givenTo = { groupIds: [batch._id] };
    const [open, tomorrow, nextWeek, done, notTheirs] = await Promise.all([
      mock(teacher, { givenTo, durationMin: 60 }),
      mock(teacher, { givenTo, opensAt: at(24), closesAt: at(26) }),
      mock(teacher, { givenTo, opensAt: at(168), closesAt: at(170) }),
      mock(teacher, { givenTo, status: 'results_published', opensAt: at(-50), closesAt: at(-48) }),
      mock(teacher, { opensAt: at(24), closesAt: at(26) }),
    ]);
    await Submission.create({
      assessmentId: done._id,
      offeringId: null,
      studentId: student._id,
      attemptNo: 1,
      status: 'graded',
      total: 72,
      startedAt: at(-50),
      deadlineAt: at(-48),
      submittedAt: at(-49),
    });
    const series = await TestSeries.create({
      title: 'Sunday Mock Tests',
      testIds: [open._id, tomorrow._id],
      givenTo,
      status: 'published',
      createdBy: teacher._id,
    });

    await signInAs(student);
    const home = await getTestHome();
    if (home.side !== 'student') throw new Error('The student was shown the staff’s Home.');
    expect(home.open).toMatchObject([
      { id: String(open._id), state: 'open', durationMin: 60, mine: { status: 'not_started' } },
    ]);
    expect(home.coming.map((row) => row.id)).toEqual([tomorrow, nextWeek].map((t) => String(t._id)));
    expect(home.results).toMatchObject([
      { id: String(done._id), state: 'results', mine: { status: 'graded', counted: 72 } },
    ]);
    expect(home.series).toMatchObject([
      { id: String(series._id), tests: 2, next: { id: String(open._id) }, mine: null },
    ]);
    expect(JSON.stringify(home)).not.toContain(String(notTheirs._id));

    // This month's calendar: the next test, those to come, the one handed in; a day shows the one that matters more,
    // and a test of another month is not on it.
    const today = istDayKey(new Date());
    const { first, days, offset } = istMonth(today);
    const month = { first, days, offset, today: Number(today.slice(8)) };
    const expected = new Map<number, string>();
    for (const [test, kind] of [
      [done, 'taken'],
      [nextWeek, 'coming'],
      [tomorrow, 'coming'],
      [open, 'next'],
    ] as const) {
      const day = istDayKey(test.opensAt);
      if (day.slice(0, 7) === today.slice(0, 7)) expected.set(Number(day.slice(8)), kind);
    }
    expect(home.month).toMatchObject(month);
    expect(new Map(home.month.marks.map((mark) => [mark.day, mark.kind]))).toEqual(expected);

    // Someone given nothing has an empty Home, not somebody else's.
    await signInAs(other);
    expect(await getTestHome()).toEqual({
      side: 'student',
      open: [],
      coming: [],
      results: [],
      series: [],
      month: { ...month, marks: [] },
    });
  });
});

describe('the menu’s Tests for a student (TST-02)', () => {
  it('shows Tests to a student given a test by a group, and not to one given none', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [given, other] = await Promise.all([makeUser(), makeUser()]);
    const batch = await group(given);
    await mock(teacher, { givenTo: { groupIds: [batch._id] } });
    await signInAs(given);
    expect((await getViewerFacts()).takesTests).toBe(true);
    await signInAs(other);
    expect((await getViewerFacts()).takesTests).toBe(false);
  });
});

// M20b Q8 (settled with the mock-ups, 20 Dec 2026): hidden while courses are off, back with them.
describe('what is about courses, where there are none', () => {
  it('leaves out notices about courses, the courses on My learning and those in the People panel', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const student = await makeUser();
    const offering = await makeOffering();
    await enroll(offering._id, student._id);
    const notice = (kind: NotificationKind) =>
      Notification.create({ userId: student._id, kind, title: kind, href: '/home', expiresAt: at(24) });
    await Promise.all([notice('course.enrolled'), notice('results.published'), notice('test.given')]);
    const schoolOf = async () => (await listMySchools()).schools.find((s) => s.slug === `test-${TEST_WORKSPACE_ID}`);

    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: withUses(stored, 'tests') } });
    await signInAs(student);
    expect((await listMyNotifications(1)).rows.map((row) => row.kind).sort()).toEqual([
      'results.published',
      'test.given',
    ]);
    expect(await unreadCount()).toBe(2);
    expect((await schoolOf())?.courses).toBeNull();
    await signInAs(admin);
    expect(await getMember(String(student._id))).toMatchObject({ courses: [], courseCount: 0 });

    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored } });
    await signInAs(student);
    expect((await listMyNotifications(1)).total).toBe(3);
    expect((await schoolOf())?.courses).toEqual([offering.title]);
    await signInAs(admin);
    expect(await getMember(String(student._id))).toMatchObject({ courseCount: 1 });
  });
});

describe('the notice of the day before (TST-08)', () => {
  it('is asked for once, from six in the evening, for the standalone tests that open tomorrow', async () => {
    // The sweep reads the clock: at or after six in the evening in India it is left alone, else moved on to half past.
    const real = new Date();
    const evening = tomorrowFromEvening(real)
      ? real
      : parseIstLocal(`${new Date(real.getTime() + 330 * 60_000).toISOString().slice(0, 10)}T18:30`);
    const tomorrow = tomorrowFromEvening(evening);
    if (!tomorrow) throw new Error('No evening was found.');
    const opens = (hours: number) => new Date(tomorrow.from.getTime() + hours * HOUR);
    const teacher = await makeUser({ presets: ['teacher'] });
    const [morning, lateNight, dayAfter, draft, inCourse] = await Promise.all([
      mock(teacher, { opensAt: opens(10), closesAt: opens(13) }),
      mock(teacher, { opensAt: opens(23.5), closesAt: opens(26) }),
      mock(teacher, { opensAt: opens(34), closesAt: opens(37) }),
      mock(teacher, { status: 'draft', opensAt: opens(10), closesAt: opens(13) }),
      makeAssessment({ opensAt: opens(10), closesAt: opens(13), createdBy: teacher._id }),
    ]);
    const sweep = async () => {
      const job = await computeQueue().add('assessmentSweep', {}, { jobId: `test-sweep-${crypto.randomUUID()}` });
      await job.waitUntilFinished(queueEvents);
    };
    // Of this case's own tests: the other cases of this file left tests that open tomorrow too.
    const own = new Set([morning, lateNight, dayAfter, draft, inCourse].map((test) => String(test._id)));
    const claimed = async () =>
      (await Assessment.find({ reminderSentAt: { $ne: null } }, { _id: 1 }).lean())
        .map((test) => String(test._id))
        .filter((id) => own.has(id))
        .sort();
    const asked = async () =>
      (await mailQueue().getJobs(['waiting', 'delayed', 'prioritized', 'active', 'completed']))
        .filter((job) => job.name === 'fanout' && 'kind' in job.data && job.data.kind === 'testTomorrow')
        .map((job) => ('assessmentId' in job.data ? job.data.assessmentId : ''))
        .filter((id) => own.has(id))
        .sort();
    const tomorrows = [morning, lateNight].map((test) => String(test._id)).sort();

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(evening);
    await sweep();
    // Not the one of the day after, the draft, or a course's.
    expect(await claimed()).toEqual(tomorrows);
    expect(await asked()).toEqual(tomorrows);
    // The claim leaves the test's own date of change alone, so the paper kept for it stays the one in memory. (Read
    // from the one that closes more than a day on: the reminder of a test due within a day is a claim of its own.)
    expect((await Assessment.findById(lateNight._id, { updatedAt: 1 }).lean())?.updatedAt).toEqual(lateNight.updatedAt);

    // An hour later nothing is asked for again; a workspace without tests is told of none.
    const later = await mock(teacher, { opensAt: opens(11), closesAt: opens(12) });
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored.filter((k) => k !== 'tests') } });
    vi.setSystemTime(new Date(evening.getTime() + 1_000));
    await sweep();
    expect(await asked()).toEqual(tomorrows);
    expect((await Assessment.findById(later._id, { reminderSentAt: 1 }).lean())?.reminderSentAt).toBeNull();
  });
});
