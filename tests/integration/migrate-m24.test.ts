import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose, { type Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { rulesFrom } from '@/lib/domain/old-marking';
import { Offering } from '@/lib/models/offering';
import { OldGrades, OldPolicy } from '@/lib/schemas/old-marking';
import { moveToM24 } from '@/scripts/migrate-m24';
import { makeOffering, markedBy, newId, RULES } from '../factories';

// M24 (§13): `scripts/sync-indexes.ts` as every deploy runs it, on a database the release before wrote. It is one of its
// own, and is written and read through the driver, as the models of these tests have today's shape.

const run = promisify(execFile);
const before = () => mongoose.connection.getClient().db(`${mongoose.connection.name}_before`);
const deployStep = async () => {
  const url = new URL(process.env.MONGODB_URI ?? '');
  url.pathname = `/${before().databaseName}`;
  // As on a server: only a test's connection builds the models' indexes by itself.
  const env = { ...process.env, NODE_ENV: 'development', LOG_LEVEL: 'warn', MONGODB_URI: url.toString() } as const;
  const { stderr } = await run('node_modules/.bin/tsx', ['--conditions=react-server', 'scripts/sync-indexes.ts'], {
    env,
  });
  // What a deploy's log keeps.
  return stderr.split('\n').flatMap((line) => (line.startsWith('{') ? [JSON.parse(line)] : []));
};
const collection = (name: string) => before().collection(name);
const one = (name: string, _id: Types.ObjectId) => collection(name).findOne({ _id });

const at = new Date('2026-12-30T10:00:00Z');
const kept = { createdAt: at, updatedAt: at };
const [college, quiet, fresh, graded] = [newId(), newId(), newId(), newId()];
const [owner, registrar, teacher] = [newId(), newId(), newId()];
const [asha, ravi, sana] = [newId(), newId(), newId()];
const [batch, term, lost] = [newId(), newId(), newId()];
const [theory, lab, project, skill, locked, silent] = [newId(), newId(), newId(), newId(), newId(), newId()];

// What the college marks by now, what it marked by when the laboratory’s class was made, and its own grades.
const NOW = { theoryMidTerm1: 10, theoryEndSem: 65, attendanceMinPct: 80 };
const FIRST = { attendanceMinPct: 75 };
const GRADES = {
  scale: [
    { grade: 'P', minPct: 40, points: 6 },
    { grade: 'F', minPct: 0, points: 0 },
  ],
  showSgpa: false,
};
const rulesOf = (policy: object, grades: object = {}) => rulesFrom(OldPolicy.parse(policy), OldGrades.parse(grades));

const PRACTICE = {
  practiceConcept: 4,
  practicePlanning: 8,
  practiceResult: 7.5,
  practiceRecord: 9,
  practiceConduct: 4,
};
const REVIEW = { projectRelevance: 4, projectLiterature: 4, projectMethodology: 8, projectAnalysis: 8 };
const c = (theory: number, practice: number, project: number) => ({ theory, practice, project });

beforeAll(async () => {
  const place = { workspaceId: college, intakeId: batch, termId: term, status: 'active', section: 'A', ...kept };
  await collection('workspaces').insertMany([
    {
      _id: college,
      name: 'North College',
      slug: 'north',
      modules: ['structure', 'evaluation'],
      ownerId: owner,
      ...kept,
    },
    // These keep no marks here: one has a class with credits all the same.
    { _id: quiet, name: 'South College', slug: 'south', modules: ['structure'], ownerId: owner, ...kept },
    { _id: fresh, name: 'New College', slug: 'new', modules: ['structure', 'evaluation'], ownerId: owner, ...kept },
    // No class yet, and grades of its own.
    { _id: graded, name: 'East College', slug: 'east', modules: ['structure', 'evaluation'], ownerId: owner, ...kept },
  ]);
  await collection('settings').insertMany([
    { workspaceId: college, key: 'evaluation', value: NOW, updatedBy: registrar, ...kept },
    { workspaceId: college, key: 'grading', value: GRADES, updatedBy: owner, ...kept },
    { workspaceId: college, key: 'attendanceRule', value: { minPct: 80 }, updatedBy: registrar, ...kept },
    { workspaceId: graded, key: 'grading', value: GRADES, updatedBy: registrar, ...kept },
  ]);
  await collection('offerings').insertMany([
    {
      _id: theory,
      ...place,
      courseId: newId(),
      title: 'Algebra',
      category: 'ugc',
      credits: c(3, 0, 0),
      evaluation: NOW,
      batchId: batch,
    },
    {
      _id: lab,
      ...place,
      courseId: newId(),
      title: 'Circuits',
      category: 'ugc',
      credits: c(2, 1, 0),
      evaluation: FIRST,
      batchId: batch,
    },
    // Its copy cannot be read, so the release before reads the setting.
    {
      _id: project,
      ...place,
      courseId: newId(),
      title: 'Project',
      category: 'ugc',
      credits: c(0, 0, 2),
      evaluation: { theoryEndSem: 90 },
    },
    {
      _id: skill,
      ...place,
      courseId: newId(),
      title: 'Yoga',
      category: 'skill',
      credits: c(0, 0, 0),
      evaluation: null,
    },
    {
      _id: locked,
      ...place,
      courseId: newId(),
      title: 'Optics',
      category: 'ugc',
      credits: c(3, 0, 0),
      evaluation: NOW,
      lockedAt: at,
    },
    {
      _id: silent,
      ...place,
      courseId: newId(),
      workspaceId: quiet,
      title: 'Drawing',
      category: 'ugc',
      credits: c(3, 0, 0),
    },
  ]);
  const seat = { workspaceId: college, status: 'active', source: 'section', ...kept };
  await collection('enrollments').insertMany(
    [theory, lab, project, locked].flatMap((offeringId) =>
      [asha, ravi].map((studentId) => ({ ...seat, offeringId, studentId })),
    ),
  );
  // Asha: 34 of 50 and 16 of 20 in the mid-terms, 8 of 10 in the assignment, 17 of 20 classes. Ravi handed in nothing.
  for (const offeringId of [theory, lab, locked]) {
    const common = { workspaceId: college, offeringId, ...kept };
    const tests = [
      { countsToward: 'midTerm1', maxMarks: 50, total: 34 },
      { countsToward: 'midTerm2', maxMarks: 20, total: 16 },
      { countsToward: 'assignment', maxMarks: 10, total: 8 },
    ];
    for (const [i, { total, ...test }] of tests.entries()) {
      const assessmentId = newId();
      await collection('assessments').insertOne({
        ...{ _id: assessmentId, ...common, ...test, closesAt: new Date(at.getTime() + i) },
        ...{ status: 'results_published', attemptPolicy: 'best' },
      });
      await collection('submissions').insertOne({
        ...{ ...common, assessmentId, studentId: asha, attemptNo: 1, status: 'graded', total },
      });
    }
    await collection('attendances').insertMany(
      Array.from({ length: 20 }, (_, i) => ({
        ...common,
        sessionId: newId(),
        studentId: asha,
        status: i < 17 ? 'present' : 'absent',
      })),
    );
  }
  const by = { updatedBy: teacher, ...kept };
  await collection('rubricMarks').insertMany([
    {
      workspaceId: college,
      offeringId: lab,
      studentId: asha,
      component: 'practice',
      criteria: { ...PRACTICE, practiceViva: 8 },
      ...by,
    },
    { workspaceId: college, offeringId: lab, studentId: ravi, component: 'practice', criteria: PRACTICE, ...by },
  ]);
  const review = (n: number, last: number) => ({
    ...{
      workspaceId: college,
      offeringId: project,
      projectId: newId(),
      title: `Review ${n}`,
      heldOn: at,
      createdBy: teacher,
    },
    marks: [{ studentId: asha, criteria: { ...REVIEW, projectInterpretation: 7, projectReport: last } }],
    ...by,
  });
  await collection('projectReviews').insertMany([review(1, 8), review(2, 9)]);
  // As the release before worked them out, but for a class locked before Asha’s attendance was put right.
  const row = (offeringId: Types.ObjectId, studentId: Types.ObjectId, marks: object) => ({
    ...{ workspaceId: college, offeringId, studentId, trend: 'insufficient', points: [], computedAt: at, ...marks },
  });
  const parts = (first: number, attendance: number) => [
    { key: 'midTerm1', marks: first * 0.68, max: first, count: 1 },
    { key: 'midTerm2', marks: 12, max: 15, count: 1 },
    { key: 'assignment', marks: 4, max: 5, count: 1 },
    { key: 'attendance', marks: attendance, max: 5, count: 20 },
  ];
  const algebra = {
    parts: parts(10, 4),
    attendancePct: 85,
    components: { theory: 26.8 },
    complete: true,
    internalPct: 76.57,
  };
  await collection('internalMarks').insertMany([
    row(theory, asha, algebra),
    row(locked, asha, {
      ...algebra,
      parts: parts(10, 3),
      attendancePct: 80,
      components: { theory: 25.8 },
      internalPct: 73.71,
    }),
    row(lab, asha, {
      ...{ parts: parts(15, 4), attendancePct: 85, components: { theory: 30.200000000000003, practice: 40.5 } },
      ...{ complete: true, internalPct: 78.56 },
    }),
    row(project, asha, {
      parts: [],
      attendancePct: null,
      components: { project: 39.5 },
      complete: true,
      internalPct: 79,
    }),
  ]);
  const exam = (offeringId: Types.ObjectId, externals: object[]) => ({
    ...{
      workspaceId: college,
      offeringId,
      studentId: asha,
      source: 'csv',
      syncRunId: newId(),
      importedAt: at,
      externals,
    },
  });
  await collection('endSemMarks').insertMany([
    exam(theory, [{ component: 'theory', marks: 10, max: 65, absent: false }]),
    exam(lab, [
      { component: 'theory', marks: 40, max: 60, absent: false },
      { component: 'practice', marks: null, max: 50, absent: true },
    ]),
  ]);
  // The names of the release before the last.
  await collection('batches').insertOne({ _id: batch, workspaceId: college, name: '2025', ...kept });
  await collection('intakes').insertOne({
    _id: batch,
    workspaceId: college,
    name: 'BTCSE 2025–29',
    startYear: 2025,
    ...kept,
  });
  await collection('terms').insertOne({
    _id: term,
    workspaceId: college,
    code: '2026-ODD',
    status: 'current',
    ...kept,
  });
  await collection('memberships').insertMany([
    { _id: newId(), workspaceId: college, userId: asha, name: 'Asha', batchId: batch, intakeId: batch, section: 'A' },
    // Taken out of her batch on the release before.
    { _id: newId(), workspaceId: college, userId: sana, name: 'Sana', batchId: batch, intakeId: null },
  ]);
});
afterAll(() => before().dropDatabase());

const MARKS = ['internalMarks', 'rubricMarks', 'projectReviews', 'endSemMarks', 'submissions', 'attendances'];
const everyMark = () => Promise.all(MARKS.map((name) => collection(name).find().sort({ _id: 1 }).toArray()));
const moved = async () => ({
  policies: await collection('markingPolicies').countDocuments(),
  classes: await collection('offerings').countDocuments({ policy: { $exists: true } }),
});

describe('the marking of the release before', () => {
  it('stops the deploy, with nothing written, where one grade would be another', async () => {
    // Brought in out of another maximum than the class’s: that release takes the 40 as they are.
    const off = { offeringId: lab, 'externals.component': 'theory' };
    await collection('endSemMarks').updateOne(off, { $set: { 'externals.$.max': 65 } });
    await expect(deployStep()).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(`Marks would change in 1 classes: Circuits (${String(lab)})`),
    });
    expect(await moved()).toEqual({ policies: 0, classes: 0 });
    await collection('endSemMarks').updateOne(off, { $set: { 'externals.$.max': 60 } });
  });

  it('becomes a policy for all, and each class keeps the copy it had, with every mark as it was', async () => {
    const marks = await everyMark();
    // Asha has 26.8 in Optics now: the class was locked at 25.8, and stays so.
    expect(await deployStep()).toMatchObject([
      { level: 'warn', msg: 'marks kept from before are not what they would be now', class: 'Optics', students: 1 },
    ]);
    expect(await everyMark()).toEqual(marks);
    const policies = await collection('markingPolicies').find().sort({ workspaceId: 1 }).toArray();
    expect(policies).toMatchObject([
      {
        ...{ workspaceId: college, name: 'Marking rules', version: 1, fromYear: null, programIds: [], courseIds: [] },
        ...{ rules: rulesOf(NOW, GRADES), updatedBy: registrar },
      },
      { workspaceId: graded, name: 'Marking rules', rules: rulesOf({}, GRADES), updatedBy: registrar },
    ]);
    const policyOf = async (_id: Types.ObjectId) => (await one('offerings', _id))?.policy;
    const today = { policyId: policies[0]._id, name: 'Marking rules', version: 1, rules: rulesOf(NOW, GRADES) };
    for (const _id of [theory, project, locked]) expect(await policyOf(_id)).toEqual(today);
    expect(await policyOf(lab)).toEqual({
      ...{ policyId: null, name: 'Earlier marking rules', version: 0 },
      rules: rulesOf(FIRST, GRADES),
    });
    // One without credits, and one of a university that keeps no marks here.
    expect([await policyOf(skill), await policyOf(silent)]).toEqual([null, null]);
    // What the release before reads is where it was.
    expect((await one('offerings', theory))?.evaluation).toEqual(NOW);
    expect(await collection('settings').findOne({ workspaceId: college, key: 'evaluation' })).toMatchObject({
      value: NOW,
    });
  });

  it('moves the class that release makes last with the next deploy, and nothing that was changed since', async () => {
    const [late, unruled] = [newId(), newId()];
    const place = {
      workspaceId: college,
      intakeId: batch,
      termId: term,
      status: 'draft',
      category: 'ugc',
      credits: c(3, 0, 0),
    };
    await collection('offerings').insertMany([
      { _id: late, ...place, courseId: newId(), section: 'B', title: 'Algebra B', evaluation: NOW },
      // Made on this release while no policy counted for its batch.
      { _id: unruled, ...place, courseId: newId(), section: 'C', title: 'Algebra C', policy: null },
    ]);
    const changed = { ...rulesOf(NOW, GRADES), rounding: 'nearest' };
    await collection('markingPolicies').updateOne({ workspaceId: college }, { $set: { rules: changed, version: 2 } });
    await collection('markingPolicies').deleteOne({ workspaceId: graded });
    expect(await deployStep()).toEqual([]);
    expect((await one('offerings', late))?.policy).toMatchObject({
      policyId: null,
      version: 0,
      rules: rulesOf(NOW, GRADES),
    });
    expect((await one('offerings', unruled))?.policy).toBeNull();
    expect((await one('offerings', theory))?.policy).toMatchObject({ version: 1, rules: rulesOf(NOW, GRADES) });
    expect(await collection('markingPolicies').find().toArray()).toMatchObject([{ rules: changed, version: 2 }]);
  });
});

describe('a class of the release before that is given a policy while the others are moved', () => {
  it('keeps what it is given', async () => {
    await db();
    const [mine, other] = [await makeOffering(), await makeOffering()];
    await Offering.collection.updateMany({ _id: { $in: [mine._id, other._id] } }, { $unset: { policy: 1 } });
    const given = { ...markedBy(RULES), name: 'Given meanwhile' };
    const write = Offering.collection.updateOne.bind(Offering.collection);
    vi.spyOn(Offering.collection, 'updateOne').mockImplementationOnce(async (...args: Parameters<typeof write>) => {
      await write({ _id: mine._id }, { $set: { policy: given } });
      return write(...args);
    });
    await moveToM24();
    const nameIn = async (which: typeof mine) => (await Offering.findById(which._id).lean())?.policy?.name;
    expect([await nameIn(mine), await nameIn(other)]).toEqual(['Given meanwhile', 'Earlier marking rules']);
  });
});

describe('the names of the release before the last', () => {
  it('are gone, but for a record that has no other', async () => {
    const names = async () => (await before().listCollections().toArray()).map(({ name }) => name);
    expect(await names()).not.toContain('batches');
    const holding = (name: string) => collection(name).countDocuments({ batchId: { $exists: true } });
    expect([await holding('offerings'), await holding('memberships')]).toEqual([0, 0]);
    expect(await one('terms', term)).not.toHaveProperty('status');
    expect(await collection('memberships').findOne({ userId: sana })).toMatchObject({ intakeId: null });

    await collection('batches').insertOne({ _id: lost, workspaceId: college, name: '2026' });
    await collection('memberships').insertOne({ workspaceId: college, userId: newId(), name: 'Tara', batchId: lost });
    expect(await deployStep()).toMatchObject([
      { level: 'warn', msg: 'records without a batch of this release', records: 1 },
    ]);
    expect(await names()).toContain('batches');
    expect(await holding('memberships')).toBe(1);
  });
});
