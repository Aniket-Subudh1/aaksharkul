import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renameWorkspace, saveSettings } from '@/app/(app)/settings/actions';
import { getSettingsOverview } from '@/lib/data/settings';
import { db } from '@/lib/db';
import { AuditLog } from '@/lib/models/audit-log';
import { Workspace } from '@/lib/models/workspace';
import type { ModuleKey } from '@/lib/schemas/modules';
import { form, makeUser, signInAs, TEST_WORKSPACE_ID } from '../factories';

let stored: ModuleKey[] = [];
let name = '';

beforeAll(async () => {
  await db();
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { modules: 1, name: 1 }).lean();
  stored = workspace?.modules ?? [];
  name = workspace?.name ?? '';
});

afterEach(async () => {
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored, name } });
});

const without = (...keys: ModuleKey[]) =>
  Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: stored.filter((k) => !keys.includes(k)) } });

// M20 T11 (SMP-10).
describe('Settings', () => {
  it('lists only the sections of modules the workspace has, in plain words', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const all = (await getSettingsOverview()).map((s) => s.key);
    expect(all).toContain('attainment');
    await without('outcomes', 'live');
    const some = await getSettingsOverview();
    expect(some.map((s) => s.key)).not.toContain('attainment');
    expect(some.map((s) => s.key)).not.toContain('attendance');
    expect(some.find((s) => s.key === 'lessons')).toMatchObject({ label: 'Lessons', updated: null });
    expect(some.map((s) => `${s.label} ${s.description}`).join(' ')).not.toMatch(/skill-course|CE report|university/i);
  });

  it('saves a section, and refuses one of a module that is off', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await saveSettings(form({ key: 'lessons', completePct: '80' }))).toEqual({ ok: true, data: undefined });
    expect((await getSettingsOverview()).find((s) => s.key === 'lessons')).toMatchObject({
      value: { completePct: 80 },
      updated: { by: expect.any(String) },
    });
    await without('outcomes');
    expect(await saveSettings(form({ key: 'attainment', targetPct: '60' }))).toMatchObject({
      code: 'NOT_FOUND',
      message: 'This is not available in this workspace.',
    });
  });

  it('renames the workspace for whoever keeps its settings, and audits it', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    await signInAs(owner);
    expect(await renameWorkspace(form({ name: 'X' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await renameWorkspace(form({ name: 'Asha’s Physics Classes' }))).toEqual({ ok: true, data: undefined });
    expect((await Workspace.findById(TEST_WORKSPACE_ID, { name: 1 }).lean())?.name).toBe('Asha’s Physics Classes');
    expect(await AuditLog.findOne({ action: 'workspace.renamed', actorId: owner._id }).lean()).toMatchObject({
      after: { name: 'Asha’s Physics Classes' },
    });
    await signInAs(await makeUser({ presets: ['teacher'] }));
    expect(await renameWorkspace(form({ name: 'Mine now' }))).toMatchObject({ code: 'FORBIDDEN' });
  });
});
