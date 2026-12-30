import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../factories';

// M24 (§13): `scripts/sync-indexes.ts` as every deploy runs it, on a database the release before wrote. It is one of its
// own, as the models of these tests build today's indexes in theirs, and is written and read through the driver.

const run = promisify(execFile);
const before = () => mongoose.connection.getClient().db(`${mongoose.connection.name}_before`);
const deployStep = () => {
  const url = new URL(process.env.MONGODB_URI ?? '');
  url.pathname = `/${before().databaseName}`;
  const args = ['--conditions=react-server', 'scripts/sync-indexes.ts'];
  // As on a server: only a test's connection builds the models' indexes by itself.
  return run('node_modules/.bin/tsx', args, {
    env: { ...process.env, NODE_ENV: 'development', MONGODB_URI: url.toString() },
  });
};

const collection = (name: string) => before().collection(name);
const names = async (name: string) => (await collection(name).indexes()).map((index) => index.name);
const oldClassIndex = () =>
  collection('offerings').createIndex(
    { courseId: 1, termId: 1, batchId: 1, section: 1 },
    {
      unique: true,
      partialFilterExpression: { termId: { $gt: new mongoose.Types.ObjectId('0'.repeat(24)) } },
      name: 'courseId_1_termId_1_batchId_1_section_1_set',
    },
  );
const [here, there] = [newId(), newId()];
const [batch, other, theirs] = [newId(), newId(), newId()];
const [cse, course, term, student, evening] = [newId(), newId(), newId(), newId(), newId()];
const [classA, classB, run1] = [newId(), newId(), newId()];
const [untouched, institute, owner, registrar] = [newId(), newId(), newId(), newId()];
const [byFile, elsewhere, early] = [newId(), newId(), newId()];
const [chosen, classE] = [newId(), newId()];
const [guest, gone] = [newId(), newId()];

beforeAll(async () => {
  const at = new Date();
  const kept = { createdAt: at, updatedAt: at };
  await collection('batches').insertMany([
    { _id: batch, workspaceId: here, programId: cse, name: '2025', startYear: 2025, sections: ['A'], ...kept },
    { _id: other, workspaceId: here, programId: newId(), name: '2025–29', startYear: 2025, sections: ['A'], ...kept },
    { _id: theirs, workspaceId: there, programId: newId(), name: '2024–28', startYear: 2024, sections: [], ...kept },
  ]);
  // Students choose from one of its two baskets.
  const baskets = [
    { name: 'Basket I', scope: 'core' },
    { name: 'Electives', scope: 'choice' },
  ];
  await collection('programs').insertOne({
    ...{ _id: cse, workspaceId: here, code: 'BTCSE', durationSemesters: 8, baskets, ...kept },
  });
  const listed = { workspaceId: here, programId: cse, semester: null, ...kept };
  await collection('curriculumentries').insertMany([
    { ...listed, courseId: course, courseCode: 'CSE1', basket: 'Basket I' },
    { ...listed, courseId: chosen, courseCode: 'CSE2', basket: 'Electives' },
  ]);
  // Two programmes' section A of one course in one term: only the batch tells them apart. And an institute's run.
  await collection('offerings').insertMany([
    { _id: classA, workspaceId: here, courseId: course, termId: term, batchId: batch, section: 'A', title: 'DS · A' },
    { _id: classB, workspaceId: here, courseId: course, termId: term, batchId: other, section: 'A', title: 'DS · A' },
    { _id: classE, workspaceId: here, courseId: chosen, termId: term, batchId: batch, section: 'A', title: 'AI · A' },
    { _id: run1, workspaceId: there, courseId: newId(), termId: null, batchId: null, section: null, title: 'JEE' },
  ]);
  await collection('memberships').insertMany([
    { _id: newId(), workspaceId: here, userId: student, name: 'Asha', batchId: batch, section: 'A' },
    { _id: newId(), workspaceId: here, userId: evening, name: 'Ravi' },
    { _id: newId(), workspaceId: here, userId: byFile, name: 'Sana', batchId: batch, section: 'A' },
    { _id: newId(), workspaceId: here, userId: elsewhere, name: 'Tara', batchId: batch, section: 'B' },
    { _id: newId(), workspaceId: here, userId: early, name: 'Uma', batchId: batch, section: 'A', rollNo: 'zo6/1' },
    { _id: newId(), workspaceId: here, userId: guest, name: 'Zoya', rollNo: 'zo6/2', employeeId: 'e7' },
    { _id: newId(), workspaceId: here, userId: newId(), name: 'Zubin', rollNo: 'ZO6/2' },
  ]);
  // Asha came in with the batch; what someone did by hand is told by its source, or by where the student belongs.
  await collection('enrollments').insertMany([
    { workspaceId: here, offeringId: classA, studentId: student, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: evening, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: byFile, status: 'active', source: 'csv', ...kept },
    { workspaceId: here, offeringId: classA, studentId: elsewhere, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: early, status: 'active', ...kept },
    { workspaceId: here, offeringId: classA, studentId: guest, status: 'dropped', ...kept },
    { workspaceId: here, offeringId: classA, studentId: gone, status: 'dropped', ...kept },
    { workspaceId: here, offeringId: classE, studentId: student, status: 'active', source: 'copy', ...kept },
    { workspaceId: there, offeringId: run1, studentId: student, status: 'active', source: 'copy', ...kept },
  ]);
  await collection('gradeSheets').insertOne({ workspaceId: here, termId: term, studentId: student, batchId: batch });
  await collection('attainments').insertOne({ workspaceId: here, offeringId: classA, batchId: batch });
  await collection('syncruns').insertOne({ workspaceId: here, kind: 'grade_sheets', batchId: batch, termId: term });
  // `here` and `untouched` are universities, the first with a marking policy someone has changed; the other sells courses.
  await collection('workspaces').insertMany([
    { _id: here, name: 'North College', slug: 'north', modules: ['structure', 'live'], ownerId: owner, ...kept },
    { _id: untouched, name: 'South College', slug: 'south', modules: ['structure', 'live'], ownerId: owner, ...kept },
    { _id: institute, name: 'Rank Academy', slug: 'rank', modules: ['store', 'batches'], ownerId: owner, ...kept },
  ]);
  await collection('settings').insertMany([
    { workspaceId: here, key: 'evaluation', value: { attendanceMinPct: 80 }, updatedBy: registrar, ...kept },
    { workspaceId: institute, key: 'lessons', value: { completePct: 80 }, updatedBy: owner, ...kept },
  ]);
  await oldClassIndex();
  await collection('memberships').createIndex({ workspaceId: 1, batchId: 1, section: 1 });
  // A dev server built this one before its second condition.
  await collection('offerings').createIndex(
    { courseId: 1, termId: 1, intakeId: 1, section: 1 },
    {
      unique: true,
      partialFilterExpression: { intakeId: { $gt: new mongoose.Types.ObjectId('0'.repeat(24)) } },
      name: 'courseId_1_termId_1_intakeId_1_section_1_set',
    },
  );
  // A deploy began to move them and stopped. The release before served on, and there the batch got its section and Asha her
  // batch.
  await collection('intakes').insertOne({
    ...{ _id: batch, workspaceId: here, programId: cse, name: 'BTCSE 2025–29', startYear: 2025, sections: [], ...kept },
  });
  await collection('memberships').updateOne({ userId: student }, { $set: { intakeId: other } });
  await deployStep();
});
afterAll(() => before().dropDatabase());

describe('the yearly batches of the release before', () => {
  it('are intakes with the same ids, in every workspace, called by their programme; the old ones stay', async () => {
    const [moved, old] = await Promise.all(
      ['intakes', 'batches'].map((name) => collection(name).find().sort({ _id: 1 }).toArray()),
    );
    expect(moved).toHaveLength(3);
    expect(old.find((b) => batch.equals(b._id))?.name).toBe('2025');
    expect(moved).toEqual(old.map((b) => (batch.equals(b._id) ? { ...b, name: 'BTCSE 2025–29' } : b)));
  });

  it('are named by what named them, beside the old name', async () => {
    const offerings = await collection('offerings').find().sort({ title: 1, _id: 1 }).toArray();
    expect(offerings.map((o) => [o._id, o.intakeId, o.batchId])).toEqual([
      [classE, batch, batch],
      [classA, batch, batch],
      [classB, other, other],
      [run1, null, null],
    ]);
    const [asha, ravi] = await collection('memberships').find().sort({ name: 1 }).toArray();
    expect([asha.intakeId, asha.batchId]).toEqual([batch, batch]);
    expect(ravi).not.toHaveProperty('intakeId');
    for (const name of ['gradeSheets', 'attainments', 'syncruns']) {
      expect((await collection(name).findOne())?.intakeId).toEqual(batch);
    }
  });

  it('mark who came into a class with their batch and section, so that a change of section takes them along', async () => {
    const rows = await collection('enrollments').find({ offeringId: classA }).toArray();
    const sourceOf = (who: typeof student) => rows.find((row) => who.equals(row.studentId))?.source;
    // The oldest enrolments do not say how they came. A teacher took the guest out, who is still here and stays out; the
    // last has left the university, and may come back in with their section.
    expect([student, early, evening, byFile, elsewhere, guest, gone].map(sourceOf)).toEqual([
      ...['section', 'section', 'copy', 'csv', 'copy', 'single', undefined],
    ]);
    expect((await collection('enrollments').findOne({ offeringId: run1 }))?.source).toBe('copy');
  });

  it('mark a class of a course students choose, and leave who is in it there when their section changes', async () => {
    const one = async (_id: typeof classE) => (await collection('offerings').findOne({ _id }))?.elective;
    expect([await one(classE), await one(classA), await one(classB)]).toEqual([true, false, false]);
    expect((await collection('enrollments').findOne({ offeringId: classE }))?.source).toBe('copy');
  });

  it('leaves numbers in capitals, as every list reads them, but one that somebody else has so', async () => {
    const people = await collection('memberships').find({ name: /^[UZ]/ }).sort({ name: 1 }).toArray();
    expect(people.map(({ rollNo, employeeId }) => [rollNo, employeeId])).toEqual([
      ['ZO6/1', undefined],
      ['zo6/2', 'E7'],
      ['ZO6/2', undefined],
    ]);
  });

  it('leaves each university the least attendance it had: its own, or the 75 % nobody had changed', async () => {
    const rules = await collection('settings').find({ key: 'attendanceRule' }).toArray();
    expect(rules).toHaveLength(2);
    expect(rules.find((rule) => here.equals(rule.workspaceId))).toMatchObject({
      value: { minPct: 80 },
      updatedBy: registrar,
    });
    expect(rules.find((rule) => untouched.equals(rule.workspaceId))).toMatchObject({
      value: { minPct: 75 },
      updatedBy: owner,
    });
  });

  it('leaves no index that would see a new class as one of no batch', async () => {
    const offerings = await names('offerings');
    expect(offerings).toContain('courseId_1_termId_1_intakeId_1_section_1_both_set');
    expect(offerings).not.toContain('courseId_1_termId_1_intakeId_1_section_1_set');
    expect([...offerings, ...(await names('memberships'))].filter((name) => /batchId/.test(name ?? ''))).toEqual([]);
    const next = { workspaceId: here, courseId: course, termId: term, section: 'B', title: 'DS · B' };
    await collection('offerings').insertMany([
      { ...next, intakeId: batch },
      { ...next, intakeId: other },
    ]);
    await expect(collection('offerings').insertOne({ ...next, intakeId: other })).rejects.toThrow('E11000');
  });

  it('that the release before still adds, or after it came back, move with the next deploy; none undoes a later change', async () => {
    const [late, again, newcomer, waiting] = [newId(), newId(), newId(), newId()];
    const added2026 = { workspaceId: here, programId: cse, name: '2026', startYear: 2026, sections: ['A'] };
    const added2027 = { ...added2026, name: '2027', startYear: 2027 };
    // The second was missed after the switch, and added once more on this release.
    await collection('intakes').insertOne({ ...added2027, name: 'BTCSE 2027–31' });
    await collection('batches').insertMany([
      { _id: again, ...added2027 },
      { _id: late, ...added2026 },
    ]);
    await collection('memberships').insertMany([
      { workspaceId: here, userId: newcomer, name: 'Vani', batchId: late, section: 'C' },
      { workspaceId: here, userId: waiting, name: 'Yash', batchId: again, section: 'A' },
    ]);
    // Its classes name their batch the old way alone, and are of two batches all the same. The first of them was made on
    // this release too. Of the last, a course students choose, nothing says so.
    const theirs = { workspaceId: here, courseId: course, termId: term, section: 'C', title: 'DS · C' };
    await collection('offerings').deleteMany({ section: 'B' });
    await collection('offerings').insertOne({ ...theirs, intakeId: batch, elective: false });
    const { insertedIds: made } = await collection('offerings').insertMany([
      { ...theirs, batchId: batch },
      { ...theirs, batchId: late },
      { ...theirs, batchId: other },
      { ...theirs, courseId: chosen, batchId: batch },
    ]);
    const seat = { workspaceId: here, status: 'active', source: 'copy' };
    await collection('enrollments').insertMany([
      { ...seat, offeringId: made[1], studentId: newcomer },
      { ...seat, offeringId: made[3], studentId: newcomer },
    ]);
    // It was deployed once more, and built its own index again.
    await oldClassIndex();
    // On this release someone took Asha out of her batch and gave it a second section.
    await collection('memberships').updateOne({ userId: student }, { $set: { intakeId: null } });
    await collection('intakes').updateOne({ _id: batch }, { $set: { sections: ['A', 'B'] } });
    await collection('settings').deleteOne({ workspaceId: untouched, key: 'attendanceRule' });
    await deployStep();
    expect(await collection('intakes').findOne({ _id: late })).toMatchObject({
      name: 'BTCSE 2026–30',
      sections: ['A'],
    });
    expect((await collection('memberships').findOne({ userId: newcomer }))?.intakeId).toEqual(late);
    expect(await collection('intakes').findOne({ _id: again })).toBeNull();
    expect(await collection('memberships').findOne({ userId: waiting })).not.toHaveProperty('intakeId');
    const madeThere = { _id: { $in: Object.values(made) } };
    const classes = await collection('offerings').find(madeThere).sort({ _id: 1 }).toArray();
    expect(classes.map((one) => one.intakeId)).toEqual([undefined, late, other, batch]);
    expect(classes.map((one) => one.elective)).toEqual([undefined, false, false, true]);
    const seats = await collection('enrollments').find({ studentId: newcomer }).sort({ _id: 1 }).toArray();
    expect(seats.map((one) => one.source)).toEqual(['section', 'copy']);
    expect((await collection('memberships').findOne({ userId: student }))?.intakeId).toBeNull();
    expect((await collection('intakes').findOne({ _id: batch }))?.sections).toEqual(['A', 'B']);
    // A university made after the move has no least attendance until it sets one.
    expect(await collection('settings').countDocuments({ key: 'attendanceRule' })).toBe(1);
  });
});
