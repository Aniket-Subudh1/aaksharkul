import type { AnyKeys } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import { Membership, type MembershipDoc } from '@/lib/models/membership';
import { Role, type RoleDoc } from '@/lib/models/role';
import { Workspace, type WorkspaceDoc } from '@/lib/models/workspace';
import { KIND_MODULES } from '@/lib/schemas/modules';
import { withWorkspace } from '@/lib/tenancy';
import { newId } from '../factories';

// M19 T3: the rules the three new collections keep on their own (WSP-08: codes and names unique within a workspace).
beforeAll(async () => {
  await db();
  await Promise.all([Workspace, Membership, Role].map((m) => m.createIndexes()));
});

let n = 0;
const workspace = (over: AnyKeys<WorkspaceDoc> = {}) =>
  Workspace.create({
    name: 'Asha Physics',
    slug: `asha-physics-${++n}`,
    modules: KIND_MODULES.individual,
    ownerId: newId(),
    createdBy: newId(),
    ...over,
  });
const member = (workspaceId: unknown, over: AnyKeys<MembershipDoc> = {}) =>
  withWorkspace(String(workspaceId), () =>
    Membership.create({
      userId: newId(),
      name: 'Ravi',
      email: `ravi${++n}@example.test`,
      addedBy: newId(),
      ...over,
    }),
  );

describe('workspaces', () => {
  it('start as an active Individual workspace', async () => {
    const w = await workspace();
    expect(w).toMatchObject({ kind: 'individual', status: 'active', modules: [...KIND_MODULES.individual] });
  });

  it('refuse a taken, reserved or badly formed address, and modules without core', async () => {
    const w = await workspace();
    await expect(workspace({ slug: w.slug })).rejects.toThrow(/duplicate key/);
    await expect(workspace({ slug: 'admin' })).rejects.toThrow(/reserved/);
    await expect(workspace({ slug: '-asha' })).rejects.toThrow(/slug/);
    await expect(workspace({ slug: 'Asha' })).rejects.toThrow(/slug/);
    await expect(workspace({ modules: ['store'] })).rejects.toThrow(/always has core/);
  });
});

describe('memberships', () => {
  it('are one per account and workspace', async () => {
    const [a, b] = await Promise.all([workspace(), workspace()]);
    const userId = newId();
    await member(a._id, { userId });
    await expect(member(a._id, { userId })).rejects.toThrow(/duplicate key/);
    await expect(member(b._id, { userId })).resolves.toBeTruthy();
  });

  it('keep roll numbers unique within a workspace only', async () => {
    const [a, b] = await Promise.all([workspace(), workspace()]);
    await member(a._id, { rollNo: '2501CSE001' });
    await expect(member(a._id, { rollNo: '2501CSE001' })).rejects.toThrow(/duplicate key/);
    await expect(member(b._id, { rollNo: '2501CSE001' })).resolves.toBeTruthy();
    // Many members without a roll number.
    await member(a._id);
    await expect(member(a._id)).resolves.toBeTruthy();
  });

  it('hold at most five roles, and an empty scope by default', async () => {
    const w = await workspace();
    const m = await member(w._id);
    expect(m.scope).toMatchObject({ schoolIds: [], departmentIds: [], batchIds: [] });
    expect(m).toMatchObject({ candidate: false, status: 'active', roleIds: [] });
    await expect(member(w._id, { roleIds: Array.from({ length: 6 }, newId) })).rejects.toThrow(/at most 5 roles/);
  });
});

describe('roles', () => {
  const role = (workspaceId: unknown, over: AnyKeys<RoleDoc> = {}) =>
    withWorkspace(String(workspaceId), () =>
      Role.create({ name: 'Accounts', description: 'Sees sales', createdBy: newId(), ...over }),
    );

  it('have names unique in a workspace whatever their case, and one document per preset', async () => {
    const [a, b] = await Promise.all([workspace(), workspace()]);
    await role(a._id);
    await expect(role(a._id, { name: 'accounts' })).rejects.toThrow(/duplicate key/);
    await expect(role(b._id, { name: 'ACCOUNTS' })).resolves.toBeTruthy();
    await role(a._id, { name: 'Teacher', preset: 'teacher' });
    await expect(role(a._id, { name: 'Teacher 2', preset: 'teacher' })).rejects.toThrow(/duplicate key/);
  });

  it('accept only permissions that exist', async () => {
    const w = await workspace();
    await expect(role(w._id, { name: 'Odd', permissions: ['students.delete'] })).rejects.toThrow(/permissions/);
    await expect(role(w._id, { name: 'Sales', permissions: ['store.sales'] })).resolves.toBeTruthy();
  });
});
