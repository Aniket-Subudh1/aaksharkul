import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Types } from 'mongoose';
import { setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { startAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { giveTest } from '@/app/(app)/tests/actions';
import { giveSeries } from '@/app/(app)/tests/series/actions';
import { givenToViewer } from '@/lib/auth/access';
import {
  getAssessmentPage,
  listOfferingAssessments,
  listSubmissions,
  listTests,
  takesAnyTest,
} from '@/lib/data/assessments';
import { takersOf } from '@/lib/data/members';
import { getSeries, listSeries } from '@/lib/data/series';
import { runsToGive, whoTakes, whoTakesSeries } from '@/lib/data/test-people';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { SeriesResult } from '@/lib/models/series-result';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { Workspace } from '@/lib/models/workspace';
import { istDayKey } from '@/lib/domain/time';
import { computeQueue, mailQueue } from '@/lib/queue';
import { pageSize } from '@/lib/schemas/common';
import { KIND_MODULES, type ModuleKey } from '@/lib/schemas/modules';
import type { Permission } from '@/lib/schemas/permissions';
import { withWorkspace } from '@/lib/tenancy';
import { seriesSummary } from '@/worker/jobs/series-summary';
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

// M23 T7 (INS-05; J8, §6.2): a test and a series given to batches.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);
let n = 0;

type Person = Awaited<ReturnType<typeof makeUser>>;
type Doc = { _id: Types.ObjectId };
const idOf = (doc: Doc) => String(doc._id);
let admin: Person;

const modulesAre = (modules: readonly ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...modules], kind: 'institute' } });

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, Enrollment, Membership, SeriesResult, TestGrant, TestSeries].map((m) => m.createIndexes()),
  );
  admin = await makeUser({ presets: ['admin'] });
});
beforeEach(() => modulesAre(KIND_MODULES.institute));
afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

const batch = (teacher?: Doc) =>
  makeOffering({
    title: `JEE ${++n}`,
    termId: null,
    intakeId: null,
    departmentId: null,
    facultyIds: teacher ? [teacher._id] : [],
  });
async function studentsIn(...runs: Doc[]): Promise<Person> {
  const student = await makeUser();
  for (const run of runs) await enroll(run._id, student._id);
  return student;
}
const mock = (owner: Doc, over = {}) =>
  makeAssessment({
    offeringId: null,
    ownerIds: [owner._id],
    mode: 'written_test',
    title: `Mock ${++n}`,
    maxMarks: 100,
    createdBy: owner._id,
    ...over,
  });
const forBatches = (...runs: Doc[]) => ({
  givenTo: { everyone: false, groupIds: [], batchIds: runs.map((run) => run._id) },
});

// Someone with a role of the workspace's own making, limited to some batches.
async function withRole(permissions: Permission[], ...runs: Doc[]): Promise<Person> {
  const role = await Role.create({ name: `Role ${++n}`, description: 'x', permissions, createdBy: newId() });
  const person = await makeUser();
  const scope = { schoolIds: [], departmentIds: [], batchIds: runs.map((run) => run._id) };
  await Membership.updateOne({ userId: person._id }, { $set: { roleIds: [role._id], scope } });
  return person;
}

// What a student finds on a test's page, and whether their list has it.
async function sees(student: Person, test: Doc) {
  await signInAs(student);
  const listed = (await listTests('take', {}, 1)).rows.some((row) => row.id === idOf(test));
  const given = await getAssessmentPage(idOf(test)).then(
    (page) => page.view === 'student' && page.given,
    () => null,
  );
  return { listed, given };
}
const theirs = { listed: true, given: true };
const nothing = { listed: false, given: null };

describe('a test given to a batch', () => {
  it('is for whoever learns in it, from the day they join, and for nobody of another batch', async () => {
    const [morning, evening] = [await batch(), await batch()];
    const [asha, ravi] = [await studentsIn(morning), await studentsIn(evening)];
    const test = await mock(admin, forBatches(morning));
    expect(await sees(asha, test)).toEqual(theirs);
    expect(await takesAnyTest(await viewerOf(asha))).toBe(true);
    expect(await startAttempt({ assessmentId: idOf(test), agree: 'true' })).toMatchObject({ ok: true });
    expect(await sees(ravi, test)).toEqual(nothing);
    expect(await takesAnyTest(await viewerOf(ravi))).toBe(false);
    // Ravi joins the morning batch too.
    await enroll(morning._id, ravi._id);
    expect(await sees(ravi, test)).toEqual(theirs);
  });

  it('is found among thousands without reading the others', async () => {
    const run = await batch();
    const student = await studentsIn(run);
    const group = await Group.create({ name: `Evening ${++n}`, createdBy: newId() });
    await Membership.updateOne({ userId: student._id }, { $set: { groupIds: [group._id] } });
    const test = await mock(admin, forBatches(run));
    const given = await givenToViewer(await viewerOf(student));
    expect(given.map((clause) => Object.keys(clause)[0])).toEqual([
      'givenTo.everyone',
      'givenTo.groupIds',
      'givenTo.batchIds',
    ]);
    const { insertedIds } = await Assessment.collection.insertMany(
      Array.from({ length: 2_000 }, (_, i) => ({
        ...test.toObject(),
        _id: newId(),
        title: `Nobody’s ${i}`,
        givenTo: { everyone: false, groupIds: [], batchIds: [] },
      })),
    );
    const list = Assessment.find({
      offeringId: null,
      status: { $ne: 'draft' },
      $or: [{ _id: { $in: [newId()] } }, ...given, { 'chances.userIds': student._id }],
    }).sort({ closesAt: -1, _id: -1 });
    const plan = JSON.stringify(await list.clone().explain('executionStats'));
    expect(Number(/"totalDocsExamined":(\d+)/.exec(plan)?.[1])).toBeLessThan(50);
    expect((await list.lean()).map((one) => String(one._id))).toContain(idOf(test));
    await Assessment.deleteMany({ _id: { $in: Object.values(insertedIds) } });
  });

  it('is taken away with the place in the batch, but for what was begun', async () => {
    const run = await batch();
    const [early, late] = [await studentsIn(run), await studentsIn(run)];
    const test = await mock(admin, { ...forBatches(run), attemptsAllowed: 2 });
    await signInAs(late);
    expect(await startAttempt({ assessmentId: idOf(test), agree: 'true' })).toMatchObject({ ok: true });
    await signInAs(admin);
    for (const student of [early, late]) {
      const place = await Enrollment.findOne({ offeringId: run._id, studentId: student._id }).lean();
      const left = await setEnrollmentStatus({
        offeringId: idOf(run),
        enrollmentId: String(place?._id),
        status: 'dropped',
      });
      expect(left).toMatchObject({ ok: true });
    }
    expect(await sees(early, test)).toEqual(nothing);
    expect(await sees(late, test)).toEqual({ listed: true, given: false });
  });

  it('closes when the time paid for in the batch is over, and says when that was', async () => {
    const run = await batch();
    const [over, running] = [await studentsIn(run), await studentsIn(run)];
    const test = await mock(admin, { ...forBatches(run), attemptsAllowed: 2 });
    await Enrollment.updateOne({ studentId: running._id }, { $set: { accessUntil: at(24) } });
    expect(await sees(running, test)).toEqual(theirs);
    await signInAs(over);
    expect(await startAttempt({ assessmentId: idOf(test), agree: 'true' })).toMatchObject({ ok: true });
    await Submission.updateOne({ studentId: over._id }, { $set: { status: 'submitted', submittedAt: new Date() } });
    await Enrollment.updateOne({ studentId: over._id }, { $set: { accessUntil: at(-1) } });
    expect(await sees(over, test)).toEqual({ listed: true, given: false });
    expect(await startAttempt({ assessmentId: idOf(test), agree: 'true' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('Your access ended on'),
    });
  });

  it('reaches, for the worker, each of them once a batch and nobody suspended, in batches of more than a page', async () => {
    const [big, small] = [await batch(), await batch()];
    const both = await studentsIn(big, small);
    const [suspended, dropped, over] = [await studentsIn(small), await studentsIn(small), await studentsIn(small)];
    await Membership.updateOne({ userId: suspended._id }, { $set: { status: 'suspended' } });
    await Enrollment.updateOne({ studentId: dropped._id }, { $set: { status: 'dropped' } });
    await Enrollment.updateOne({ studentId: over._id }, { $set: { accessUntil: at(-1) } });
    const many = Array.from({ length: 1_001 }, () => newId());
    await Membership.insertMany(many.map((userId, i) => ({ userId, name: `S ${i}`, addedBy: userId })));
    await Enrollment.insertMany(many.map((studentId) => ({ offeringId: big._id, studentId })));
    const reached: string[] = [];
    let pages = 0;
    for await (const ids of takersOf({ batchIds: [big._id, small._id] })) {
      expect(ids.length).toBeLessThanOrEqual(500);
      reached.push(...ids.map(String));
      pages++;
    }
    expect(pages).toBe(4);
    expect(reached.toSorted()).toEqual([...many.map(String), idOf(both), idOf(both)].toSorted());
  });
});

describe('giving a test to batches (§6.2)', () => {
  const batchesOf = async (test: Doc) => (await Assessment.findById(test._id).lean())?.givenTo?.batchIds.map(String);

  it('counts each student once, and keeps the change in the activity log', async () => {
    const [a, b] = [await batch(), await batch()];
    const [both, one, named] = [await studentsIn(a, b), await studentsIn(a), await makeUser()];
    const group = await Group.create({ name: `Evening ${++n}`, createdBy: newId() });
    await Membership.updateMany({ userId: { $in: [one._id, named._id] } }, { $set: { groupIds: [group._id] } });
    const test = await mock(admin);
    await signInAs(admin);
    const to = { assessmentId: idOf(test), to: 'chosen' as const };
    const given = await giveTest({
      ...to,
      'groupIds[]': [idOf(group)],
      'batchIds[]': [idOf(a), idOf(b)],
      'userIds[]': [idOf(both)],
    });
    expect(given).toEqual({ ok: true, data: { everyone: false, groups: 1, batches: 2, people: 1 } });
    expect(await whoTakes(idOf(test), 1)).toMatchObject({
      to: 'chosen',
      batches: [
        { id: idOf(a), name: a.title },
        { id: idOf(b), name: b.title },
      ],
      students: 3,
    });
    expect((await listTests('own', { q: test.title }, 1)).rows).toMatchObject([{ groups: 1, batches: 2 }]);
    expect(await giveTest({ ...to, 'batchIds[]': [idOf(b)] })).toMatchObject({ ok: true });
    expect(await whoTakes(idOf(test), 1)).toMatchObject({ to: 'chosen', groups: [], students: 1 });
    // For everyone, and then for nobody without a link: no batch is kept.
    expect(await giveTest({ ...to, to: 'everyone' })).toMatchObject({ ok: true });
    expect(await batchesOf(test)).toEqual([]);
    const log = await AuditLog.find({ entityId: test._id, action: 'test.given' }).sort({ at: 1 }).lean();
    expect(log.map((row) => [row.before.batches, row.after.batches])).toEqual([
      [0, 2],
      [2, 1],
      [1, 0],
    ]);
  });

  it('is for a batch within reach: one’s own to teach or assist, or in one’s part of the workspace', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [taught, assisted, other] = [await batch(teacher), await batch(), await batch()];
    await assisted.updateOne({ $set: { assistantIds: [teacher._id] } });
    const test = await mock(teacher);
    const give = (...runs: Doc[]) => giveTest({ assessmentId: idOf(test), to: 'chosen', 'batchIds[]': runs.map(idOf) });
    await signInAs(teacher);
    expect(await give(taught, assisted)).toMatchObject({ ok: true });
    expect(await give(taught, other)).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'batchIds[]': ['Choose only a batch you look after.'] },
    });
    expect(await batchesOf(test)).toEqual([idOf(taught), idOf(assisted)]);

    // Someone who manages the tests of two batches gives any test to those two, and leaves the others it has.
    const keeper = await withRole(['tests.manage'], assisted, other);
    await signInAs(keeper);
    expect(await give(taught, other)).toMatchObject({ ok: true });
    expect(await batchesOf(test)).toEqual([idOf(taught), idOf(other)]);
    const far = await batch();
    expect(await give(taught, far)).toMatchObject({ code: 'VALIDATION' });

    // The teacher now sees it given to a batch that is not theirs, and may keep it.
    await signInAs(teacher);
    expect(await give(other)).toMatchObject({ ok: true });
    expect(await batchesOf(test)).toEqual([idOf(other)]);
    expect(await give(taught)).toMatchObject({ ok: true });
    expect(await give(taught, other)).toMatchObject({ code: 'VALIDATION' });
  });

  it('offers the batches on now or to come that one may give it to, and those it has whatever they are', async () => {
    const [teacher, colleague] = [await makeUser({ presets: ['teacher'] }), await makeUser({ presets: ['teacher'] })];
    const mine = async (from: number | null, to: number | null, over = {}) => {
      const run = await batch(teacher);
      const days = { startsOn: from === null ? null : at(24 * from), endsOn: to === null ? null : at(24 * to) };
      await run.updateOne({ $set: { ...days, ...over } });
      return { ...run.toObject(), ...days };
    };
    const [now, soon, ended, always] = [
      await mine(-9, 60),
      await mine(5, 90),
      await mine(-90, -3),
      await mine(null, null),
    ];
    const [had, theirs] = [await mine(-99, -9), await batch(colleague)];
    await studentsIn(now, soon);
    const gone = await studentsIn(now);
    await Enrollment.updateOne({ studentId: gone._id }, { $set: { status: 'dropped' } });
    const expired = await studentsIn(now);
    await Enrollment.updateOne({ studentId: expired._id }, { $set: { accessUntil: at(-1) } });
    const test = await mock(teacher, forBatches(had, theirs));
    const offered = async () => (await runsToGive({ assessmentId: idOf(test) })).map((run) => run.id);

    await signInAs(teacher);
    const list = await runsToGive({ assessmentId: idOf(test) });
    expect(list.map((run) => run.id)).toEqual([had, theirs, soon, now, always].map(idOf));
    expect(list.some((run) => run.id === idOf(ended))).toBe(false);
    expect(list[3]).toEqual({
      id: idOf(now),
      title: now.title,
      students: 1,
      startsOn: istDayKey(at(24 * -9)),
      endsOn: istDayKey(at(24 * 60)),
    });
    expect(list[4]).toMatchObject({ students: 0, startsOn: null, endsOn: null });
    // Saved as it was offered, it keeps what it had.
    expect(
      await giveTest({ assessmentId: idOf(test), to: 'chosen', 'batchIds[]': [idOf(had), idOf(theirs), idOf(soon)] }),
    ).toMatchObject({ data: { batches: 3 } });
    // Taken away, the other teacher's batch is not offered again, nor the ended one.
    await giveTest({ assessmentId: idOf(test), to: 'chosen', 'batchIds[]': [idOf(soon)] });
    expect(await offered()).toEqual([soon, now, always].map(idOf));

    // A series the same way; neither for whoever only takes it, nor where batches are off.
    const series = await TestSeries.create({ title: `Series ${++n}`, createdBy: teacher._id, ...forBatches(ended) });
    expect((await runsToGive({ seriesId: idOf(series) })).map((run) => run.id)).toEqual(
      [ended, soon, now, always].map(idOf),
    );
    await modulesAre(KIND_MODULES.institute.filter((key) => key !== 'batches'));
    expect(await offered()).toEqual([]);
    await modulesAre(KIND_MODULES.institute);
    await signInAs(colleague);
    await expect(offered()).rejects.toMatchObject(NOT_FOUND);
  });

  it('counts, among its hand-ins, everyone who can take it by any way in, each once', async () => {
    const run = await batch();
    // The first is in the batch alone.
    await studentsIn(run);
    const [both, byBatch, byGroup, byName, bySeries, gone] = [
      await studentsIn(run),
      await studentsIn(run),
      ...(await Promise.all(Array.from({ length: 4 }, () => makeUser()))),
    ];
    const group = await Group.create({ name: `Evening ${++n}`, createdBy: newId() });
    const inGroup = { userId: { $in: [both._id, byGroup._id] } };
    await Membership.updateMany(inGroup, { $set: { groupIds: [group._id] } });
    const givenTo = { everyone: false, groupIds: [group._id], batchIds: [run._id] };
    const test = await mock(admin, { givenTo });
    const series = await TestSeries.create({
      title: `Series ${++n}`,
      testIds: [test._id],
      status: 'published',
      createdBy: admin._id,
    });
    const grant = { grantedAt: new Date(), by: admin._id };
    await TestGrant.create({ ...grant, userId: byName._id, assessmentId: test._id });
    await TestGrant.create({ ...grant, userId: byBatch._id, assessmentId: test._id });
    await TestGrant.create({ ...grant, userId: gone._id, assessmentId: test._id, accessUntil: at(-1) });
    await TestGrant.create({ ...grant, userId: bySeries._id, seriesId: series._id });
    const reach = async (of: Doc) => (await listSubmissions(idOf(of), {}, 1)).counts.enrolled;
    await signInAs(admin);
    expect(await reach(test)).toBe(6);
    // A series not yet published gives nothing, and a test given to nobody is for nobody.
    await series.updateOne({ $set: { status: 'draft' } });
    expect(await reach(test)).toBe(5);
    expect(await reach(await mock(admin))).toBe(0);
    // A course's own test is for its students.
    expect(await reach(await makeAssessment({ offeringId: run._id }))).toBe(3);
  });

  it('takes at most 20 of them, and none of another workspace', async () => {
    const test = await mock(admin);
    await signInAs(admin);
    const runs = await Promise.all(Array.from({ length: 21 }, () => batch()));
    const give = (ids: string[]) => giveTest({ assessmentId: idOf(test), to: 'chosen', 'batchIds[]': ids });
    expect(await give(runs.map(idOf))).toMatchObject({ code: 'VALIDATION' });
    expect(await give(runs.slice(0, 20).map(idOf))).toMatchObject({ ok: true });
    const owner = await makeUser({ presets: ['teacher'] });
    const account = { id: idOf(owner), name: owner.name, email: owner.email };
    const elsewhere = await createWorkspaceFor(account, `Elsewhere ${n}`);
    const theirRun = await withWorkspace(elsewhere.id, () => batch());
    expect(await give([idOf(theirRun)])).toMatchObject({ code: 'VALIDATION' });
    expect(await batchesOf(test)).toHaveLength(20);
  });

  it('leaves the batches as they are where batches are off, unless it is given to everyone', async () => {
    const run = await batch();
    const student = await studentsIn(run);
    const test = await mock(admin, forBatches(run));
    await modulesAre(KIND_MODULES.institute.filter((key) => key !== 'batches'));
    await signInAs(admin);
    const named = await makeUser();
    const to = { assessmentId: idOf(test), to: 'chosen' as const };
    expect(await giveTest({ ...to, 'userIds[]': [idOf(named)] })).toMatchObject({ data: { batches: 1, people: 1 } });
    expect(await giveTest({ ...to, 'batchIds[]': [idOf(await batch())] })).toMatchObject({ data: { batches: 1 } });
    expect(await batchesOf(test)).toEqual([idOf(run)]);
    expect(await sees(student, test)).toEqual(theirs);
    await signInAs(admin);
    expect(await giveTest({ ...to, to: 'everyone' })).toMatchObject({ data: { batches: 0 } });
  });
});

describe('a series given to two batches', () => {
  it('is for the students of both, ranked together, each once', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const [a, b, c] = [await batch(teacher), await batch(teacher), await batch()];
    const [asha, bala, charu, both, suspended] = [
      await studentsIn(a),
      await studentsIn(b),
      await studentsIn(c),
      await studentsIn(a, b),
      await studentsIn(a),
    ];
    await Membership.updateOne({ userId: suspended._id }, { $set: { status: 'suspended' } });
    const test = await mock(teacher, { status: 'results_published', opensAt: at(-3), closesAt: at(-2) });
    const marks: [Person, number][] = [
      [asha, 60],
      [bala, 90],
      [charu, 100],
      [both, 60],
      [suspended, 95],
    ];
    await Submission.create(
      marks.map(([student, total]) => ({
        assessmentId: test._id,
        offeringId: null,
        studentId: student._id,
        attemptNo: 1,
        status: 'graded' as const,
        total,
        startedAt: at(-3),
        deadlineAt: at(-2),
        submittedAt: at(-2),
      })),
    );
    const series = await TestSeries.create({
      title: `Mocks ${++n}`,
      testIds: [test._id],
      status: 'published',
      createdBy: teacher._id,
    });
    await signInAs(teacher);
    const to = { seriesId: idOf(series), to: 'chosen' as const };
    expect(await giveSeries({ ...to, 'batchIds[]': [idOf(a), idOf(c)] })).toMatchObject({ code: 'VALIDATION' });
    expect(await giveSeries({ ...to, 'batchIds[]': [idOf(a), idOf(b)] })).toEqual({
      ok: true,
      data: { everyone: false, groups: 0, batches: 2, people: 0 },
    });
    expect(await whoTakesSeries(idOf(series), 1)).toMatchObject({
      to: 'chosen',
      batches: [{ id: idOf(a) }, { id: idOf(b) }],
    });
    expect((await listSeries('own', 1)).rows.find((row) => row.id === idOf(series))).toMatchObject({ batches: 2 });

    await seriesSummary({ seriesId: idOf(series) }, new Date());
    const rows = await SeriesResult.find({ seriesId: series._id }).lean();
    expect(new Map(rows.map((row) => [String(row.studentId), [row.rank, row.of]]))).toEqual(
      new Map([
        [idOf(bala), [1, 3]],
        [idOf(asha), [2, 3]],
        [idOf(both), [2, 3]],
      ]),
    );

    for (const [student, reached] of [
      [asha, true],
      [bala, true],
      [charu, false],
    ] as const) {
      await signInAs(student);
      expect((await listSeries('take', 1)).rows.some((row) => row.id === idOf(series))).toBe(reached);
      const page = getSeries(idOf(series), 1);
      if (reached) expect(await page).toMatchObject({ view: 'take', tests: { total: 1 } });
      else await expect(page).rejects.toMatchObject(NOT_FOUND);
    }
    // One test of it, by the series alone.
    const next = await mock(teacher);
    await TestSeries.updateOne({ _id: series._id }, { $push: { testIds: next._id } });
    expect(await sees(bala, next)).toEqual(theirs);
    expect(await sees(charu, next)).toEqual(nothing);
  });

  it('that was bought for a time leaves the lists once the time is over', async () => {
    const student = await makeUser();
    const [alone, inSeries] = [await mock(admin), await mock(admin)];
    const series = await TestSeries.create({
      title: `Sold ${++n}`,
      testIds: [inSeries._id],
      status: 'published',
      createdBy: admin._id,
    });
    const grant = { userId: student._id, orderId: newId(), grantedAt: new Date(), accessUntil: at(1) };
    await TestGrant.create({ ...grant, assessmentId: alone._id });
    await TestGrant.create({ ...grant, seriesId: series._id });
    const seriesListed = async () => (await listSeries('take', 1)).rows.map((row) => row.id);
    expect([await sees(student, alone), await sees(student, inSeries)]).toEqual([theirs, theirs]);
    expect(await seriesListed()).toEqual([idOf(series)]);
    await TestGrant.updateMany({ userId: student._id }, { $set: { accessUntil: at(-1) } });
    expect([await sees(student, alone), await sees(student, inSeries)]).toEqual([nothing, nothing]);
    expect(await seriesListed()).toEqual([]);
  });
});

describe('a batch’s own list of tests (J8)', () => {
  it('is, for a learner, their schedule: the next to open first, then what has closed, the latest first', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const run = await batch(teacher);
    const student = await studentsIn(run);
    // Hours from now that each opens and closes: two pages, the first ending among those that have closed.
    const windows: [name: string, opens: number, closes: number][] = [
      ['next week', 170, 172],
      ['open, closes last', -5, 300],
      ['open, closes first', -4, 2],
      ['tomorrow', 24, 26],
      ...Array.from({ length: pageSize }, (_, i): [string, number, number] => [`closed ${i}`, -40 - i, -30 - i]),
    ];
    for (const [title, opens, closes] of windows) {
      const over = { title, opensAt: at(opens), closesAt: at(closes) };
      await (title === 'tomorrow'
        ? mock(teacher, { ...forBatches(run), ...over })
        : makeAssessment({ ...over, offeringId: run._id }));
    }
    const titles = async (page: number, filter = {}) =>
      (await listOfferingAssessments(idOf(run), filter, page)).rows.map((row) => row.title);
    const closed = Array.from({ length: pageSize }, (_, i) => `closed ${i}`);
    const ahead = ['open, closes last', 'open, closes first', 'tomorrow', 'next week'];
    await signInAs(student);
    expect(await titles(1)).toEqual([...ahead, ...closed.slice(0, pageSize - 4)]);
    expect(await titles(2)).toEqual(closed.slice(pageSize - 4));
    expect(await titles(1, { state: 'upcoming' })).toEqual(['tomorrow', 'next week']);
    // Whoever teaches it keeps the latest to close first.
    await signInAs(teacher);
    expect((await titles(1)).slice(0, 4)).toEqual(['open, closes last', 'next week', 'tomorrow', 'open, closes first']);
  });

  it('has its quizzes and the tests given to it, each with what the viewer may do there', async () => {
    const [teacher, colleague, helper] = await Promise.all(
      Array.from({ length: 3 }, () => makeUser({ presets: ['teacher'] })),
    );
    const run = await batch(teacher);
    await run.updateOne({ $push: { facultyIds: helper._id } });
    const student = await studentsIn(run);
    const quiz = await makeAssessment({ offeringId: run._id, title: 'Quiz', closesAt: at(3) });
    const mine = await mock(teacher, { ...forBatches(run), title: 'Mine', closesAt: at(5), helperIds: [helper._id] });
    const draft = await mock(teacher, { ...forBatches(run), title: 'Draft', closesAt: at(4), status: 'draft' });
    const theirTest = await mock(colleague, { ...forBatches(run), title: 'Theirs', closesAt: at(2) });
    await mock(colleague, { ...forBatches(run), title: 'Their draft', status: 'draft' });
    await mock(teacher, { ...forBatches(await batch()), title: 'Another batch’s' });
    await Submission.create({
      assessmentId: mine._id,
      offeringId: null,
      studentId: student._id,
      attemptNo: 1,
      status: 'submitted',
      startedAt: at(-1),
      deadlineAt: at(1),
      submittedAt: new Date(),
    });
    const series = await TestSeries.create([
      { title: 'Series', status: 'published', createdBy: teacher._id, ...forBatches(run) },
      { title: 'Series draft', status: 'draft', createdBy: teacher._id, ...forBatches(run) },
      { title: 'Their series', status: 'published', createdBy: colleague._id, ...forBatches(run) },
    ]);

    const asSeen = async (person: Person, filter = {}) => {
      await signInAs(person);
      const list = await listOfferingAssessments(idOf(run), filter, 1);
      expect(list.total).toBe(list.rows.length);
      return {
        series: list.series.map((one) => one.title),
        rows:
          list.view === 'teacher'
            ? list.rows.map((row) => [row.title, row.own, row.edits, row.counts])
            : list.rows.map((row) => [row.title, row.own, row.mine.status]),
      };
    };
    const [none, one] = [
      { handedIn: 0, toGrade: 0 },
      { handedIn: 1, toGrade: 1 },
    ];
    expect(await asSeen(teacher)).toEqual({
      series: [series[0].title],
      rows: [
        [mine.title, true, true, one],
        [draft.title, true, true, none],
        [quiz.title, false, true, none],
        [theirTest.title, true, false, null],
      ],
    });
    expect(await asSeen(helper)).toEqual({
      series: [],
      rows: [
        [mine.title, true, false, one],
        [quiz.title, false, true, none],
        [theirTest.title, true, false, null],
      ],
    });
    expect((await asSeen(admin)).rows).toHaveLength(5);
    expect((await asSeen(admin)).series).toEqual(['Their series', 'Series']);
    expect(await asSeen(student)).toEqual({
      series: ['Their series', 'Series'],
      rows: [
        [quiz.title, false, 'not_started'],
        [mine.title, true, 'submitted'],
        [theirTest.title, true, 'not_started'],
      ],
    });
    // The filters hold for both kinds, and records are the class's own.
    expect((await asSeen(teacher, { state: 'draft' })).rows).toEqual([[draft.title, true, true, none]]);
    expect((await asSeen(teacher, { q: 'the' })).rows).toEqual([[theirTest.title, true, false, null]]);
    expect((await asSeen(student, { state: 'open', mode: 'quiz' })).rows).toHaveLength(1);
    expect((await asSeen(student, { state: 'draft' })).rows).toEqual([]);
    expect(await asSeen(student, { records: true })).toEqual({ series: [], rows: [] });

    // Their paid time over, or tests off: the class's own alone.
    await modulesAre(KIND_MODULES.institute.filter((key) => key !== 'tests'));
    expect(await asSeen(teacher)).toEqual({ series: [], rows: [[quiz.title, false, true, none]] });
    await modulesAre(KIND_MODULES.institute);
    await Enrollment.updateOne({ studentId: student._id }, { $set: { accessUntil: at(-1) } });
    expect(await asSeen(student)).toEqual({ series: [], rows: [[quiz.title, false, 'not_started']] });
  });
});
