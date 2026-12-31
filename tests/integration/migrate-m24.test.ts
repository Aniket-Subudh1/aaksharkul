import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mongoose, { type Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markedBy, newId, RULES } from '../factories';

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

const at = new Date('2026-12-31T10:00:00Z');
const kept = { createdAt: at, updatedAt: at };
const [college, other] = [newId(), newId()];
const [civil, plain, elsewhere] = [newId(), newId(), newId()];
const [algebra, optics] = [newId(), newId()];
const [ruled, waiting, lost] = [newId(), newId(), newId()];
const [shared, worked] = [newId(), newId()];

const LONG = `Work ${'with everyone '.repeat(8)}`.trim();
const link = (outcome: string, level = 2) => ({ coId: newId(), outcome, level });
// What the internal marks and the exam count in a course outcome, as two shares of 1. To a computer 100 times the first
// is a hair more than 55.
const SHARES = { cieWeight: 0.55, seeWeight: 0.45 };
// As the release before has them: what a class is marked by, and beside it what the one before that read.
const policy = markedBy(RULES);

beforeAll(async () => {
  const programme = { workspaceId: college, status: 'active', baskets: [], ...kept };
  await collection('programs').insertMany([
    {
      ...{ _id: civil, ...programme, code: 'BTCIV', name: 'Civil Engineering' },
      outcomeTitles: [
        { code: 'PSO2', title: LONG },
        { code: 'PO1', title: 'Engineering knowledge' },
        { code: 'PO3', title: 'Design' },
      ],
    },
    // It has the titles of nobody, and no course that says what it is for.
    { _id: plain, ...programme, code: 'BAENG', name: 'English', outcomeTitles: [] },
    { _id: elsewhere, ...programme, workspaceId: other, code: 'BTCIV', name: 'Civil', outcomeTitles: [] },
  ]);
  await collection('courses').insertMany([
    // Listed by the programme.
    {
      ...{ _id: algebra, workspaceId: college, code: 'CV1', title: 'Algebra', ...kept },
      coMap: [link('PO5'), link('PO1'), link('PO5', 3)],
    },
    // Taught to one of its batches alone.
    { _id: optics, workspaceId: college, code: 'CV2', title: 'Optics', coMap: [link('PSO3')], ...kept },
  ]);
  await collection('curriculumentries').insertOne({
    ...{ workspaceId: college, programId: civil, courseId: algebra, courseCode: 'CV1', ...kept },
  });
  const place = { workspaceId: college, programId: civil, termId: newId(), section: 'A', category: 'ugc', ...kept };
  await collection('offerings').insertMany([
    { ...{ _id: ruled, ...place, courseId: optics, title: 'Optics' }, evaluation: { theoryEndSem: 60 }, policy },
    { ...{ _id: waiting, ...place, courseId: optics, section: 'B', title: 'Optics' }, evaluation: null, policy: null },
  ]);
  await collection('settings').insertMany([
    { workspaceId: college, key: 'evaluation', value: { theoryEndSem: 60 }, moved: true, updatedBy: newId(), ...kept },
    { workspaceId: college, key: 'grading', value: { showSgpa: true }, moved: true, updatedBy: newId(), ...kept },
    { workspaceId: college, key: 'attendanceRule', value: { minPct: 80 }, updatedBy: newId(), ...kept },
    { _id: shared, workspaceId: college, key: 'attainment', value: { targetPct: 60, ...SHARES }, ...kept },
  ]);
  await collection('attainments').insertOne({
    ...{ _id: worked, workspaceId: college, offeringId: ruled, config: { targetPct: 60, ...SHARES }, ...kept },
  });
});
afterAll(() => before().dropDatabase());

describe('the outcomes of the release before', () => {
  it('become each programme’s own, under the codes they had, and no link of a course changes', async () => {
    const courses = await collection('courses').find().toArray();
    expect(await deployStep()).toEqual([]);
    const outcome = (code: string, name: string, statement = '') => ({
      ...{ code, kind: code.startsWith('PSO') ? 'pso' : 'po', name, statement },
    });
    expect((await one('programs', civil))?.outcomes).toEqual([
      outcome('PO1', 'Engineering knowledge'),
      // Nobody named PO2 or links to it, but codes have no gap.
      outcome('PO2', 'PO2'),
      outcome('PO3', 'Design'),
      outcome('PO4', 'PO4'),
      outcome('PO5', 'PO5'),
      outcome('PSO1', 'PSO1'),
      // Longer than a name is now.
      outcome('PSO2', 'PSO2', LONG),
      outcome('PSO3', 'PSO3'),
    ]);
    expect((await one('programs', plain))?.outcomes).toEqual([]);
    expect((await one('programs', elsewhere))?.outcomes).toEqual([]);
    expect(await collection('courses').find().toArray()).toEqual(courses);
    // What that release reads is where it was.
    expect((await one('programs', civil))?.outcomeTitles).toHaveLength(3);
  });

  it('are moved once: what a programme has made of them since stays', async () => {
    const mine = [{ code: 'PO1', kind: 'po', name: 'Knowledge', statement: 'Knows it.' }];
    await collection('programs').updateOne({ _id: civil }, { $set: { outcomes: mine } });
    const late = newId();
    await collection('programs').insertOne({
      ...{ _id: late, workspaceId: college, code: 'BTMEC', name: 'Mechanical', status: 'active', ...kept },
      outcomeTitles: [{ code: 'PO1', title: 'Made last' }],
    });
    expect(await deployStep()).toEqual([]);
    expect((await one('programs', civil))?.outcomes).toEqual(mine);
    expect((await one('programs', late))?.outcomes).toMatchObject([{ code: 'PO1', name: 'Made last' }]);
  });
});

describe('the names of the release before the last', () => {
  it('are gone, but for a class that has no other', async () => {
    expect(await one('offerings', ruled)).toMatchObject({ policy });
    for (const _id of [ruled, waiting]) expect(await one('offerings', _id)).not.toHaveProperty('evaluation');
    expect((await collection('settings').find().toArray()).map(({ key }) => key)).toEqual([
      'attendanceRule',
      'attainment',
    ]);

    await collection('offerings').insertOne({
      ...{ _id: lost, workspaceId: college, courseId: algebra, termId: newId(), section: 'C', category: 'ugc' },
      ...{ title: 'Algebra', evaluation: { theoryEndSem: 60 }, ...kept },
    });
    expect(await deployStep()).toMatchObject([
      { level: 'warn', msg: 'classes made by the release before the last have no marking policy', classes: 1 },
    ]);
    expect(await one('offerings', lost)).toHaveProperty('evaluation');
  });
});

describe('what the internal marks count beside the exam', () => {
  it('is one percentage now, in the settings and in what was worked out with them', async () => {
    expect((await one('settings', shared))?.value).toEqual({ targetPct: 60, ...SHARES, internalPct: 55 });
    expect((await one('attainments', worked))?.config).toEqual({ targetPct: 60, ...SHARES, internalPct: 55 });
  });

  it('is moved once: what is set since stays', async () => {
    await collection('settings').updateOne({ _id: shared }, { $set: { 'value.internalPct': 40 } });
    await deployStep();
    expect((await one('settings', shared))?.value).toMatchObject({ internalPct: 40 });
  });
});
