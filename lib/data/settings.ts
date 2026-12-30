import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireViewer } from '@/lib/auth/session';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { settingsOn } from '@/lib/domain/modules';
import { Setting } from '@/lib/models/setting';
import { User } from '@/lib/models/user';
import { SETTINGS, type SettingsKey, type SettingsValue } from '@/lib/schemas/settings';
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
  video: (stored) => SETTINGS.video.schema.parse(stored ?? {}),
  evaluation: (stored) => SETTINGS.evaluation.schema.parse(stored ?? {}),
  attendance: (stored) => SETTINGS.attendance.schema.parse(stored ?? {}),
  attendanceRule: (stored) => SETTINGS.attendanceRule.schema.parse(stored ?? {}),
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

export type SettingsPage<K extends SettingsKey> = {
  key: K;
  label: string;
  description: string;
  value: SettingsValue<K>;
  defaults: SettingsValue<K>;
  fieldHelp: (typeof SETTINGS)[K]['fieldHelp'];
  updated: { at: Date; by: string } | null;
};

// One section of Settings: its values, the recommended ones and who changed it last.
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
