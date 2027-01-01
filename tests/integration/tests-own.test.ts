import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnyKeys, Types } from 'mongoose';
import {
  addFromBank,
  extendAttempts,
  gradeSubmission,
  publishAssessment,
  publishResults,
  saveItem,
  saveSection,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { findPeople } from '@/app/(app)/meetings/actions';
import { giveTest, setHelpers } from '@/app/(app)/tests/actions';
import { correctItem, giveChance, takeBackChance, takeBackCorrection } from '@/app/(app)/tests/[aid]/actions';
import { copyToShared, deleteBankItem, saveBankItem } from '@/app/(app)/tests/bank/actions';
import { startAttempt, submitAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { getAssessmentPage, getBuilder, getSubmissionForGrading, listTests } from '@/lib/data/assessments';
import { handInAttempts } from '@/lib/data/attempts';
import { getBank, pickFromBank } from '@/lib/data/bank';
import { correctionEffect } from '@/lib/data/corrections';
import { whoTakes } from '@/lib/data/test-people';
import { listLinks } from '@/lib/data/test-links';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Paper } from '@/lib/models/paper';
import { Role } from '@/lib/models/role';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestLink } from '@/lib/models/test-link';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { ASSESSMENT_LIMITS, CorrectItem } from '@/lib/schemas/assessment';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import {
  makeAssessment,
  makeOffering,
  makeUser,
  newId,
  openedMarks,
  paperFields,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';

// M20b (TST-02, TST-03): a test on its own belongs to the workspace. Who takes it, who runs it, who helps, and the
// shared question bank.
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const prompt = (text: string) => JSON.stringify(doc(text));
let n = 0;

let worker: ReturnType<typeof startComputeWorker>;
let queueEvents: QueueEvents;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, AuditLog, BankItem, Group, Notification, Paper, Submission, TestGrant, TestLink, TestSeries].map(
      async (m) => {
        await m.createCollection();
        await m.createIndexes();
      },
    ),
  );
  worker = startComputeWorker(env().REDIS_URL);
  queueEvents = new QueueEvents('compute', { connection: new Redis(env().REDIS_URL, { maxRetriesPerRequest: null }) });
  await queueEvents.waitUntilReady();
});

afterAll(async () => {
  await Promise.all([worker.close(), queueEvents.close(), computeQueue().close(), mailQueue().close()]);
  await redis().quit();
});

// A published standalone test with one question worth 2 marks, open for the hour around now, made by a teacher.
async function standalone(over: Record<string, unknown> = {}) {
  const owner = await makeUser({ presets: ['teacher'] });
  const right = newId();
  const item = {
    _id: newId(),
    type: 'mcq',
    prompt: doc('Pick B.'),
    maxMarks: 2,
    options: [
      { _id: newId(), text: 'A' },
      { _id: right, text: 'B' },
    ],
    answer: { optionId: right },
  };
  const test = await makeAssessment({
    offeringId: null,
    ownerIds: [owner._id],
    mode: 'written_test',
    title: `Unit Test ${++n}`,
    items: [item],
    maxMarks: 2,
    createdBy: owner._id,
    ...over,
  });
  return { owner, test, aid: String(test._id), itemId: String(item._id) };
}

async function group(name: string, ...students: { _id: Types.ObjectId }[]) {
  const made = await Group.create({ name: `${name} ${++n}`, createdBy: newId() });
  await Membership.updateMany({ userId: { $in: students.map((s) => s._id) } }, { $addToSet: { groupIds: made._id } });
  return made;
}

const userIdOf = (user: { _id: Types.ObjectId }) => String(user._id);

// What a student finds on the test's page: the page, or nothing.
async function sees(student: Parameters<typeof signInAs>[0], aid: string) {
  await signInAs(student);
  return getAssessmentPage(aid).then(
    (page) => (page.view === 'student' ? { given: page.given, check: page.check } : 'staff'),
    () => null,
  );
}

describe('who takes a test (TST-02)', () => {
  it('lets in by everyone, a group, a name, a link or a series, each alone, and nobody else', async () => {
    const [everyone, grouped, named, linked, viaSeries, viaSeriesGrant, outside] = await Promise.all(
      Array.from({ length: 7 }, () => makeUser()),
    );
    const open = { given: true, check: 'start' };

    const forAll = await standalone({ givenTo: { everyone: true } });
    expect(await sees(everyone, forAll.aid)).toEqual(open);

    const forGroup = await standalone();
    const evening = await group('Evening', grouped);
    await Assessment.updateOne({ _id: forGroup.test._id }, { $set: { 'givenTo.groupIds': [evening._id] } });
    expect(await sees(grouped, forGroup.aid)).toEqual(open);
    expect(await sees(outside, forGroup.aid)).toBeNull();

    const byName = await standalone();
    await TestGrant.create({
      assessmentId: byName.test._id,
      userId: named._id,
      by: byName.owner._id,
      grantedAt: new Date(),
    });
    expect(await sees(named, byName.aid)).toEqual(open);
    expect(await sees(outside, byName.aid)).toBeNull();

    const byLink = await standalone();
    await TestGrant.create({
      assessmentId: byLink.test._id,
      userId: linked._id,
      linkId: newId(),
      grantedAt: new Date(),
    });
    expect(await sees(linked, byLink.aid)).toEqual(open);

    const inSeries = await standalone();
    const weekend = await group('Weekend', viaSeries);
    const series = await TestSeries.create({
      title: 'Mock tests',
      testIds: [inSeries.test._id],
      givenTo: { groupIds: [weekend._id] },
      status: 'draft',
      createdBy: inSeries.owner._id,
    });
    await TestGrant.create({
      seriesId: series._id,
      userId: viaSeriesGrant._id,
      by: inSeries.owner._id,
      grantedAt: new Date(),
    });
    // A series that is not published gives nothing yet.
    expect(await sees(viaSeries, inSeries.aid)).toBeNull();
    expect(await sees(viaSeriesGrant, inSeries.aid)).toBeNull();
    await TestSeries.updateOne({ _id: series._id }, { $set: { status: 'published' } });
    expect(await sees(viaSeries, inSeries.aid)).toEqual(open);
    expect(await sees(viaSeriesGrant, inSeries.aid)).toEqual(open);
    expect(await sees(outside, inSeries.aid)).toBeNull();

    // The lists agree with the pages: each sees their one test, the outsider none but the one for everyone.
    for (const [student, aid] of [
      [grouped, forGroup.aid],
      [named, byName.aid],
      [linked, byLink.aid],
      [viaSeries, inSeries.aid],
      [viaSeriesGrant, inSeries.aid],
    ] as const) {
      await signInAs(student);
      const ids = (await listTests('take', {}, 1)).rows.map((row) => row.id);
      expect(ids).toContain(aid);
      expect(ids).toContain(forAll.aid);
    }
    await signInAs(outside);
    const mine = (await listTests('take', {}, 1)).rows.map((row) => row.id);
    expect(mine).toContain(forAll.aid);
    for (const aid of [forGroup.aid, byName.aid, byLink.aid, inSeries.aid]) expect(mine).not.toContain(aid);
  });

  it('counts someone a link let in, and staff, as nobody’s "everyone"', async () => {
    const forAll = await standalone({ givenTo: { everyone: true } });
    const candidate = await makeUser({ candidate: true });
    expect(await sees(candidate, forAll.aid)).toBeNull();
    const colleague = await makeUser({ presets: ['teacher'] });
    await signInAs(colleague);
    await expect(getAssessmentPage(forAll.aid)).rejects.toMatchObject(NOT_FOUND);
    // A draft is nobody's to take, whoever it is given to.
    const draft = await standalone({ givenTo: { everyone: true }, status: 'draft' });
    expect(await sees(await makeUser(), draft.aid)).toBeNull();
  });

  it('takes the test from someone taken out before they started, and leaves a result with one who handed in', async () => {
    const [early, late] = await Promise.all([makeUser(), makeUser()]);
    const { test, aid } = await standalone({ attemptsAllowed: 2 });
    const batch = await group('Batch', early, late);
    await Assessment.updateOne({ _id: test._id }, { $set: { 'givenTo.groupIds': [batch._id] } });
    await signInAs(late);
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({
      ok: true,
      data: { next: expect.stringContaining('/attempt') },
    });
    const attempt = await Submission.findOne({ assessmentId: test._id, studentId: late._id }).lean();
    await expect(submitAttempt({ submissionId: String(attempt?._id) })).rejects.toMatchObject({
      digest: expect.any(String),
    });
    await Membership.updateMany({ userId: { $in: [early._id, late._id] } }, { $set: { groupIds: [] } });
    // Never started: nothing. Handed in: what they did, and no second attempt though the test allows two.
    expect(await sees(early, aid)).toBeNull();
    expect(await sees(late, aid)).toMatchObject({ given: false });
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({
      code: 'FORBIDDEN',
      message: 'You are no longer in this test. Ask your teacher.',
    });
    expect(await Submission.countDocuments({ assessmentId: test._id, studentId: late._id })).toBe(1);
    // Put back, the second attempt is theirs again.
    await Membership.updateOne({ userId: late._id }, { $set: { groupIds: [batch._id] } });
    expect(await sees(late, aid)).toMatchObject({ given: true, check: 'start' });
  });
});

describe('giving a test (TST-02)', () => {
  it('writes who it is for and the grants by name together, drops who is no longer named, and keeps the log', async () => {
    const { owner, test, aid } = await standalone({ status: 'draft' });
    const [asha, ravi, meera, viaLink] = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser()]);
    const evening = await group('Evening', asha);
    await TestGrant.create({ assessmentId: test._id, userId: viaLink._id, linkId: newId(), grantedAt: new Date() });
    await signInAs(owner);
    expect(
      await giveTest({
        assessmentId: aid,
        to: 'chosen',
        'groupIds[]': [String(evening._id)],
        'userIds[]': [userIdOf(ravi), userIdOf(viaLink)],
        names: `${meera.email}\n`,
      }),
    ).toEqual({ ok: true, data: { everyone: false, groups: 1, batches: 0, people: 3 } });
    const given = async () =>
      (await TestGrant.find({ assessmentId: test._id }, { userId: 1, by: 1, linkId: 1 }).lean()).map((g) => ({
        who: String(g.userId),
        named: Boolean(g.by),
      }));
    expect((await given()).sort((a, b) => a.who.localeCompare(b.who))).toEqual(
      [
        { who: String(ravi._id), named: true },
        { who: String(meera._id), named: true },
        // The link's grant stays as it was: one grant a person.
        { who: String(viaLink._id), named: false },
      ].sort((a, b) => a.who.localeCompare(b.who)),
    );
    expect((await Assessment.findById(aid, { givenTo: 1 }).lean())?.givenTo).toMatchObject({
      everyone: false,
      groupIds: [evening._id],
    });
    const who = await whoTakes(aid, 1);
    expect(who).toMatchObject({ to: 'chosen', byLink: 1, students: 3, people: { total: 2 } });
    expect(who.groups.map((g) => g.id)).toEqual([String(evening._id)]);
    expect(who.people.rows.map((p) => p.contact).sort()).toEqual([meera.email, ravi.email].sort());

    // Ravi is left out: his grant goes. Everyone: no group and nobody by name is kept.
    expect(await giveTest({ assessmentId: aid, to: 'chosen', 'userIds[]': [userIdOf(meera)] })).toMatchObject({
      data: { everyone: false, groups: 0, batches: 0, people: 1 },
    });
    expect((await given()).map((g) => g.who).sort()).toEqual([String(meera._id), String(viaLink._id)].sort());
    expect(await giveTest({ assessmentId: aid, to: 'everyone' })).toMatchObject({
      data: { everyone: true, people: 0 },
    });
    expect((await given()).map((g) => g.who)).toEqual([String(viaLink._id)]);
    expect((await whoTakes(aid, 1)).to).toBe('everyone');
    expect(await giveTest({ assessmentId: aid, to: 'link' })).toMatchObject({ data: { everyone: false } });
    expect((await whoTakes(aid, 1)).to).toBe('link');

    const log = await AuditLog.find({ entityId: test._id, action: 'test.given' }).sort({ at: 1 }).lean();
    expect(log.map((row) => [row.before, row.after])).toEqual([
      [
        { everyone: false, groups: 0, batches: 0, people: 0 },
        { everyone: false, groups: 1, batches: 0, people: 3 },
      ],
      [
        { everyone: false, groups: 1, batches: 0, people: 2 },
        { everyone: false, groups: 0, batches: 0, people: 1 },
      ],
      [
        { everyone: false, groups: 0, batches: 0, people: 1 },
        { everyone: true, groups: 0, batches: 0, people: 0 },
      ],
      [
        { everyone: true, groups: 0, batches: 0, people: 0 },
        { everyone: false, groups: 0, batches: 0, people: 0 },
      ],
    ]);
  });

  it('takes only students and groups of this workspace, whatever the form says', async () => {
    const { owner, aid } = await standalone();
    const colleague = await makeUser({ presets: ['teacher'] });
    const stranger = await User.create({ name: 'Elsewhere', email: `elsewhere${++n}@example.test`, status: 'active' });
    const other = await createWorkspaceFor(
      { id: String(stranger._id), name: stranger.name, email: stranger.email ?? '' },
      `Other School ${n}`,
    );
    const theirs = await withWorkspace(other.id, async () => {
      const student = await Role.findOne({ preset: 'student' }, { _id: 1 }).lean();
      const [made, member] = await Promise.all([
        Group.create({ name: 'Theirs', createdBy: stranger._id }),
        Membership.create({
          userId: newId(),
          name: 'Their student',
          email: `theirs${n}@example.test`,
          roleIds: student ? [student._id] : [],
          addedBy: stranger._id,
        }),
      ]);
      return { groupId: String(made._id), userId: String(member.userId), email: member.email };
    });
    await signInAs(owner);
    const base = { assessmentId: aid, to: 'chosen' as const };
    expect(await giveTest({ ...base, 'groupIds[]': [theirs.groupId] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'groupIds[]': ['Choose groups of this workspace.'] },
    });
    expect(await giveTest({ ...base, 'userIds[]': [theirs.userId] })).toMatchObject({ code: 'VALIDATION' });
    expect(await giveTest({ ...base, names: String(theirs.email) })).toMatchObject({
      code: 'VALIDATION',
      message: `Line 1: '${theirs.email}' is not a student here.`,
    });
    // A member of staff is not a student to give a test to.
    expect(await giveTest({ ...base, 'userIds[]': [userIdOf(colleague)] })).toMatchObject({
      code: 'VALIDATION',
    });
    expect(await TestGrant.countDocuments({ assessmentId: aid })).toBe(0);
    expect((await Assessment.findById(aid, { givenTo: 1 }).lean())?.givenTo?.groupIds).toEqual([]);
  });

  it('tells those it is given to once it is published, and not while it is a draft', async () => {
    const { owner, aid } = await standalone({ status: 'draft' });
    const student = await makeUser();
    const told = async () =>
      (await mailQueue().getJobs(['waiting', 'delayed', 'prioritized'])).filter(
        (job) => job.name === 'fanout' && job.data && 'assessmentId' in job.data && job.data.assessmentId === aid,
      ).length;
    await signInAs(owner);
    await giveTest({ assessmentId: aid, to: 'chosen', 'userIds[]': [userIdOf(student)] });
    expect(await told()).toBe(0);
    expect(await publishAssessment({ assessmentId: aid })).toMatchObject({ ok: true });
    expect(await told()).toBe(1);
    await giveTest({ assessmentId: aid, to: 'everyone' });
    expect(await told()).toBe(2);
  });
});

describe('finding students to give a test to (TST-02)', () => {
  it('finds the workspace’s students for whoever makes tests, and for nobody else', async () => {
    const [teacher, student] = await Promise.all([makeUser({ presets: ['teacher'] }), makeUser()]);
    await User.updateOne({ _id: student._id }, { $set: { name: `Zubin Students ${++n}` } });
    await Membership.updateOne({ userId: student._id }, { $set: { name: `Zubin Students ${n}` } });
    await signInAs(teacher);
    const found = await findPeople({ q: `Zubin Students ${n}`, scope: 'students' });
    expect(found).toMatchObject({ ok: true, data: [{ id: String(student._id) }] });
    await signInAs(student);
    expect(await findPeople({ q: 'Zubin', scope: 'students' })).toMatchObject({ code: 'FORBIDDEN' });
  });

  // Found by the browser suite: the search for helpers asked for a host of meetings, which a workspace with only tests
  // has none of.
  it('finds colleagues, never students, for a test’s helpers where there are only tests', async () => {
    const owner = await User.create({ name: 'Mock Owner', email: `mock-owner${++n}@example.test`, status: 'active' });
    const made = await createWorkspaceFor(
      { id: String(owner._id), name: owner.name, email: owner.email ?? '' },
      `Only Tests ${n}`,
      'individual',
      String(owner._id),
      'tests',
    );
    await withWorkspace(made.id, async () => {
      for (const preset of ['teacher', 'student'] as const) {
        const role = await Role.findOne({ preset }, { _id: 1 }).lean();
        await Membership.create({
          userId: newId(),
          name: `Yamini Helper ${preset} ${n}`,
          email: `yamini-${preset}${n}@example.test`,
          roleIds: role ? [role._id] : [],
          addedBy: owner._id,
        });
      }
    });
    await signInAs(owner);
    const found = await findPeople({ q: `Yamini Helper ${n}`, scope: 'staff' });
    expect(found).toMatchObject({ ok: true });
    expect(found.ok && found.data.map((p) => p.name)).toEqual([`Yamini Helper teacher ${n}`]);
  });
});

describe('who runs a test (TST-03)', () => {
  it('lets whoever holds tests.manage run a colleague’s test, and nobody else', async () => {
    const { owner, aid } = await standalone({ status: 'draft' });
    const [admin, colleague] = await Promise.all([
      makeUser({ presets: ['admin'] }),
      makeUser({ presets: ['teacher'] }),
    ]);
    await signInAs(colleague);
    await expect(getBuilder(aid)).rejects.toMatchObject(NOT_FOUND);
    await expect(giveTest({ assessmentId: aid, to: 'everyone' })).rejects.toMatchObject(NOT_FOUND);
    expect((await listTests('own', {}, 1)).rows.map((row) => row.id)).not.toContain(aid);

    await signInAs(admin);
    expect(await getBuilder(aid)).toMatchObject({ canEdit: true });
    expect(await giveTest({ assessmentId: aid, to: 'everyone' })).toMatchObject({ ok: true });
    expect(await publishAssessment({ assessmentId: aid })).toMatchObject({ ok: true });
    const all = await listTests('own', {}, 1);
    expect(all).toMatchObject({ view: 'own', canManageAll: true });
    expect(all.rows.find((row) => row.id === aid)).toMatchObject({ yours: false, everyone: true, by: owner.name });
    // "Mine" narrows whoever sees every test to their own.
    expect((await listTests('own', { whose: 'mine' }, 1)).rows.map((row) => row.id)).not.toContain(aid);

    // Its maker still runs it.
    await signInAs(owner);
    expect(await getBuilder(aid)).toMatchObject({ canEdit: true });
    expect((await listTests('own', {}, 1)).rows.find((row) => row.id === aid)).toMatchObject({ yours: true });
  });

  it('gives its maker no more than a learner’s place at the workspace’s address', async () => {
    const { owner, aid } = await standalone();
    const slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
    await signInAtAddress(owner, slug);
    await expect(getBuilder(aid)).rejects.toMatchObject(NOT_FOUND);
    await expect(getAssessmentPage(aid)).rejects.toMatchObject(NOT_FOUND);
    await expect(getBank(undefined, { bank: 'shared' }, 1)).rejects.toMatchObject(NOT_FOUND);
  });

  it('lets a helper watch, add minutes and mark, and nothing more', async () => {
    const { owner, test, aid, itemId } = await standalone();
    const [helper, student, other] = await Promise.all([
      makeUser({ presets: ['teacher'] }),
      makeUser(),
      makeUser({ presets: ['teacher'] }),
    ]);
    await signInAs(owner);
    // A student is not someone who works here.
    expect(await setHelpers({ assessmentId: aid, 'userIds[]': [userIdOf(student)] })).toMatchObject({
      code: 'VALIDATION',
    });
    expect(await setHelpers({ assessmentId: aid, 'userIds[]': [userIdOf(helper)] })).toMatchObject({
      ok: true,
    });
    expect((await whoTakes(aid, 1)).helpers.map((h) => h.name)).toEqual([helper.name]);
    expect(await AuditLog.findOne({ entityId: test._id, action: 'test.helpers' }).lean()).toMatchObject({
      before: { helpers: 0 },
      after: { helpers: 1 },
    });
    await giveTest({ assessmentId: aid, to: 'chosen', 'userIds[]': [userIdOf(student)] });
    await signInAs(student);
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({
      ok: true,
      data: { next: expect.stringContaining('/attempt') },
    });
    const attempt = await Submission.findOne({ assessmentId: test._id, studentId: student._id }).lean();
    const submissionId = String(attempt?._id);

    await signInAs(helper);
    expect((await listTests('own', {}, 1)).rows.find((row) => row.id === aid)).toMatchObject({
      helping: true,
      yours: false,
    });
    expect(await extendAttempts({ assessmentId: aid, minutes: '5' })).toMatchObject({ ok: true });
    expect((await whoTakes(aid, 1)).students).toBe(1);
    await signInAs(student);
    await expect(submitAttempt({ submissionId })).rejects.toMatchObject({ digest: expect.any(String) });
    await signInAs(helper);
    expect(await getSubmissionForGrading(aid, submissionId)).toMatchObject({ canGrade: true });
    expect(
      await gradeSubmission({
        submissionId,
        'item[]': [itemId],
        'was[]': await openedMarks(submissionId, [itemId]),
        'marks[]': ['1'],
        'comment[]': ['Half.'],
        'criterion[]': [],
        'criterionMarks[]': [],
      }),
    ).toMatchObject({ ok: true });
    expect((await Submission.findById(submissionId).lean())?.total).toBe(1);
    // Not change, give, name helpers, see the links or publish.
    expect(await getBuilder(aid)).toMatchObject({ canEdit: false });
    const add = {
      assessmentId: aid,
      type: 'true_false' as const,
      prompt: prompt('Q'),
      maxMarks: '1',
      truth: 'true' as const,
    };
    await expect(saveItem({ ...add, 'cos[]': [] })).rejects.toMatchObject(NOT_FOUND);
    await expect(giveTest({ assessmentId: aid, to: 'everyone' })).rejects.toMatchObject(NOT_FOUND);
    await expect(setHelpers({ assessmentId: aid, 'userIds[]': [] })).rejects.toMatchObject(NOT_FOUND);
    await expect(listLinks(aid)).rejects.toMatchObject(NOT_FOUND);
    await expect(publishResults({ assessmentId: aid })).rejects.toMatchObject(NOT_FOUND);

    // Taken off, it ends at the next request; someone never a helper never had it.
    await signInAs(owner);
    await setHelpers({ assessmentId: aid, 'userIds[]': [] });
    for (const person of [helper, other]) {
      await signInAs(person);
      await expect(getSubmissionForGrading(aid, submissionId)).rejects.toMatchObject(NOT_FOUND);
      await expect(extendAttempts({ assessmentId: aid, minutes: '5' })).rejects.toMatchObject(NOT_FOUND);
      await expect(whoTakes(aid, 1)).rejects.toMatchObject(NOT_FOUND);
    }
  });
});

describe('the shared question bank (TST-03)', () => {
  const question = (text: string) => ({
    type: 'true_false' as const,
    prompt: prompt(text),
    maxMarks: '1',
    truth: 'true' as const,
    'cos[]': [],
  });

  it('is read by whoever makes tests and changed only with bank.manage', async () => {
    const [teacher, keeper, student] = await Promise.all([
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['admin'] }),
      makeUser(),
    ]);
    await signInAs(keeper);
    expect(await saveBankItem({ ...question(`Shared ${++n}`), shared: 'true' })).toMatchObject({ ok: true });
    const kept = await BankItem.findOne({ shared: true, createdBy: keeper._id }).lean();
    expect(kept).toMatchObject({ shared: true, courseId: null, ownerId: null });
    const bankItemId = String(kept?._id);

    await signInAs(teacher);
    const shared = await getBank(undefined, { bank: 'shared' }, 1);
    // The page: the shared bank, which they may look at, without the right to change it or copy into it.
    expect(shared).toMatchObject({ canEdit: false, shared: true, seesShared: true, copiesToShared: false });
    expect(shared.rows.map((row) => row.id)).toContain(bankItemId);
    // Their own bank is another: the shared question is not in it.
    const mine = await getBank(undefined, {}, 1);
    expect(mine.rows.map((row) => row.id)).not.toContain(bankItemId);
    expect(mine).toMatchObject({ shared: false, seesShared: true, copiesToShared: false });
    expect(await saveBankItem({ ...question('Mine'), shared: 'true' })).toMatchObject({ code: 'FORBIDDEN' });
    expect(await deleteBankItem({ bankItemId, shared: 'true' })).toMatchObject({ code: 'FORBIDDEN' });
    // Without `shared` the id is looked for in their own bank, where it is not.
    await deleteBankItem({ bankItemId });
    expect(await BankItem.exists({ _id: bankItemId })).toBeTruthy();
    expect(await copyToShared({ 'bankItemIds[]': [bankItemId] })).toMatchObject({ code: 'FORBIDDEN' });

    await signInAs(student);
    await expect(getBank(undefined, { bank: 'shared' }, 1)).rejects.toMatchObject(NOT_FOUND);
  });

  it('takes copies of one’s own questions, and gives its questions to a test that asks or draws', async () => {
    const keeper = await makeUser({ presets: ['admin'] });
    await signInAs(keeper);
    await saveBankItem(question(`Own ${++n}`));
    expect(await getBank(undefined, {}, 1)).toMatchObject({ shared: false, copiesToShared: true });
    // Copy to the shared bank reads their own a page at a time.
    await saveBankItem(question(`Own ${++n}`));
    await saveBankItem(question(`Own ${++n}`));
    const page1 = await pickFromBank(null, ['true_false'], { page: 1 }, 2);
    expect(page1.total).toBe(3);
    expect(page1.rows).toHaveLength(2);
    expect((await pickFromBank(null, ['true_false'], { page: 2 }, 2)).rows).toHaveLength(1);
    const own = await BankItem.findOne({ ownerId: keeper._id }).sort({ _id: -1 }).lean();
    expect(await copyToShared({ 'bankItemIds[]': [String(own?._id)] })).toEqual({ ok: true, data: { added: 1 } });
    const copy = await BankItem.findOne({ shared: true, createdBy: keeper._id }).sort({ _id: -1 }).lean();
    expect(copy?._id.equals(own?._id)).toBe(false);
    expect(copy).toMatchObject({ shared: true, ownerId: null, type: 'true_false' });
    expect(await BankItem.exists({ _id: own?._id, ownerId: keeper._id })).toBeTruthy();

    const { owner, aid } = await standalone({ status: 'draft' });
    await signInAs(owner);
    // The teacher's own bank has no such question; the shared one has.
    expect(await addFromBank({ assessmentId: aid, 'bankItemIds[]': [String(copy?._id)] })).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(
      await addFromBank({ assessmentId: aid, shared: 'true', 'bankItemIds[]': [String(copy?._id)] }),
    ).toMatchObject({ ok: true, data: { added: 1 } });
    expect(
      await saveSection({
        assessmentId: aid,
        title: 'Drawn',
        drawCount: '1',
        easy: '0',
        medium: '0',
        hard: '0',
        marksEach: '1',
        negativeEach: '0',
        drawFrom: 'shared',
        'drawCos[]': [],
        drawTopics: '',
        passage: '',
      }),
    ).toMatchObject({ ok: true });
    const built = await Assessment.findById(aid, { sections: 1 }).lean();
    expect(built?.sections[0]?.draw?.from).toBe('shared');
    // The builder says which bank the section draws from.
    expect((await getBuilder(aid)).sections[0]?.draw).toMatchObject({ from: 'shared', count: 1 });
    // The draw finds its question in the shared bank: publishing would refuse a bank too small.
    expect(await publishAssessment({ assessmentId: aid })).toMatchObject({ ok: true });
  });
});

// M20b §10.1, through the action and the job. A single choice worth 4, −1 when wrong, key A; a number worth 2,
// 9.8 ± 0.1; a written answer worth 5.
describe('putting an answer right (TST-04)', () => {
  async function taken() {
    const owner = await makeUser({ presets: ['teacher'] });
    const [a, b, c] = [newId(), newId(), newId()];
    const choice = {
      _id: newId(),
      type: 'mcq',
      prompt: doc('Pick one.'),
      maxMarks: 4,
      negativeMarks: 1,
      options: [
        { _id: a, text: 'A' },
        { _id: b, text: 'B' },
        { _id: c, text: 'C' },
      ],
      answer: { optionId: a },
    };
    const number = {
      _id: newId(),
      type: 'numeric',
      prompt: doc('g?'),
      maxMarks: 2,
      answer: { value: 9.8, tolerance: 0.1 },
    };
    const written = { _id: newId(), type: 'text', prompt: doc('Explain.'), maxMarks: 5 };
    const test = await makeAssessment({
      offeringId: null,
      ownerIds: [owner._id],
      mode: 'written_test',
      title: `Unit Test ${++n}`,
      items: [choice, number, written],
      maxMarks: 11,
      results: { showAnswers: true },
      createdBy: owner._id,
    });
    const answers = [
      { pick: a, value: 9.9 },
      { pick: b, value: 9.85 },
      { pick: c, value: 9.7 },
      { pick: null, value: null },
    ];
    const students = await Promise.all(answers.map(() => makeUser()));
    const attempts = await Submission.create(
      await Promise.all(
        students.map(async (student, i): Promise<AnyKeys<SubmissionDoc>> => ({
          assessmentId: test._id,
          studentId: student._id,
          attemptNo: 1,
          status: 'in_progress',
          startedAt: new Date(Date.now() - 600_000),
          deadlineAt: new Date(Date.now() + 600_000),
          ...(await paperFields(test._id, test.items)),
          answers: {
            ...(answers[i].pick ? { [String(choice._id)]: { optionId: answers[i].pick } } : {}),
            ...(answers[i].value === null ? {} : { [String(number._id)]: { value: answers[i].value } }),
            [String(written._id)]: { text: doc('Because.') },
          },
        })),
      ),
    );
    await handInAttempts(
      attempts.map((attempt) => String(attempt._id)),
      new Date(),
    );
    const ids = { choice: String(choice._id), number: String(number._id), written: String(written._id) };
    return {
      owner,
      test,
      aid: String(test._id),
      ids,
      options: { a: String(a), b: String(b), c: String(c) },
      students,
      attempts,
    };
  }
  type Taken = Awaited<ReturnType<typeof taken>>;

  // The job the action asked for runs a few seconds later; the test runs one at once and waits for it.
  async function remarked(t: Taken, itemId: string, undone = false) {
    const job = await computeQueue().add(
      'remark',
      { assessmentId: t.aid, actorId: String(t.owner._id), itemId, undone },
      { jobId: `remark-test-${newId()}` },
    );
    await job.waitUntilFinished(queueEvents);
  }
  const marksOf = async (t: Taken, itemId: string) =>
    Promise.all(
      t.attempts.map(
        async (attempt) => (await Submission.findById(attempt._id).lean())?.scores?.[itemId]?.marks ?? null,
      ),
    );
  const changedRows = (t: Taken) =>
    AuditLog.countDocuments({ action: 'submission.corrected', entityId: { $in: t.attempts.map((a) => a._id) } });
  const reason = 'The key was wrong.';

  it('marks everyone again by each kind of correction, logs each changed attempt, and takes it back', async () => {
    const t = await taken();
    const { choice } = t.ids;
    // Nothing answered is 0 for a question the server marks; the written answer waits, so there is no total yet.
    expect(await marksOf(t, choice)).toEqual([4, -1, -1, 0]);
    expect((await Submission.findById(t.attempts[3]._id).lean())?.total).toBeNull();
    await signInAs(t.owner);
    const base = { assessmentId: t.aid, itemId: choice, reason };

    // The answer is B: A 4 → −1, B −1 → 4, C stays −1, nothing stays 0.
    const isB = { ...base, kind: 'answer' as const, 'optionIds[]': [t.options.b] };
    expect(await correctionEffect(CorrectItem.parse(isB))).toEqual({ answers: 4, gain: 1, lose: 1 });
    expect(await marksOf(t, choice)).toEqual([4, -1, -1, 0]);
    expect(await correctItem(isB)).toMatchObject({ ok: true });
    await remarked(t, choice);
    expect(await marksOf(t, choice)).toEqual([-1, 4, -1, 0]);
    expect(await changedRows(t)).toBe(2);
    expect(
      await AuditLog.findOne({ action: 'submission.corrected', entityId: t.attempts[0]._id }).lean(),
    ).toMatchObject({ before: { marks: { [choice]: 4 } }, after: { marks: { [choice]: -1 } } });

    // A or B is right: only the one who lost by the first correction changes.
    expect(await correctItem({ ...isB, 'optionIds[]': [t.options.a, t.options.b] })).toMatchObject({ ok: true });
    await remarked(t, choice);
    expect(await marksOf(t, choice)).toEqual([4, 4, -1, 0]);
    expect(await changedRows(t)).toBe(3);

    // Everyone gets the marks, also who left it.
    expect(await correctItem({ ...base, kind: 'full' })).toMatchObject({ ok: true });
    await remarked(t, choice);
    expect(await marksOf(t, choice)).toEqual([4, 4, 4, 4]);
    expect(await changedRows(t)).toBe(5);
    // The same job again changes nothing and logs nothing.
    await remarked(t, choice);
    expect(await changedRows(t)).toBe(5);

    // Left out: 0 for everyone, and the test is out of 7.
    expect(await correctItem({ ...base, kind: 'leave_out' })).toMatchObject({ ok: true });
    await remarked(t, choice);
    expect(await marksOf(t, choice)).toEqual([0, 0, 0, 0]);
    expect((await Assessment.findById(t.aid).lean())?.maxMarks).toBe(7);
    expect((await Assessment.findById(t.aid).lean())?.corrections).toHaveLength(1);

    // Taken back: as it was before any correction, and out of 11 again.
    expect(await takeBackCorrection({ assessmentId: t.aid, itemId: choice })).toMatchObject({ ok: true });
    await remarked(t, choice, true);
    expect(await marksOf(t, choice)).toEqual([4, -1, -1, 0]);
    const back = await Assessment.findById(t.aid).lean();
    expect(back).toMatchObject({ maxMarks: 11, corrections: [] });
    expect(await takeBackCorrection({ assessmentId: t.aid, itemId: choice })).toMatchObject({ code: 'NOT_FOUND' });

    const log = await AuditLog.find({ entityId: t.test._id, action: /^assessment\.correct/ })
      .sort({ at: 1 })
      .lean();
    expect(log.map((row) => row.action)).toEqual([
      'assessment.corrected',
      'assessment.corrected',
      'assessment.corrected',
      'assessment.corrected',
      'assessment.correction_taken_back',
    ]);
    expect(log[0]).toMatchObject({ after: { question: choice, kind: 'answer', reason } });
    // The log names options by id, never a question's or an answer's words.
    expect(JSON.stringify(log)).not.toContain('Pick one.');
  });

  it('corrects a number’s key and gives a written answer its marks, keeping what a teacher gave', async () => {
    const t = await taken();
    const { number, written, choice } = t.ids;
    expect(await marksOf(t, number)).toEqual([2, 2, 2, 0]);
    await signInAs(t.owner);
    // The teacher marks the first student's written answer 3 of 5.
    const first = String(t.attempts[0]._id);
    expect(
      await gradeSubmission({
        submissionId: first,
        'item[]': [choice, number, written],
        'was[]': await openedMarks(first, [choice, number, written]),
        'marks[]': ['4', '2', '3'],
        'comment[]': ['', '', 'Thin.'],
        'criterion[]': [],
        'criterionMarks[]': [],
      }),
    ).toMatchObject({ ok: true });
    expect((await Submission.findById(first).lean())?.total).toBe(9);

    // 9.81 ± 0.05: 9.9 and 9.7 lose their 2, 9.85 keeps it.
    const closer = {
      assessmentId: t.aid,
      itemId: number,
      reason,
      kind: 'answer' as const,
      value: '9.81',
      tolerance: '0.05',
    };
    expect(await correctionEffect(CorrectItem.parse(closer))).toEqual({ answers: 4, gain: 0, lose: 2 });
    expect(await correctItem(closer)).toMatchObject({ ok: true });
    await remarked(t, number);
    expect(await marksOf(t, number)).toEqual([0, 2, 0, 0]);
    expect((await Submission.findById(first).lean())?.total).toBe(7);

    // Full marks for the written answer: 5 for everyone; the attempts become marked in full.
    expect(await correctItem({ assessmentId: t.aid, itemId: written, reason, kind: 'full' })).toMatchObject({
      ok: true,
    });
    await remarked(t, written);
    expect(await marksOf(t, written)).toEqual([5, 5, 5, 5]);
    expect((await Submission.findById(first).lean())?.total).toBe(9);
    expect((await Submission.findById(t.attempts[1]._id).lean())?.status).toBe('graded');
    // While the correction holds, marking the hand-in leaves the corrected question as it is.
    expect(
      await gradeSubmission({
        submissionId: first,
        'item[]': [choice, number, written],
        'was[]': await openedMarks(first, [choice, number, written]),
        'marks[]': ['4', '0', '1'],
        'comment[]': ['', '', ''],
        'criterion[]': [],
        'criterionMarks[]': [],
      }),
    ).toMatchObject({ ok: true });
    expect((await Submission.findById(first).lean())?.scores?.[written]).toMatchObject({ marks: 5, was: { marks: 3 } });

    // Taken back: the teacher's 3 is there again, and those nobody marked wait for marking again.
    expect(await takeBackCorrection({ assessmentId: t.aid, itemId: written })).toMatchObject({ ok: true });
    await remarked(t, written, true);
    expect(await marksOf(t, written)).toEqual([3, null, null, null]);
    expect(await Submission.findById(first).lean()).toMatchObject({ status: 'graded', total: 7 });
    expect(await Submission.findById(t.attempts[1]._id).lean()).toMatchObject({ status: 'submitted', total: null });
  });

  it('marks a hand-in that comes after the correction by it, and shows students what was put right', async () => {
    const t = await taken();
    const { choice } = t.ids;
    await signInAs(t.owner);
    await correctItem({
      assessmentId: t.aid,
      itemId: choice,
      reason: 'More than one answer was right.',
      kind: 'answer',
      'optionIds[]': [t.options.a, t.options.b],
    });
    await remarked(t, choice);
    const late = await makeUser();
    const attempt = await Submission.create({
      assessmentId: t.test._id,
      studentId: late._id,
      attemptNo: 1,
      status: 'in_progress',
      startedAt: new Date(Date.now() - 600_000),
      deadlineAt: new Date(Date.now() + 600_000),
      ...(await paperFields(t.test._id, t.test.items)),
      answers: { [choice]: { optionId: t.options.b } },
    });
    await handInAttempts([String(attempt._id)], new Date());
    expect((await Submission.findById(attempt._id).lean())?.scores?.[choice]).toMatchObject({
      marks: 4,
      was: { marks: -1, by: 'auto' },
    });

    // Results out: the student's page names the correction with its reason, and the answer as corrected.
    await Assessment.updateOne(
      { _id: t.test._id },
      { $set: { status: 'results_published', resultsPublishedAt: new Date() } },
    );
    await Submission.updateMany({ assessmentId: t.test._id }, { $set: { status: 'graded', total: 4 } });
    await TestGrant.create({ assessmentId: t.test._id, userId: late._id, by: t.owner._id, grantedAt: new Date() });
    await signInAs(late);
    const page = await getAssessmentPage(t.aid);
    const item = page.view === 'student' ? page.result?.items.find((i) => i.id === choice) : undefined;
    expect(item).toMatchObject({
      correct: 'A or B',
      corrected: { kind: 'answer', reason: 'More than one answer was right.' },
    });
    expect(page.view === 'student' ? page.result?.items.find((i) => i.id === t.ids.number)?.corrected : 0).toBeNull();
  });

  it('tells only those whose total changed, once results are out, and has the ranks worked out again', async () => {
    const t = await taken();
    const { choice } = t.ids;
    const tellings = () => Notification.find({ kind: 'test.corrected', href: `/tests/${t.aid}` }).lean();
    await signInAs(t.owner);
    const isB = { assessmentId: t.aid, itemId: choice, reason, kind: 'answer' as const, 'optionIds[]': [t.options.b] };
    // Give the written answers their marks, so that every attempt has a total: 6, 1, 1 and 0 with the choice.
    await correctItem({ assessmentId: t.aid, itemId: t.ids.written, reason, kind: 'leave_out' });
    await remarked(t, t.ids.written);
    expect(await Promise.all(t.attempts.map(async (a) => (await Submission.findById(a._id).lean())?.total))).toEqual([
      6, 1, 1, 0,
    ]);
    // Results are not out: nobody is told.
    await correctItem(isB);
    await remarked(t, choice);
    expect(await tellings()).toHaveLength(0);
    await takeBackCorrection({ assessmentId: t.aid, itemId: choice });
    await remarked(t, choice, true);

    await Assessment.updateOne(
      { _id: t.test._id },
      { $set: { status: 'results_published', resultsPublishedAt: new Date() } },
    );
    await correctItem(isB);
    await remarked(t, choice);
    // 6 → 1 and 1 → 6; the third and fourth keep 1 and 0 and hear nothing.
    const told = await tellings();
    expect(told.map((row) => String(row.userId)).sort()).toEqual(
      [t.students[0], t.students[1]].map((s) => String(s._id)).sort(),
    );
    expect(told.find((row) => row.userId.equals(t.students[1]._id))?.title).toBe(
      `${t.test.title}: your marks changed from 1 to 6. Question 1 was put right.`,
    );
    await remarked(t, choice);
    expect(await tellings()).toHaveLength(2);
    const jobs = await computeQueue().getJobs(['waiting', 'delayed', 'prioritized', 'active', 'completed']);
    expect(jobs.some((job) => job.name === 'testStats' && job.data && 'assessmentId' in job.data)).toBe(true);
  });

  it('is for whoever manages the test, on a test someone took, with a key of the question’s own', async () => {
    const t = await taken();
    const { choice, written } = t.ids;
    const base = { assessmentId: t.aid, itemId: choice, reason };
    const [helper, colleague] = await Promise.all([
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['teacher'] }),
    ]);
    await Assessment.updateOne({ _id: t.test._id }, { $set: { helperIds: [helper._id] } });
    for (const person of [helper, colleague]) {
      await signInAs(person);
      await expect(correctItem({ ...base, kind: 'full' })).rejects.toMatchObject(NOT_FOUND);
      await expect(takeBackCorrection(base)).rejects.toMatchObject(NOT_FOUND);
      await expect(correctionEffect(CorrectItem.parse({ ...base, kind: 'full' }))).rejects.toMatchObject(NOT_FOUND);
    }
    await signInAs(t.owner);
    expect(await correctItem({ ...base, kind: 'full', reason: 'x' })).toMatchObject({ code: 'VALIDATION' });
    expect(await correctItem({ ...base, kind: 'answer', 'optionIds[]': [String(newId())] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'optionIds[]': ['Tick the option that is right, or every one that is.'] },
    });
    expect(await correctItem({ ...base, itemId: written, kind: 'answer' })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { kind: ['This kind of question has no answer key to change.'] },
    });
    expect(await correctItem({ ...base, itemId: String(newId()), kind: 'full' })).toMatchObject({ code: 'NOT_FOUND' });
    expect((await Assessment.findById(t.aid).lean())?.corrections).toEqual([]);

    // Nobody has taken it: the question itself can still be changed.
    const fresh = await standalone();
    await signInAs(fresh.owner);
    expect(await correctItem({ assessmentId: fresh.aid, itemId: fresh.itemId, reason, kind: 'full' })).toMatchObject({
      code: 'CONFLICT',
      message: 'Nobody has taken this test yet. Change the question itself.',
    });
    // Its only question cannot be left out.
    await Submission.create({
      assessmentId: fresh.test._id,
      studentId: newId(),
      attemptNo: 1,
      status: 'graded',
      total: 0,
      startedAt: new Date(),
      deadlineAt: new Date(),
      ...(await paperFields(fresh.test._id, fresh.test.items)),
    });
    expect(
      await correctItem({ assessmentId: fresh.aid, itemId: fresh.itemId, reason, kind: 'leave_out' }),
    ).toMatchObject({ code: 'VALIDATION', message: 'A test needs one question that counts.' });
  });

  it('refuses a course’s test while its marks are locked', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ facultyIds: [teacher._id] });
    const quiz = await makeAssessment({
      offeringId: offering._id,
      items: [{ _id: newId(), type: 'text', prompt: doc('Q'), maxMarks: 5 }],
      maxMarks: 5,
      createdBy: teacher._id,
    });
    await Submission.create({
      assessmentId: quiz._id,
      offeringId: offering._id,
      studentId: newId(),
      attemptNo: 1,
      status: 'submitted',
      startedAt: new Date(),
      deadlineAt: new Date(),
      ...(await paperFields(quiz._id, quiz.items)),
    });
    const input = { assessmentId: String(quiz._id), itemId: String(quiz.items[0]._id), reason, kind: 'full' as const };
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date(), lockedBy: teacher._id } });
    await signInAs(teacher);
    expect(await correctItem(input)).toMatchObject({ code: 'LOCKED' });
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: null } });
    expect(await correctItem(input)).toMatchObject({ ok: true });
    expect((await Assessment.findById(quiz._id).lean())?.corrections).toHaveLength(1);
  });
});

// M20b §10.2 through the actions: the test's own time is an hour either side of now; time is moved by moving the dates.
describe('a second chance (TST-06)', () => {
  const HOUR = 3_600_000;
  const at = (hours: number) => new Date(Date.now() + hours * HOUR);
  // A time as the form sends it: India's, to the minute.
  const ist = (date: Date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16);
  const start = (aid: string) => startAttempt({ assessmentId: aid, agree: 'true' });
  const STARTED = { ok: true, data: { next: expect.stringContaining('/attempt') } };
  const attemptsOf = (test: { _id: Types.ObjectId }, student: { _id: Types.ObjectId }) =>
    Submission.find({ assessmentId: test._id, studentId: student._id }, { attemptNo: 1, chanceId: 1, deadlineAt: 1 })
      .sort({ attemptNo: 1 })
      .lean();
  const takes = async (student: Parameters<typeof signInAs>[0], test: { _id: Types.ObjectId }) => {
    await signInAs(student);
    expect(await start(String(test._id))).toMatchObject(STARTED);
    const attempt = (await attemptsOf(test, student)).at(-1);
    await expect(submitAttempt({ submissionId: String(attempt?._id) })).rejects.toMatchObject({
      digest: expect.any(String),
    });
    return Submission.findById(attempt?._id).lean();
  };

  // Given to a batch of three; Riya took it on the day. A chance two days on names Riya, the group Ravi is in, and
  // a guest the test was never given to.
  async function withChance() {
    const [riya, ravi, guest, other, stranger] = await Promise.all(Array.from({ length: 5 }, () => makeUser()));
    const made = await standalone({ opensAt: at(-1), closesAt: at(1), attemptsAllowed: 1 });
    const batch = await group('Batch', riya, ravi, other);
    const ill = await group('Ill', ravi);
    await Assessment.updateOne({ _id: made.test._id }, { $set: { 'givenTo.groupIds': [batch._id] } });
    await takes(riya, made.test);
    await signInAs(made.owner);
    const given = await giveChance({
      assessmentId: made.aid,
      'groupIds[]': [String(ill._id)],
      'userIds[]': [userIdOf(riya)],
      names: guest.email,
      opensAt: ist(at(48)),
      closesAt: ist(at(51)),
      reason: 'Was ill on the day',
    });
    const chance = (await Assessment.findById(made.test._id).lean())?.chances?.[0];
    // The clock moves: the test's own time and the chance's, in hours from now.
    const move = (own: [number, number], second: [number, number]) =>
      Assessment.updateOne(
        { _id: made.test._id },
        {
          $set: {
            opensAt: at(own[0]),
            closesAt: at(own[1]),
            'chances.0.opensAt': at(second[0]),
            'chances.0.closesAt': at(second[1]),
          },
        },
      );
    return { ...made, riya, ravi, guest, other, stranger, ill, given, chance, chanceId: String(chance?._id), move };
  }

  it('opens for those it names, in its time only, as one more attempt (§10.2)', async () => {
    const w = await withChance();
    expect(w.given).toMatchObject({ ok: true, data: { people: 2, groups: 1 } });
    expect(w.chance).toMatchObject({
      userIds: expect.arrayContaining([w.riya._id, w.guest._id]),
      groupIds: [w.ill._id],
      reason: 'Was ill on the day',
      by: w.owner._id,
    });
    expect(
      await AuditLog.findOne({ entityId: w.aid, action: 'assessment.chance' }, { actorId: 1, after: 1 }).lean(),
    ).toMatchObject({ actorId: w.owner._id, after: { people: 2, groups: 1, reason: 'Was ill on the day' } });

    // The day of the test, the chance still to come.
    expect(await sees(w.riya, w.aid)).toEqual({ given: true, check: 'no_attempts_left' });
    expect(await start(w.aid)).toMatchObject({ code: 'CONFLICT', message: 'You have used all your attempts.' });
    expect(await sees(w.ravi, w.aid)).toEqual({ given: true, check: 'start' });
    expect(await sees(w.other, w.aid)).toEqual({ given: true, check: 'start' });
    // Named in the chance alone: the test's own time is not theirs.
    expect(await sees(w.guest, w.aid)).toEqual({ given: true, check: 'not_open' });
    expect(await start(w.aid)).toMatchObject({ code: 'CLOSED', message: expect.stringContaining('This opens on') });
    expect(await sees(w.stranger, w.aid)).toBeNull();

    // The test has closed; the chance opens tomorrow.
    await w.move([-30, -27], [24, 27]);
    for (const named of [w.riya, w.ravi, w.guest]) {
      expect(await sees(named, w.aid)).toEqual({ given: true, check: 'not_open' });
      expect(await start(w.aid)).toMatchObject({ code: 'CLOSED', message: expect.stringContaining('This opens on') });
    }
    expect(await sees(w.other, w.aid)).toEqual({ given: true, check: 'closed' });
    expect(await start(w.aid)).toMatchObject({ code: 'CLOSED', message: expect.stringContaining('This closed on') });

    // The chance is open.
    await w.move([-50, -47], [-1, 2]);
    expect(await sees(w.other, w.aid)).toEqual({ given: true, check: 'closed' });
    expect(await start(w.aid)).toMatchObject({ code: 'CLOSED' });
    expect(await sees(w.stranger, w.aid)).toBeNull();
    await signInAs(w.stranger);
    await expect(start(w.aid)).rejects.toMatchObject(NOT_FOUND);
    expect(await sees(w.riya, w.aid)).toEqual({ given: true, check: 'start' });
    const page = await getAssessmentPage(w.aid);
    expect(page.view === 'student' && page.chance).toMatchObject({ closesAt: expect.any(Date) });
    const second = await takes(w.riya, w.test);
    // Riya's second attempt, the others' first, each under the chance and none of them late.
    expect(second).toMatchObject({ attemptNo: 2, chanceId: w.chance?._id, late: false });
    expect(await takes(w.ravi, w.test)).toMatchObject({ attemptNo: 1, chanceId: w.chance?._id, late: false });
    expect(await takes(w.guest, w.test)).toMatchObject({ attemptNo: 1, chanceId: w.chance?._id, late: false });
    // Its time ends with the chance, not with the test, which closed two days ago.
    expect(second?.deadlineAt.getTime()).toBeGreaterThan(Date.now() + HOUR);
    // One attempt in a chance.
    expect(await sees(w.riya, w.aid)).toEqual({ given: true, check: 'no_attempts_left' });
    expect(await start(w.aid)).toMatchObject({ code: 'CONFLICT' });
    expect(await attemptsOf(w.test, w.riya)).toHaveLength(2);

    // The chance has closed too.
    await w.move([-80, -77], [-30, -27]);
    for (const named of [w.riya, w.ravi, w.guest, w.other]) {
      expect(await sees(named, w.aid)).toEqual({ given: true, check: 'closed' });
    }
  });

  it('stands in who takes it, and is taken back only while nobody has used it', async () => {
    const w = await withChance();
    await signInAs(w.owner);
    expect((await whoTakes(w.aid, 1)).chances).toEqual([
      {
        id: w.chanceId,
        opensAt: w.chance?.opensAt,
        closesAt: w.chance?.closesAt,
        reason: 'Was ill on the day',
        people: 2,
        groups: [w.ill.name],
        used: false,
      },
    ]);
    // A second one, for the guest alone, is taken back unused: the guest has nothing left of the test.
    expect(
      await giveChance({
        assessmentId: w.aid,
        'groupIds[]': [],
        'userIds[]': [userIdOf(w.guest)],
        names: '',
        opensAt: ist(at(72)),
        closesAt: ist(at(75)),
        reason: '',
      }),
    ).toMatchObject({ ok: true, data: { people: 1, groups: 0 } });
    const spare = String((await Assessment.findById(w.test._id).lean())?.chances?.[1]._id);
    expect(await takeBackChance({ assessmentId: w.aid, chanceId: spare })).toMatchObject({ ok: true });
    expect(await takeBackChance({ assessmentId: w.aid, chanceId: spare })).toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await AuditLog.findOne({ entityId: w.aid, action: 'assessment.chance_taken_back' }, { before: 1 }).lean(),
    ).toMatchObject({ before: { people: 1, groups: 0 } });
    // Once someone has started under it, it stays.
    await w.move([-50, -47], [-1, 2]);
    await takes(w.ravi, w.test);
    await signInAs(w.owner);
    expect((await whoTakes(w.aid, 1)).chances).toMatchObject([{ id: w.chanceId, used: true }]);
    expect(await takeBackChance({ assessmentId: w.aid, chanceId: w.chanceId })).toMatchObject({
      code: 'CONFLICT',
      message: 'Someone has already used this second chance, so it stays.',
    });
    expect((await Assessment.findById(w.test._id).lean())?.chances).toHaveLength(1);
  });

  it('takes only groups and students of this workspace, a time still to come, and whoever manages the test', async () => {
    const [student, teacher, helper] = await Promise.all([
      makeUser(),
      makeUser({ presets: ['teacher'] }),
      makeUser({ presets: ['teacher'] }),
    ]);
    const { owner, test, aid } = await standalone({ givenTo: { everyone: true } });
    await Assessment.updateOne({ _id: test._id }, { $set: { helperIds: [helper._id] } });
    const elsewhere = await withWorkspace(String(newId()), () => Group.create({ name: 'Theirs', createdBy: newId() }));
    const input = async (over: Record<string, unknown> = {}) => ({
      assessmentId: aid,
      'groupIds[]': [],
      'userIds[]': [userIdOf(student)],
      names: '',
      opensAt: ist(at(24)),
      closesAt: ist(at(26)),
      reason: '',
      ...over,
    });
    await signInAs(owner);
    expect(await giveChance(await input({ 'groupIds[]': [String(elsewhere._id)] }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'groupIds[]': ['Choose groups of this workspace.'] },
    });
    expect(await giveChance(await input({ 'userIds[]': [userIdOf(teacher)] }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'userIds[]': ['Choose students of this workspace.'] },
    });
    expect(await giveChance(await input({ names: 'nobody@example.test' }))).toMatchObject({
      code: 'VALIDATION',
      message: "Line 1: 'nobody@example.test' is not a student here.",
    });
    expect(await giveChance(await input({ 'userIds[]': [] }))).toMatchObject({
      code: 'VALIDATION',
      message: 'Choose who gets the second chance.',
    });
    expect(await giveChance(await input({ opensAt: ist(at(-5)), closesAt: ist(at(-2)) }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { closesAt: ['Close it at a time still to come.'] },
    });
    expect(await giveChance(await input({ opensAt: ist(at(26)), closesAt: ist(at(24)) }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { closesAt: ['Close it after it opens.'] },
    });
    expect((await Assessment.findById(test._id).lean())?.chances).toHaveLength(0);
    // A helper watches and marks; a second chance is not theirs to give, nor a learner's.
    for (const other of [helper, teacher, student]) {
      await signInAs(other);
      await expect(giveChance(await input())).rejects.toMatchObject(NOT_FOUND);
    }
    // A test keeps fifty.
    const spare = { userIds: [newId()], groupIds: [], opensAt: at(1), closesAt: at(2), by: owner._id, at: new Date() };
    await Assessment.updateOne(
      { _id: test._id },
      { $set: { chances: Array.from({ length: ASSESSMENT_LIMITS.chances }, () => ({ _id: newId(), ...spare })) } },
    );
    await signInAs(owner);
    expect(await giveChance(await input())).toMatchObject({
      code: 'CONFLICT',
      message: 'A test keeps at most 50 second chances.',
    });
  });

  it('holds results that go out by themselves until the last chance has closed', async () => {
    const student = await makeUser();
    const { owner, test, aid } = await standalone({
      givenTo: { everyone: true },
      opensAt: at(-3),
      closesAt: at(-2),
      results: { release: 'on_close', setBy: undefined },
    });
    await Assessment.updateOne(
      { _id: test._id },
      {
        $set: {
          chances: [
            { userIds: [student._id], groupIds: [], opensAt: at(-1), closesAt: at(1), by: owner._id, at: at(-1) },
          ],
        },
      },
    );
    const sweep = async () => {
      const job = await computeQueue().add('assessmentSweep', {}, { jobId: `test-sweep-${crypto.randomUUID()}` });
      await job.waitUntilFinished(queueEvents);
      return (await Assessment.findById(test._id, { status: 1 }).lean())?.status;
    };
    expect(await sweep()).toBe('published');
    await Assessment.updateOne({ _id: test._id }, { $set: { 'chances.0.closesAt': at(-0.5) } });
    expect(await sweep()).toBe('results_published');
    expect(await AuditLog.exists({ entityId: aid, action: 'assessment.results_published' })).toBeTruthy();
  });

  it('is for a course’s test too, while its marks are not locked', async () => {
    const [teacher, student] = await Promise.all([makeUser({ presets: ['teacher'] }), makeUser()]);
    const offering = await makeOffering({ facultyIds: [teacher._id] });
    const quiz = await makeAssessment({
      offeringId: offering._id,
      items: [{ _id: newId(), type: 'text', prompt: doc('Q'), maxMarks: 5 }],
      maxMarks: 5,
      createdBy: teacher._id,
    });
    const input = {
      assessmentId: String(quiz._id),
      'groupIds[]': [],
      'userIds[]': [userIdOf(student)],
      names: '',
      opensAt: ist(at(24)),
      closesAt: ist(at(26)),
      reason: 'Hall lost power',
    };
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date(), lockedBy: teacher._id } });
    await signInAs(teacher);
    expect(await giveChance(input)).toMatchObject({ code: 'LOCKED' });
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: null } });
    expect(await giveChance(input)).toMatchObject({ ok: true, data: { people: 1, groups: 0 } });
    expect(await AuditLog.findOne({ entityId: String(quiz._id), action: 'assessment.chance' }).lean()).toMatchObject({
      offeringId: offering._id,
    });
  });
});
