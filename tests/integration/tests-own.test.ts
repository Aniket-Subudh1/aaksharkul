import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Types } from 'mongoose';
import {
  addFromBank,
  extendAttempts,
  gradeSubmission,
  publishAssessment,
  publishResults,
  saveItem,
  saveSection,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { giveTest, setHelpers } from '@/app/(app)/tests/actions';
import { copyToShared, deleteBankItem, saveBankItem } from '@/app/(app)/tests/bank/actions';
import { startAttempt, submitAttempt } from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { getAssessmentPage, getBuilder, getSubmissionForGrading, listTests } from '@/lib/data/assessments';
import { getBank } from '@/lib/data/bank';
import { whoTakes } from '@/lib/data/test-people';
import { listLinks } from '@/lib/data/test-links';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { Paper } from '@/lib/models/paper';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestLink } from '@/lib/models/test-link';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, redis } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import { makeAssessment, makeUser, newId, signInAs, signInAtAddress, TEST_WORKSPACE_ID } from '../factories';

// M20b (TST-02, TST-03): a test on its own belongs to the workspace. Who takes it, who runs it, who helps, and the
// shared question bank.
const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const prompt = (text: string) => JSON.stringify(doc(text));
let n = 0;

beforeAll(async () => {
  await db();
  await Promise.all(
    [Assessment, AuditLog, BankItem, Group, Paper, Submission, TestGrant, TestLink, TestSeries].map(async (m) => {
      await m.createCollection();
      await m.createIndexes();
    }),
  );
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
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

const memberId = async (user: { _id: Types.ObjectId }) =>
  String((await Membership.findOne({ userId: user._id }, { _id: 1 }).lean())?._id);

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
    await expect(startAttempt({ assessmentId: aid, agree: 'true' })).rejects.toMatchObject({
      digest: expect.stringContaining('/attempt'),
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
        'memberIds[]': [await memberId(ravi), await memberId(viaLink)],
        names: `${meera.email}\n`,
      }),
    ).toEqual({ ok: true, data: { everyone: false, groups: 1, people: 3 } });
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
    expect(await giveTest({ assessmentId: aid, to: 'chosen', 'memberIds[]': [await memberId(meera)] })).toMatchObject({
      data: { everyone: false, groups: 0, people: 1 },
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
        { everyone: false, groups: 0, people: 0 },
        { everyone: false, groups: 1, people: 3 },
      ],
      [
        { everyone: false, groups: 1, people: 2 },
        { everyone: false, groups: 0, people: 1 },
      ],
      [
        { everyone: false, groups: 0, people: 1 },
        { everyone: true, groups: 0, people: 0 },
      ],
      [
        { everyone: true, groups: 0, people: 0 },
        { everyone: false, groups: 0, people: 0 },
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
      return { groupId: String(made._id), memberId: String(member._id), email: member.email };
    });
    await signInAs(owner);
    const base = { assessmentId: aid, to: 'chosen' as const };
    expect(await giveTest({ ...base, 'groupIds[]': [theirs.groupId] })).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { 'groupIds[]': ['Choose groups of this workspace.'] },
    });
    expect(await giveTest({ ...base, 'memberIds[]': [theirs.memberId] })).toMatchObject({ code: 'VALIDATION' });
    expect(await giveTest({ ...base, names: String(theirs.email) })).toMatchObject({
      code: 'VALIDATION',
      message: `Line 1: '${theirs.email}' is not a student here.`,
    });
    // A member of staff is not a student to give a test to.
    expect(await giveTest({ ...base, 'memberIds[]': [await memberId(colleague)] })).toMatchObject({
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
    await giveTest({ assessmentId: aid, to: 'chosen', 'memberIds[]': [await memberId(student)] });
    expect(await told()).toBe(0);
    expect(await publishAssessment({ assessmentId: aid })).toMatchObject({ ok: true });
    expect(await told()).toBe(1);
    await giveTest({ assessmentId: aid, to: 'everyone' });
    expect(await told()).toBe(2);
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
    expect(await setHelpers({ assessmentId: aid, 'memberIds[]': [await memberId(student)] })).toMatchObject({
      code: 'VALIDATION',
    });
    expect(await setHelpers({ assessmentId: aid, 'memberIds[]': [await memberId(helper)] })).toMatchObject({
      ok: true,
    });
    expect((await whoTakes(aid, 1)).helpers.map((h) => h.name)).toEqual([helper.name]);
    expect(await AuditLog.findOne({ entityId: test._id, action: 'test.helpers' }).lean()).toMatchObject({
      before: { helpers: 0 },
      after: { helpers: 1 },
    });
    await giveTest({ assessmentId: aid, to: 'chosen', 'memberIds[]': [await memberId(student)] });
    await signInAs(student);
    await expect(startAttempt({ assessmentId: aid, agree: 'true' })).rejects.toMatchObject({
      digest: expect.stringContaining('/attempt'),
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
    await expect(setHelpers({ assessmentId: aid, 'memberIds[]': [] })).rejects.toMatchObject(NOT_FOUND);
    await expect(listLinks(aid)).rejects.toMatchObject(NOT_FOUND);
    await expect(publishResults({ assessmentId: aid })).rejects.toMatchObject(NOT_FOUND);

    // Taken off, it ends at the next request; someone never a helper never had it.
    await signInAs(owner);
    await setHelpers({ assessmentId: aid, 'memberIds[]': [] });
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
    expect(shared.canEdit).toBe(false);
    expect(shared.rows.map((row) => row.id)).toContain(bankItemId);
    // Their own bank is another: the shared question is not in it.
    expect((await getBank(undefined, {}, 1)).rows.map((row) => row.id)).not.toContain(bankItemId);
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
    // The draw finds its question in the shared bank: publishing would refuse a bank too small.
    expect(await publishAssessment({ assessmentId: aid })).toMatchObject({ ok: true });
  });
});
