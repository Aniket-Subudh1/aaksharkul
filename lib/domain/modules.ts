import type { AssessmentMode } from '@/lib/schemas/assessment';
import type { JobName } from '@/lib/schemas/jobs';
import {
  MODULE_KEYS,
  MODULE_PARTS,
  NEEDS_COURSES,
  type CourseTab,
  type ModuleKey,
  type WorkspaceUses,
} from '@/lib/schemas/modules';
import { PERMISSIONS, type Permission } from '@/lib/schemas/permissions';
import type { SettingsKey } from '@/lib/schemas/settings';

// M20 (SMP-01, M20 §10.1): what a workspace's modules turn on. Pure: the viewer carries the modules, so every check
// here costs no query.

// The modules that have effect: without `courses`, the seven that mean nothing without it are left out. The stored
// list keeps them, so turning `courses` on again brings them back.
export function effectiveModules(stored: readonly ModuleKey[]): ModuleKey[] {
  if (stored.includes('courses')) return [...stored];
  return stored.filter((key) => !NEEDS_COURSES.includes(key));
}

// M20b (TST-01): the stored modules with `courses` and `tests` as the Owner chose, every other module as it was, in
// the registry's order. What needs courses stays in the list, so it comes back with them.
export function withUses(stored: readonly ModuleKey[], uses: WorkspaceUses): ModuleKey[] {
  const on = new Set(stored);
  for (const key of ['courses', 'tests'] as const) {
    if (uses === 'both' || uses === key) on.add(key);
    else on.delete(key);
  }
  return MODULE_KEYS.filter((key) => on.has(key));
}

// What the stored modules say a workspace is for; null where neither is on (only the superadmin turns both off).
export function usesOf(stored: readonly ModuleKey[]): WorkspaceUses | null {
  const [courses, tests] = [stored.includes('courses'), stored.includes('tests')];
  if (courses && tests) return 'both';
  return courses ? 'courses' : tests ? 'tests' : null;
}

export const moduleOn = (modules: readonly ModuleKey[], key: ModuleKey): boolean =>
  key === 'core' || modules.includes(key);

// M20b (Q8): where a workspace has no courses, what it said about courses is not shown: a notice whose every module
// needs courses. Turning courses on again brings it back.
export const aboutCourses = (from: readonly ModuleKey[]): boolean =>
  from.every((key) => key === 'courses' || NEEDS_COURSES.includes(key));

// An item is on when no module lists it, or when any module listing it is on.
function partOn<T>(item: T, modules: readonly ModuleKey[], listed: (key: ModuleKey) => readonly T[]): boolean {
  const owners = MODULE_KEYS.filter((key) => listed(key).includes(item));
  return owners.length === 0 || owners.some((key) => moduleOn(modules, key));
}

export const hrefOn = (href: string, modules: readonly ModuleKey[]): boolean =>
  partOn(href, modules, (key) => MODULE_PARTS[key].menu);

export const tabOn = (tab: CourseTab, modules: readonly ModuleKey[]): boolean =>
  partOn(tab, modules, (key) => MODULE_PARTS[key].tabs);

export const settingsOn = (section: SettingsKey, modules: readonly ModuleKey[]): boolean =>
  partOn(section, modules, (key) => MODULE_PARTS[key].settings);

export const jobRuns = (job: JobName, modules: readonly ModuleKey[]): boolean =>
  partOn(job, modules, (key) => MODULE_PARTS[key].jobs);

// The modules that list a job: a sweep visits only the workspaces that store one of them.
export const jobModules = (job: JobName): ModuleKey[] =>
  MODULE_KEYS.filter((key) => MODULE_PARTS[key].jobs.includes(job));

// The kinds of assessment that are another module's: records are part of the internal marks, programs of Coding.
const MODE_MODULE: Partial<Record<AssessmentMode, ModuleKey>> = {
  learning_record: 'evaluation',
  lab_record: 'evaluation',
  coding_test: 'lab',
  lab_test: 'lab',
  coding_competition: 'lab',
};

export const modeModule = (mode: AssessmentMode): ModuleKey => MODE_MODULE[mode] ?? 'core';

// The module an assessment is of: a course's quiz or assignment `assessments`, a test on its own `tests`. A share
// link, a file and a page of it all ask this one.
export const assessmentModule = (inCourse: boolean): ModuleKey => (inCourse ? 'assessments' : 'tests');

export const modeOn = (mode: AssessmentMode, modules: readonly ModuleKey[]): boolean =>
  moduleOn(modules, modeModule(mode));

export const permissionOn = (permission: Permission, modules: readonly ModuleKey[]): boolean =>
  moduleOn(modules, PERMISSIONS[permission].module);
