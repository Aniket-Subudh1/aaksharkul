import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { Course } from '@/lib/models/course';
import { Department } from '@/lib/models/department';
import { TestStats } from '@/lib/models/test-stats';
import { acrossWorkspaces, NoWorkspace, setFallbackWorkspace, withWorkspace } from '@/lib/tenancy';
import { newId, TEST_WORKSPACE_ID } from '../factories';

// M19 T4 (WSP-07, WSP-08): one plugin keeps every read and write in the workspace in scope.
const A = String(newId());
const B = String(newId());
const inA = <T>(fn: () => Promise<T>) => withWorkspace(A, fn);
const inB = <T>(fn: () => Promise<T>) => withWorkspace(B, fn);
const course = (code: string, title = 'Mechanics') => ({
  code,
  title,
  credits: { theory: 3, practice: 0, project: 1 },
});

beforeAll(async () => {
  await db();
  await Promise.all([Course, Department, TestStats].map((m) => m.createIndexes()));
  // These tests name their workspaces; with none named, a query must fail rather than use the tests' own.
  setFallbackWorkspace(null);
  await inA(() => Course.create([course('PHY101'), course('PHY102', 'Optics')]));
  await inB(() => Course.create(course('PHY101', 'Their mechanics')));
});

afterAll(() => setFallbackWorkspace(TEST_WORKSPACE_ID));

describe('reads', () => {
  it('see only their own workspace, though both use the same code', async () => {
    expect((await inA(() => Course.find({}).lean())).map((c) => c.code).sort()).toEqual(['PHY101', 'PHY102']);
    expect((await inB(() => Course.find({ code: 'PHY101' }).lean())).map((c) => c.title)).toEqual(['Their mechanics']);
    expect(await inA(() => Course.countDocuments())).toBe(2);
    expect(await inB(() => Course.distinct('code'))).toEqual(['PHY101']);
    const theirs = await inB(() => Course.findOne({ code: 'PHY101' }, { _id: 1 }).lean());
    expect(await inA(() => Course.findById(theirs?._id).lean())).toBeNull();
    expect(await inA(() => Course.exists({ _id: theirs?._id }))).toBeNull();
  });

  it('add the workspace to an aggregation', async () => {
    const codes = await inA(() => Course.aggregate<{ _id: string }>([{ $group: { _id: '$code' } }]));
    expect(codes.map((c) => c._id).sort()).toEqual(['PHY101', 'PHY102']);
  });

  it('find only their own workspace’s in an aggregation that searches for a word both have', async () => {
    const words = { $match: { $text: { $search: 'mechanics' } } };
    const found = async (over = {}) =>
      (await Course.aggregate<{ title: string }>([{ $match: { ...words.$match, ...over } }])).map((c) => c.title);
    expect(await inA(found)).toEqual(['Mechanics']);
    expect(await inB(found)).toEqual(['Their mechanics']);
    // Whatever else is asked for still counts, but not another workspace.
    expect(await inA(() => found({ code: 'PHY102' }))).toEqual([]);
    expect(await inA(() => found({ workspaceId: new Types.ObjectId(B) }))).toEqual(['Mechanics']);
    await expect(found()).rejects.toBeInstanceOf(NoWorkspace);
    // What the caller asked with stays as it was, for the count beside it.
    await inA(() => Course.aggregate([words]));
    expect(words).toEqual({ $match: { $text: { $search: 'mechanics' } } });
  });

  it('fail with no workspace in scope, and see every workspace only across them', async () => {
    await expect(Course.find({}).lean()).rejects.toBeInstanceOf(NoWorkspace);
    await expect(Course.aggregate([{ $match: {} }])).rejects.toBeInstanceOf(NoWorkspace);
    expect(await acrossWorkspaces(() => Course.countDocuments({ code: 'PHY101' }))).toBe(2);
  });

  it('refuse an estimated count, which cannot be filtered', async () => {
    await expect(inA(() => Course.estimatedDocumentCount())).rejects.toThrow(/countDocuments/);
  });
});

describe('writes', () => {
  it('stamp new records, keep codes unique within a workspace only, and fail with none in scope', async () => {
    const made = await inA(() => Department.create({ code: 'CSE', name: 'Computing' }));
    expect(String(made.workspaceId)).toBe(A);
    await expect(inA(() => Department.create({ code: 'CSE', name: 'Again' }))).rejects.toThrow(/duplicate key/);
    await expect(inB(() => Department.create({ code: 'CSE', name: 'Theirs' }))).resolves.toBeTruthy();
    await expect(Department.create({ code: 'ECE', name: 'Nowhere' })).rejects.toBeInstanceOf(NoWorkspace);
  });

  it('stamp insertMany and bulkWrite, and filter their updates and deletes', async () => {
    await inA(() => Department.insertMany([{ code: 'ME', name: 'Mechanical' }]));
    await inA(() =>
      Department.bulkWrite([
        { insertOne: { document: { code: 'CE', name: 'Civil' } } },
        { updateMany: { filter: {}, update: { $set: { status: 'archived' } } } },
      ]),
    );
    const theirs = await inB(() => Department.find({}, { code: 1, status: 1 }).lean());
    expect(theirs.map((d) => [d.code, d.status])).toEqual([['CSE', 'active']]);
    const ours = await inA(() => Department.find({}, { code: 1, status: 1 }).lean());
    expect(ours.every((d) => d.status === 'archived')).toBe(true);
    await inA(() => Department.bulkWrite([{ deleteMany: { filter: { code: 'CSE' } } }]));
    expect(await inB(() => Department.countDocuments({ code: 'CSE' }))).toBe(1);
  });

  it('filter updates, upserts and deletes, and give an upsert its workspace', async () => {
    await inA(() => Course.updateMany({}, { $set: { status: 'archived' } }));
    expect((await inB(() => Course.findOne({ code: 'PHY101' }).lean()))?.status).toBe('draft');
    const id = new Types.ObjectId();
    await inB(() => TestStats.replaceOne({ _id: id }, { takers: 3, computedAt: new Date() }, { upsert: true }));
    expect(String((await inB(() => TestStats.findById(id).lean()))?.workspaceId)).toBe(B);
    expect(await inA(() => TestStats.findById(id).lean())).toBeNull();
    await inA(() => Course.deleteMany({ code: 'PHY101' }));
    expect(await inB(() => Course.countDocuments({ code: 'PHY101' }))).toBe(1);
  });

  it('refuse to save or delete a record in another workspace than its own', async () => {
    const theirs = await inB(() => Course.findOne({ code: 'PHY101' }));
    if (!theirs) throw new Error('missing');
    theirs.title = 'Changed from A';
    await expect(inA(() => theirs.save())).rejects.toThrow(/another workspace/);
    await expect(inA(() => theirs.deleteOne())).rejects.toThrow(/another workspace/);
    await expect(inA(() => Course.create({ ...course('X1'), workspaceId: B }))).rejects.toThrow(/another workspace/);
  });
});
