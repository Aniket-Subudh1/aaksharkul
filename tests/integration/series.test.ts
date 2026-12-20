import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnyKeys, Types } from 'mongoose';
import {
  addToSeries,
  deleteSeries,
  giveSeries,
  publishSeries,
  saveSeries,
  takeFromSeries,
} from '@/app/(app)/tests/series/actions';
import { getAssessmentPage, listTests } from '@/lib/data/assessments';
import { getSeries, listSeries, seriesResults, studentSeriesResult, testsToAdd } from '@/lib/data/series';
import { whoTakesSeries } from '@/lib/data/test-people';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { SeriesResult } from '@/lib/models/series-result';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import { makeAssessment, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M20b (TST-07): test series: made, given, taken, and summed up.
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);
let n = 0;

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, AuditLog, Group, Membership, SeriesResult, Submission, TestGrant, TestSeries].map(async (m) => {
      await m.createCollection();
      await m.createIndexes();
    }),
  );
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

type Person = Awaited<ReturnType<typeof makeUser>>;

// A published standalone test of 100 marks, open for the hour around now, made by `owner`.
const mock = (owner: Person, over: AnyKeys<AssessmentDoc> = {}) =>
  makeAssessment({
    offeringId: null,
    ownerIds: [owner._id],
    mode: 'written_test',
    title: `Mock Test ${++n}`,
    maxMarks: 100,
    createdBy: owner._id,
    ...over,
  });

async function group(name: string, ...students: { _id: Types.ObjectId }[]) {
  const made = await Group.create({ name: `${name} ${++n}`, createdBy: newId() });
  await Membership.updateMany({ userId: { $in: students.map((s) => s._id) } }, { $addToSet: { groupIds: made._id } });
  return made;
}

const userIdOf = (user: { _id: Types.ObjectId }) => String(user._id);

// A series made through the action by `owner`, who stays signed in.
async function newSeries(owner: Person, title = `Series ${++n}`) {
  await signInAs(owner);
  const made = await saveSeries({ title });
  if (!made.ok || !made.data.next) throw new Error('The series was not made.');
  return made.data.next.split('/').at(-1) ?? '';
}

// What a student finds on a test's page: the page, or nothing.
async function sees(student: Person, test: { _id: Types.ObjectId }) {
  await signInAs(student);
  return getAssessmentPage(String(test._id)).then(
    (page) => (page.view === 'student' ? { given: page.given, check: page.check } : 'staff'),
    () => null,
  );
}

// The job the actions ask for runs a few seconds later; the test runs one at once and waits for it.
async function summed(seriesId: string) {
  const job = await computeQueue().add('seriesSummary', { seriesId }, { jobId: `series-test-${newId()}` });
  await job.waitUntilFinished(queueEvents);
}

describe('a test series (TST-07)', () => {
  it('is made, filled, given and published by whoever may, each step in the activity log', async () => {
    const [teacher, colleague, admin, student, named] = await Promise.all([
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['admin'] }),
      makeUser(),
      makeUser(),
    ]);
    await signInAs(student);
    expect(await saveSeries({ title: 'NEET 2027 mock tests' })).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(teacher);
    expect(await saveSeries({ title: 'ab' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { title: ['Use at least 3 characters.'] },
    });
    const sid = await newSeries(teacher, 'NEET 2027 mock tests');
    expect(await TestSeries.findById(sid).lean()).toMatchObject({
      title: 'NEET 2027 mock tests',
      status: 'draft',
      createdBy: teacher._id,
      testIds: [],
    });
    expect(await publishSeries({ seriesId: sid })).toMatchObject({
      code: 'VALIDATION',
      message: 'Add a test before you publish the series.',
    });

    // Their own tests go in; a colleague's, a course's and another workspace's do not.
    const [first, second, theirs, inCourse] = await Promise.all([
      mock(teacher),
      mock(teacher),
      mock(colleague),
      makeAssessment({ createdBy: teacher._id }),
    ]);
    const elsewhere = await withWorkspace(String(newId()), () => mock(teacher));
    for (const other of [theirs, inCourse, elsewhere]) {
      expect(await addToSeries({ seriesId: sid, 'testIds[]': [String(first._id), String(other._id)] })).toMatchObject({
        code: 'VALIDATION',
        fieldErrors: { 'testIds[]': ['Choose tests of this workspace that you run.'] },
      });
    }
    expect(await addToSeries({ seriesId: sid, 'testIds[]': [] })).toMatchObject({ code: 'VALIDATION' });
    expect(await addToSeries({ seriesId: sid, 'testIds[]': [String(first._id), String(second._id)] })).toMatchObject({
      ok: true,
      data: { added: 2 },
    });
    expect(await addToSeries({ seriesId: sid, 'testIds[]': [String(first._id)] })).toMatchObject({
      ok: true,
      data: { added: 0 },
    });

    // Add tests offers the tests they run that are not in it yet, ten a page, found by their name.
    await Promise.all([
      ...Array.from({ length: 11 }, (_, i) => mock(teacher, { title: `Sunday paper ${i + 1}` })),
      mock(colleague, { title: 'Sunday paper 12' }),
    ]);
    const offered = await testsToAdd(sid, { q: 'sunday paper', page: 1 });
    expect(offered.total).toBe(11);
    expect(offered.rows).toHaveLength(10);
    expect((await testsToAdd(sid, { q: 'sunday paper', page: 2 })).rows).toHaveLength(1);
    expect((await testsToAdd(sid, { q: 'Sunday paper 7', page: 1 })).rows.map((row) => row.title)).toEqual([
      'Sunday paper 7',
    ]);
    expect((await testsToAdd(sid, { page: 1 })).rows.map((row) => row.id)).not.toContain(String(first._id));

    // A colleague who made none of it finds no series; whoever holds tests.manage runs it, and adds any test.
    await signInAs(colleague);
    await expect(addToSeries({ seriesId: sid, 'testIds[]': [String(theirs._id)] })).rejects.toMatchObject(NOT_FOUND);
    await expect(getSeries(sid, 1)).rejects.toMatchObject(NOT_FOUND);
    expect((await listSeries('own', 1)).rows.map((row) => row.id)).not.toContain(sid);
    await signInAs(admin);
    expect((await listSeries('own', 1)).rows.find((row) => row.id === sid)).toMatchObject({ yours: false, tests: 2 });
    expect(await addToSeries({ seriesId: sid, 'testIds[]': [String(theirs._id)] })).toMatchObject({
      ok: true,
      data: { added: 1 },
    });
    expect(await takeFromSeries({ seriesId: sid, testId: String(theirs._id) })).toMatchObject({ ok: true });
    expect(await takeFromSeries({ seriesId: sid, testId: String(theirs._id) })).toMatchObject({ code: 'NOT_FOUND' });

    // Who takes it: groups and students of this workspace.
    await signInAs(teacher);
    const batch = await group('Batch', student);
    const foreign = await withWorkspace(String(newId()), () => Group.create({ name: 'Theirs', createdBy: newId() }));
    const chosen = { seriesId: sid, to: 'chosen' as const, 'userIds[]': [userIdOf(named)], names: '' };
    expect(await giveSeries({ ...chosen, 'groupIds[]': [String(foreign._id)] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'groupIds[]': ['Choose groups of this workspace.'] },
    });
    expect(await giveSeries({ ...chosen, 'userIds[]': [userIdOf(colleague)] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'userIds[]': ['Choose students of this workspace.'] },
    });
    expect(await giveSeries({ ...chosen, 'groupIds[]': [String(batch._id)] })).toMatchObject({
      ok: true,
      data: { everyone: false, groups: 1, people: 1 },
    });
    expect(await whoTakesSeries(sid, 1)).toMatchObject({
      to: 'chosen',
      groups: [{ id: String(batch._id) }],
      people: { total: 1, rows: [{ name: named.name }] },
      students: 2,
    });
    expect(await TestGrant.find({ seriesId: sid }).lean()).toMatchObject([{ userId: named._id, by: teacher._id }]);

    expect(await publishSeries({ seriesId: sid })).toMatchObject({ ok: true });
    expect(await publishSeries({ seriesId: sid })).toMatchObject({ code: 'CONFLICT' });
    expect(await saveSeries({ seriesId: sid, title: 'NEET 2027', line: 'Every Sunday at ten' })).toMatchObject({
      ok: true,
    });
    expect(await getSeries(sid, 1)).toMatchObject({
      view: 'manage',
      title: 'NEET 2027',
      line: 'Every Sunday at ten',
      status: 'published',
      tests: { total: 2 },
    });
    // To everyone instead: nobody is named any more.
    expect(await giveSeries({ seriesId: sid, to: 'everyone' })).toMatchObject({
      ok: true,
      data: { everyone: true, groups: 0, people: 0 },
    });
    expect(await TestGrant.countDocuments({ seriesId: sid })).toBe(0);
    expect(await whoTakesSeries(sid, 1)).toMatchObject({ to: 'everyone', groups: [], people: { total: 0 } });

    // Those who take it change nothing of it.
    await signInAs(student);
    for (const change of [
      () => saveSeries({ seriesId: sid, title: 'Mine now' }),
      () => addToSeries({ seriesId: sid, 'testIds[]': [String(first._id)] }),
      () => takeFromSeries({ seriesId: sid, testId: String(first._id) }),
      () => giveSeries({ seriesId: sid, to: 'everyone' }),
      () => deleteSeries({ seriesId: sid }),
    ]) {
      await expect(change()).rejects.toMatchObject(NOT_FOUND);
    }
    await expect(whoTakesSeries(sid, 1)).rejects.toMatchObject(NOT_FOUND);

    const log = await AuditLog.find({ entity: 'series', entityId: sid }, { action: 1, actorId: 1 })
      .sort({ _id: 1 })
      .lean();
    expect(log.map((line) => line.action)).toEqual([
      'series.saved',
      'series.saved',
      'series.saved',
      'series.saved',
      'series.given',
      'series.published',
      'series.saved',
      'series.given',
    ]);
    expect(log.filter((line) => line.actorId.equals(admin._id))).toHaveLength(2);

    // Deleted, its tests stay.
    await signInAs(teacher);
    await TestGrant.create({ seriesId: sid, userId: named._id, by: teacher._id, grantedAt: new Date() });
    expect(await deleteSeries({ seriesId: sid })).toMatchObject({ ok: true, data: { next: '/tests/series' } });
    expect(await TestSeries.exists({ _id: sid })).toBeNull();
    expect(await TestGrant.countDocuments({ seriesId: sid })).toBe(0);
    expect(await Assessment.countDocuments({ _id: { $in: [first._id, second._id] } })).toBe(2);
    expect(await AuditLog.exists({ entityId: sid, action: 'series.deleted' })).toBeTruthy();
  });

  it('keeps a workspace to fifty new series a day', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const key = `rl:series:${TEST_WORKSPACE_ID}:${Math.floor(Date.now() / DAY)}`;
    const before = await redis().get(key);
    await redis().set(key, 50, 'PX', DAY);
    await signInAs(teacher);
    expect(await saveSeries({ title: 'One too many' })).toMatchObject({ code: 'RATE_LIMITED' });
    if (before === null) await redis().del(key);
    else await redis().set(key, before, 'PX', DAY);
  });

  it('gives its tests to those it is given to, one added later too, and shows them its timetable', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [inGroup, byName, outside] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const [open, later, draft] = await Promise.all([
      mock(teacher),
      mock(teacher, { opensAt: at(24), closesAt: at(26) }),
      mock(teacher, { status: 'draft', opensAt: at(48), closesAt: at(50) }),
    ]);
    const sid = await newSeries(teacher);
    const batch = await group('Batch', inGroup);
    await addToSeries({ seriesId: sid, 'testIds[]': [String(open._id), String(draft._id)] });
    await giveSeries({
      seriesId: sid,
      to: 'chosen',
      'groupIds[]': [String(batch._id)],
      'userIds[]': [userIdOf(byName)],
      names: '',
    });

    // A series that is not published is nobody's yet.
    expect(await sees(inGroup, open)).toBeNull();
    await expect(getSeries(sid, 1)).rejects.toMatchObject(NOT_FOUND);
    expect((await listSeries('take', 1)).rows.map((row) => row.id)).not.toContain(sid);

    await signInAs(teacher);
    expect(await publishSeries({ seriesId: sid })).toMatchObject({ ok: true });
    for (const student of [inGroup, byName]) {
      expect(await sees(student, open)).toEqual({ given: true, check: 'start' });
      // The timetable, without the draft.
      expect(await getSeries(sid, 1)).toMatchObject({
        view: 'take',
        status: 'published',
        tests: { total: 1, rows: [{ id: String(open._id), state: 'open', counts: true, maxMarks: 100 }] },
      });
      expect((await listSeries('take', 1)).rows.find((row) => row.id === sid)).toMatchObject({
        tests: 1,
        next: { id: String(open._id) },
        mine: null,
      });
      expect((await listTests('take', {}, 1)).rows.map((row) => row.id)).toContain(String(open._id));
    }
    expect(await sees(outside, open)).toBeNull();
    await expect(getSeries(sid, 1)).rejects.toMatchObject(NOT_FOUND);
    expect((await listSeries('take', 1)).rows.map((row) => row.id)).not.toContain(sid);

    // A test added later is theirs too; taken out again, it is not.
    expect(await sees(inGroup, later)).toBeNull();
    await signInAs(teacher);
    expect(await addToSeries({ seriesId: sid, 'testIds[]': [String(later._id)] })).toMatchObject({ ok: true });
    expect(await sees(inGroup, later)).toEqual({ given: true, check: 'not_open' });
    await signInAs(teacher);
    expect(await getSeries(sid, 1)).toMatchObject({
      view: 'manage',
      tests: { total: 3, rows: [{ id: String(open._id) }, { id: String(later._id) }, { id: String(draft._id) }] },
    });
    expect((await listSeries('own', 1)).rows.find((row) => row.id === sid)).toMatchObject({
      yours: true,
      everyone: false,
      groups: 1,
      status: 'published',
      tests: 3,
    });
    expect(await takeFromSeries({ seriesId: sid, testId: String(later._id) })).toMatchObject({ ok: true });
    expect(await sees(inGroup, later)).toBeNull();
  });

  // M20b §10.4. Released: T1 (100 marks), T2 (50), T3 (50); 200 together.
  it('sums up each student’s standing as §10.4 does, and shows a student only their own', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [a, b, c, d, e, f] = await Promise.all(
      ['Asha Rao', 'Bala Iyer', 'Charu Sen', 'Deepa Nair', 'Esha Paul', 'Farid Khan'].map((name) => makeUser({ name })),
    );
    const out = { status: 'results_published' } as const;
    const [t1, t2, t3, notOut, quiz] = await Promise.all([
      mock(teacher, { ...out, maxMarks: 100, opensAt: at(-80), closesAt: at(-79) }),
      mock(teacher, { ...out, maxMarks: 50, opensAt: at(-60), closesAt: at(-59) }),
      mock(teacher, { ...out, maxMarks: 50, opensAt: at(-40), closesAt: at(-39) }),
      mock(teacher, { maxMarks: 100, opensAt: at(-20), closesAt: at(-19) }),
      mock(teacher, { ...out, mode: 'quiz', maxMarks: 10, opensAt: at(-10), closesAt: at(-9) }),
    ]);
    const marks: [Person, (number | null)[], (number | null)[]][] = [
      [a, [80, 40, 25, 60, 10], [60, 50, 0, null, null]],
      [b, [90, null, 45, null, null], []],
      [c, [null, null, null, null, 9], []],
      [d, [70, 45, 30, null, null], []],
      [e, [0, null, null, null, null], []],
      // Not given the series: what they did counts for nobody's place.
      [f, [100, 50, 50, null, null], []],
    ];
    const tests = [t1, t2, t3, notOut, quiz];
    await Submission.create(
      marks.flatMap(([student, totals, percentiles]) =>
        totals.flatMap((total, i) =>
          total === null
            ? []
            : [
                {
                  assessmentId: tests[i]._id,
                  offeringId: null,
                  studentId: student._id,
                  attemptNo: 1,
                  status: 'graded' as const,
                  total,
                  percentile: percentiles[i] ?? null,
                  startedAt: at(-90),
                  deadlineAt: at(-1),
                  submittedAt: at(-2),
                },
              ],
        ),
      ),
    );
    const sid = await newSeries(teacher, 'Sunday Mock Tests');
    const batch = await group('Batch', a, b, c, d, e);
    await addToSeries({ seriesId: sid, 'testIds[]': tests.map((test) => String(test._id)) });
    await giveSeries({ seriesId: sid, to: 'chosen', 'groupIds[]': [String(batch._id)], 'userIds[]': [], names: '' });

    // A draft has no standings.
    await summed(sid);
    expect(await SeriesResult.countDocuments({ seriesId: sid })).toBe(0);
    expect(await publishSeries({ seriesId: sid })).toMatchObject({ ok: true });
    await summed(sid);

    const rowOf = async (student: Person) =>
      SeriesResult.findOne({ seriesId: sid, studentId: student._id }, { _id: 0, computedAt: 0, __v: 0 }).lean();
    const all = { released: 3, maxMarks: 200, of: 4 };
    expect(await rowOf(a)).toMatchObject({
      ...all,
      taken: 3,
      scored: 145,
      overallPct: 72.5,
      averagePct: 70,
      bestPct: 80,
      averagePercentile: 36.67,
      recent: [80, 80, 50],
      rank: 1,
    });
    expect(await rowOf(d)).toMatchObject({
      ...all,
      taken: 3,
      scored: 145,
      overallPct: 72.5,
      averagePct: 73.33,
      bestPct: 90,
      averagePercentile: null,
      recent: [70, 90, 60],
      rank: 1,
    });
    expect(await rowOf(b)).toMatchObject({
      ...all,
      taken: 2,
      scored: 135,
      overallPct: 67.5,
      averagePct: 90,
      bestPct: 90,
      recent: [90, 90],
      rank: 3,
    });
    expect(await rowOf(e)).toMatchObject({
      ...all,
      taken: 1,
      scored: 0,
      overallPct: 0,
      averagePct: 0,
      bestPct: 0,
      rank: 4,
    });
    expect(await rowOf(c)).toMatchObject({
      ...all,
      taken: 0,
      scored: 0,
      overallPct: 0,
      averagePct: null,
      bestPct: null,
      recent: [],
      rank: null,
    });
    expect(await rowOf(f)).toBeNull();
    expect(await SeriesResult.countDocuments({ seriesId: sid })).toBe(5);

    // Whoever manages it: in order of place, those who took none last; found by name or by a whole address.
    await signInAs(teacher);
    const results = await seriesResults(sid, { page: 1 });
    expect(results.total).toBe(5);
    // The two who share first place come in either order.
    expect(
      results.rows
        .slice(0, 2)
        .map((row) => [row.name, row.rank])
        .sort(),
    ).toEqual([
      ['Asha Rao', 1],
      ['Deepa Nair', 1],
    ]);
    expect(results.rows.slice(2).map((row) => [row.name, row.rank])).toEqual([
      ['Bala Iyer', 3],
      ['Esha Paul', 4],
      ['Charu Sen', null],
    ]);
    expect((await seriesResults(sid, { q: 'Bala', page: 1 })).rows).toMatchObject([
      { name: 'Bala Iyer', contact: b.email, overallPct: 67.5 },
    ]);
    expect((await seriesResults(sid, { q: d.email, page: 1 })).rows.map((row) => row.name)).toEqual(['Deepa Nair']);
    expect((await seriesResults(sid, { q: 'Farid', page: 1 })).total).toBe(0);
    // One student's tests, the latest first; the one not taken has no marks.
    expect(await studentSeriesResult(sid, String(b._id), 1)).toMatchObject({
      name: 'Bala Iyer',
      contact: b.email,
      line: { rank: 3, of: 4, scored: 135 },
      tests: {
        total: 3,
        rows: [
          { id: String(t3._id), maxMarks: 50, total: 45, pct: 90 },
          { id: String(t2._id), maxMarks: 50, total: null, pct: null },
          { id: String(t1._id), maxMarks: 100, total: 90, pct: 90 },
        ],
      },
    });

    // The whole series after T3, from the rows above: A 72.5, D 72.5, B 67.5 and E 0 took one, C none.
    expect((await getSeries(sid, 1)).figures).toMatchObject({
      took: 4,
      none: 1,
      averagePct: 53.13,
      bestPct: 72.5,
      after: t3.title,
    });

    // A student: their own line and marks, and nobody else's; no marks for a test whose results are not out.
    await signInAs(a);
    expect(await getSeries(sid, 1)).toMatchObject({
      view: 'take',
      mine: { overallPct: 72.5, rank: 1, of: 4, taken: 3, released: 3, bestPct: 80 },
      figures: null,
      tests: {
        total: 5,
        rows: [
          { id: String(t1._id), mark: 80 },
          { id: String(t2._id), mark: 40 },
          { id: String(t3._id), mark: 25 },
          { id: String(notOut._id), mark: null },
          { id: String(quiz._id), mark: 10, counts: false },
        ],
      },
    });
    expect((await listSeries('take', 1)).rows.find((row) => row.id === sid)).toMatchObject({
      mine: { rank: 1, of: 4 },
    });
    await expect(seriesResults(sid, { page: 1 })).rejects.toMatchObject(NOT_FOUND);
    await expect(studentSeriesResult(sid, String(b._id), 1)).rejects.toMatchObject(NOT_FOUND);
    // Their own tests, under My results: T3's 25 of 50, T2's 40 of 50, T1's 80 of 100.
    expect(await studentSeriesResult(sid, null, 1)).toMatchObject({
      name: 'Asha Rao',
      line: { rank: 1, of: 4 },
      tests: {
        total: 3,
        rows: [
          { id: String(t3._id), total: 25, pct: 50 },
          { id: String(t2._id), total: 40, pct: 80 },
          { id: String(t1._id), total: 80, pct: 80 },
        ],
      },
    });
    await signInAs(f);
    await expect(getSeries(sid, 1)).rejects.toMatchObject(NOT_FOUND);
    await expect(studentSeriesResult(sid, null, 1)).rejects.toMatchObject(NOT_FOUND);

    // Run again, the same rows, the same records.
    const rows = () => SeriesResult.find({ seriesId: sid }, { computedAt: 0 }).sort({ _id: 1 }).lean();
    const first = await rows();
    await summed(sid);
    expect(await rows()).toEqual(first);

    // The ranks of a test worked out again: its series are asked to follow.
    const stats = await computeQueue().add(
      'testStats',
      { assessmentId: String(t1._id) },
      { jobId: `stats-${newId()}` },
    );
    await stats.waitUntilFinished(queueEvents);
    const asked = await computeQueue().getJobs(['waiting', 'delayed', 'prioritized', 'active', 'completed']);
    expect(
      asked.some((job) => job.name === 'seriesSummary' && 'seriesId' in job.data && job.data.seriesId === sid),
    ).toBe(true);

    // Someone no longer given it has no row, and is in nobody's count.
    await Membership.updateOne({ userId: e._id }, { $pull: { groupIds: batch._id } });
    await summed(sid);
    expect(await rowOf(e)).toBeNull();
    expect(await rowOf(b)).toMatchObject({ rank: 3, of: 3 });
    expect(await rowOf(c)).toMatchObject({ rank: null, of: 3 });

    // Deleted: the standings go, the tests and what was done in them stay.
    await signInAs(teacher);
    expect(await deleteSeries({ seriesId: sid })).toMatchObject({ ok: true });
    await summed(sid);
    expect(await SeriesResult.countDocuments({ seriesId: sid })).toBe(0);
    expect(await Assessment.countDocuments({ _id: { $in: tests.map((test) => test._id) } })).toBe(5);
    expect(await Submission.countDocuments({ assessmentId: t1._id })).toBe(5);
  });
});
