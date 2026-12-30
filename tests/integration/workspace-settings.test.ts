import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renameWorkspace, saveSettings } from '@/app/(app)/settings/actions';
import { getSettingsPage } from '@/lib/data/settings';
import { db } from '@/lib/db';
import { SETTINGS } from '@/lib/schemas/settings';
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
  it('has only the sections of modules the workspace has, in plain words', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await getSettingsPage('attainment')).toMatchObject({ label: 'Outcomes', updated: null });
    await without('outcomes', 'live');
    await expect(getSettingsPage('attainment')).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(getSettingsPage('attendance')).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    expect(await getSettingsPage('lessons')).toMatchObject({ label: 'Lessons', updated: null });
    const words = Object.values(SETTINGS).map((s) => `${s.label} ${s.description}`);
    expect(words.join(' ')).not.toMatch(/skill-course|CE report|university/i);
  });

  it('reads the grades’ check box: a hidden "no", and "yes" after it when ticked', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const save = (...showSgpa: string[]) => {
      const body = form({ key: 'grading', scale: 'A | 50 | 10\nF | 0 | 0', absentGrade: 'Ab', absentPoints: '0' });
      for (const value of showSgpa) body.append('showSgpa', value);
      return saveSettings(body);
    };
    expect(await save('no')).toMatchObject({ ok: true });
    expect((await getSettingsPage('grading')).value.showSgpa).toBe(false);
    expect(await save('no', 'yes')).toMatchObject({ ok: true });
    expect((await getSettingsPage('grading')).value.showSgpa).toBe(true);
  });

  // M22 (VID-01, VID-05).
  it('keeps how videos play: two devices without 720p until changed, and never more than five', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect((await getSettingsPage('video')).value).toEqual({ devicesAtOnce: 2, hd: false });
    const save = (devicesAtOnce: string, ...hd: string[]) => {
      const body = form({ key: 'video', devicesAtOnce });
      for (const value of hd) body.append('hd', value);
      return saveSettings(body);
    };
    expect(await save('1', 'no', 'yes')).toMatchObject({ ok: true });
    expect((await getSettingsPage('video')).value).toEqual({ devicesAtOnce: 1, hd: true });
    expect(await AuditLog.findOne({ entity: 'video_settings' }).sort({ _id: -1 }).lean()).toMatchObject({
      action: 'settings.updated',
      before: { devicesAtOnce: 2, hd: false },
      after: { devicesAtOnce: 1, hd: true },
    });
    expect(await save('7', 'no')).toMatchObject({ fieldErrors: { devicesAtOnce: ['Use 1 to 5 devices.'] } });
    expect(await save('2', 'no')).toMatchObject({ ok: true });
    expect((await getSettingsPage('video')).value).toEqual({ devicesAtOnce: 2, hd: false });
  });

  it('saves a section, and refuses one of a module that is off', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await saveSettings(form({ key: 'lessons', completePct: '80' }))).toEqual({ ok: true, data: undefined });
    expect(await getSettingsPage('lessons')).toMatchObject({
      value: { completePct: 80 },
      updated: { by: expect.any(String) },
    });
    await without('outcomes');
    expect(await saveSettings(form({ key: 'attainment', targetPct: '60' }))).toMatchObject({
      code: 'NOT_FOUND',
      message: 'This is not available in this workspace.',
    });
  });

  it('keeps what a modal does not send: a part of the marking policy, the grades without their scale', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const policy = (await getSettingsPage('evaluation')).value;
    expect(await saveSettings(form({ key: 'evaluation', band1Pct: '95' }))).toMatchObject({ ok: true });
    expect((await getSettingsPage('evaluation')).value).toEqual({ ...policy, band1Pct: 95 });

    const grades = (await getSettingsPage('grading')).value;
    expect(await saveSettings(form({ key: 'grading', absentGrade: 'AB' }))).toMatchObject({ ok: true });
    expect((await getSettingsPage('grading')).value).toEqual({ ...grades, absentGrade: 'AB' });
  });

  it('has no least attendance until one is set, and none again when it is cleared (UNI-05)', async () => {
    await signInAs(await makeUser({ presets: ['owner'] }));
    const least = async () => (await getSettingsPage('attendanceRule')).value.minPct;
    const save = (minPct: string) => saveSettings(form({ key: 'attendanceRule', minPct }));
    expect(await least()).toBeNull();
    expect(await save('75')).toMatchObject({ ok: true });
    expect(await least()).toBe(75);
    expect(await save('0')).toMatchObject({ fieldErrors: { minPct: ['Use a percentage from 1 to 100.'] } });
    expect(await save('')).toMatchObject({ ok: true });
    expect(await least()).toBeNull();
    expect(await AuditLog.findOne({ entity: 'attendanceRule_settings' }).sort({ _id: -1 }).lean()).toMatchObject({
      before: { minPct: 75 },
      after: { minPct: null },
    });
    await without('structure');
    expect(await save('75')).toMatchObject({ code: 'NOT_FOUND' });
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
