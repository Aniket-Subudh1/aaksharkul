import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { settingsOn } from '@/lib/domain/modules';
import { listLanguages } from '@/lib/integrations/code-runner';
import { Setting } from '@/lib/models/setting';
import { User } from '@/lib/models/user';
import { SETTINGS, settingsKey, type SettingsKey, type SettingsValue } from '@/lib/schemas/settings';
import { withWorkspace, workspaceInScope } from '@/lib/tenancy';

// The only cached read of settings, one entry per workspace and key; `saveSettings` invalidates the tag.
async function readStored(workspaceId: string, key: SettingsKey): Promise<unknown> {
  'use cache';
  cacheLife('minutes');
  cacheTag(cacheTags.settings(workspaceId, key));
  await db();
  const doc = await withWorkspace(workspaceId, () => Setting.findOne({ key }, { value: 1 }).lean());
  return doc?.value ?? null;
}

// One parser per key, so a generic key keeps its own value type (each later key adds a line).
const PARSE: { [K in SettingsKey]: (stored: unknown) => SettingsValue<K> } = {
  lessons: (stored) => SETTINGS.lessons.schema.parse(stored ?? {}),
  evaluation: (stored) => SETTINGS.evaluation.schema.parse(stored ?? {}),
  attendance: (stored) => SETTINGS.attendance.schema.parse(stored ?? {}),
  codeRunner: (stored) => SETTINGS.codeRunner.schema.parse(stored ?? {}),
  proctoring: (stored) => SETTINGS.proctoring.schema.parse(stored ?? {}),
  ceTrend: (stored) => SETTINGS.ceTrend.schema.parse(stored ?? {}),
  projects: (stored) => SETTINGS.projects.schema.parse(stored ?? {}),
  grading: (stored) => SETTINGS.grading.schema.parse(stored ?? {}),
  attainment: (stored) => SETTINGS.attainment.schema.parse(stored ?? {}),
  engagement: (stored) => SETTINGS.engagement.schema.parse(stored ?? {}),
};

export async function getSettings<K extends SettingsKey>(key: K): Promise<SettingsValue<K>> {
  return PARSE[key](await readStored(await workspaceInScope(), key));
}

export type SettingsCard = { key: SettingsKey; label: string; description: string; updatedAt: Date | null };

export async function listSettings(): Promise<SettingsCard[]> {
  await requireViewer('workspace.settings');
  await db();
  const docs = await Setting.find({}, { key: 1, updatedAt: 1 }).limit(settingsKey.options.length).lean();
  const updated = new Map(docs.map((doc) => [doc.key, doc.updatedAt]));
  return settingsKey.options.map((key) => ({
    key,
    label: SETTINGS[key].label,
    description: SETTINGS[key].description,
    updatedAt: updated.get(key) ?? null,
  }));
}

// TP-09: the code runner's own languages, to check the ids in the codeRunner setting; null when it does not answer
// (the adapter logs why).
export async function getRunnerLanguages(): Promise<{ id: number; name: string }[] | null> {
  await requireViewer('workspace.settings');
  return listLanguages().then(
    (languages) => languages,
    () => null,
  );
}

export type SettingsPage<K extends SettingsKey> = {
  key: K;
  label: string;
  description: string;
  value: SettingsValue<K>;
  defaults: SettingsValue<K>;
  fieldHelp: (typeof SETTINGS)[K]['fieldHelp'];
  updated: { at: Date; by: string } | null;
};

export async function getSettingsPage<K extends SettingsKey>(key: K): Promise<SettingsPage<K>> {
  const viewer = await requireViewer('workspace.settings');
  // M20: a section of a module the workspace does not have is not found.
  if (!settingsOn(key, viewer.workspace?.modules ?? [])) notFound();
  await db();
  const doc = await Setting.findOne({ key }, { value: 1, updatedBy: 1, updatedAt: 1 }).lean();
  const by = doc ? await User.findById(doc.updatedBy, { name: 1 }).lean() : null;
  const entry = SETTINGS[key];
  return {
    key,
    label: entry.label,
    description: entry.description,
    value: PARSE[key](doc?.value),
    defaults: PARSE[key](null),
    fieldHelp: entry.fieldHelp,
    updated: doc ? { at: doc.updatedAt, by: by?.name ?? 'an administrator' } : null,
  };
}

// M20 (SMP-10): the one Settings page: each section of a module the workspace has, in the registry's order, with its
// values, its defaults and who changed it last. One read of the stored sections and one of who changed them.
export type SettingsOverview = SettingsPage<SettingsKey>[];

export async function getSettingsOverview(): Promise<SettingsOverview> {
  const viewer = await requireViewer('workspace.settings');
  const keys = settingsKey.options.filter((key) => settingsOn(key, viewer.workspace?.modules ?? []));
  await db();
  const docs = await Setting.find({ key: { $in: keys } }, { key: 1, value: 1, updatedBy: 1, updatedAt: 1 }).lean();
  const people = await User.find({ _id: { $in: docs.map((d) => d.updatedBy) } }, { name: 1 }).lean();
  const nameOf = new Map(people.map((p) => [String(p._id), p.name]));
  const docOf = new Map(docs.map((d) => [d.key, d]));
  const pageOf = <K extends SettingsKey>(key: K): SettingsPage<K> => {
    const doc = docOf.get(key);
    const entry = SETTINGS[key];
    return {
      key,
      label: entry.label,
      description: entry.description,
      value: PARSE[key](doc?.value),
      defaults: PARSE[key](null),
      fieldHelp: entry.fieldHelp,
      updated: doc ? { at: doc.updatedAt, by: nameOf.get(String(doc.updatedBy)) ?? 'an administrator' } : null,
    };
  };
  return keys.map(pageOf);
}
