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
  return run('node_modules/.bin/tsx', args, { env: { ...process.env, MONGODB_URI: url.toString() } });
};

const collection = (name: string) => before().collection(name);
const names = async (name: string) => (await collection(name).indexes()).map((index) => index.name);
const [here, there] = [newId(), newId()];
const [batch, other, theirs] = [newId(), newId(), newId()];
const [cse, course, term, student, evening] = [newId(), newId(), newId(), newId(), newId()];
const [classA, classB, run1] = [newId(), newId(), newId()];
const [untouched, institute, owner, registrar] = [newId(), newId(), newId(), newId()];
const [byFile, elsewhere, early] = [newId(), newId(), newId()];

beforeAll(async () => {
  const at = new Date();
  const kept = { createdAt: at, updatedAt: at };
  await collection('batches').insertMany([
    { _id: batch, workspaceId: here, programId: cse, name: '2025', startYear: 2025, sections: ['A'], ...kept },
    { _id: other, workspaceId: here, programId: newId(), name: '2025–29', startYear: 2025, sections: ['A'], ...kept },
    { _id: theirs, workspaceId: there, programId: newId(), name: '2024–28', startYear: 2024, sections: [], ...kept },
  ]);
  await collection('programs').insertOne({ _id: cse, workspaceId: here, code: 'BTCSE', durationSemesters: 8, ...kept });
  // Two programmes' section A of one course in one term: only the batch tells them apart. And an institute's run.
  await collection('offerings').insertMany([
    { _id: classA, workspaceId: here, courseId: course, termId: term, batchId: batch, section: 'A', title: 'DS · A' },
    { _id: classB, workspaceId: here, courseId: course, termId: term, batchId: other, section: 'A', title: 'DS · A' },
    { _id: run1, workspaceId: there, courseId: newId(), termId: null, batchId: null, section: null, title: 'JEE' },
  ]);
  await collection('memberships').insertMany([
    { _id: newId(), workspaceId: here, userId: student, name: 'Asha', batchId: batch, section: 'A' },
    { _id: newId(), workspaceId: here, userId: evening, name: 'Ravi' },
    { _id: newId(), workspaceId: here, userId: byFile, name: 'Sana', batchId: batch, section: 'A' },
    { _id: newId(), workspaceId: here, userId: elsewhere, name: 'Tara', batchId: batch, section: 'B' },
    { _id: newId(), workspaceId: here, userId: early, name: 'Uma', batchId: batch, section: 'A' },
  ]);
  // Asha came in with the batch; what someone did by hand is told by its source, or by where the student belongs.
  await collection('enrollments').insertMany([
    { workspaceId: here, offeringId: classA, studentId: student, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: evening, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: byFile, status: 'active', source: 'csv', ...kept },
    { workspaceId: here, offeringId: classA, studentId: elsewhere, status: 'active', source: 'copy', ...kept },
    { workspaceId: here, offeringId: classA, studentId: early, status: 'active', ...kept },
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
  await collection('offerings').createIndex(
    { courseId: 1, termId: 1, batchId: 1, section: 1 },
    {
      unique: true,
      partialFilterExpression: { termId: { $gt: new mongoose.Types.ObjectId('0'.repeat(24)) } },
      name: 'courseId_1_termId_1_batchId_1_section_1_set',
    },
  );
  await collection('memberships').createIndex({ workspaceId: 1, batchId: 1, section: 1 });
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
    // The oldest enrolments do not say how they came.
    expect([student, early, evening, byFile, elsewhere].map(sourceOf)).toEqual([
      ...['section', 'section', 'copy', 'csv', 'copy'],
    ]);
    expect((await collection('enrollments').findOne({ offeringId: run1 }))?.source).toBe('copy');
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
    expect(offerings).toContain('courseId_1_termId_1_intakeId_1_section_1_set');
    expect([...offerings, ...(await names('memberships'))].filter((name) => /batchId/.test(name ?? ''))).toEqual([]);
    const next = { workspaceId: here, courseId: course, termId: term, section: 'B', title: 'DS · B' };
    await collection('offerings').insertMany([
      { ...next, intakeId: batch },
      { ...next, intakeId: other },
    ]);
    await expect(collection('offerings').insertOne({ ...next, intakeId: other })).rejects.toThrow('E11000');
  });

  it('does not come back with the next deploy once someone has taken it off a person', async () => {
    await collection('memberships').updateOne({ userId: student }, { $unset: { intakeId: 1 } });
    await collection('settings').deleteOne({ workspaceId: untouched, key: 'attendanceRule' });
    await deployStep();
    expect(await collection('memberships').findOne({ userId: student })).not.toHaveProperty('intakeId');
    expect(await collection('intakes').countDocuments()).toBe(3);
    // A university made after the move has no least attendance until it sets one.
    expect(await collection('settings').countDocuments({ key: 'attendanceRule' })).toBe(1);
  });
});
