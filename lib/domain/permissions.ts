import type { ModuleKey, WorkspaceKind } from '@/lib/schemas/modules';
import {
  isPermission,
  PERMISSION_KEYS,
  PERMISSIONS,
  PRESET_KEYS,
  PRESETS,
  type Permission,
  type PresetKey,
} from '@/lib/schemas/permissions';

// A role as stored: a preset (its permissions come from PRESETS) or a custom role with its own list.
export type RoleGrant = { preset?: PresetKey | null; permissions: readonly string[] };

function granted(role: RoleGrant): readonly Permission[] {
  if (!role.preset) return role.permissions.filter(isPermission);
  const { permissions } = PRESETS[role.preset];
  if (permissions === 'all') return PERMISSION_KEYS;
  if (permissions === 'all-but-payouts') return PERMISSION_KEYS.filter((p) => p !== 'store.payouts');
  return permissions;
}

// What a person may do in a workspace (M19 §6.2): every permission any of their roles gives, only for modules the
// workspace has on (`core` always is). Grants only add; there are no deny rules. A candidate holds no roles.
export function permissionsOf(roles: readonly RoleGrant[], modules: readonly ModuleKey[]): ReadonlySet<Permission> {
  const on = new Set<ModuleKey>(['core', ...modules]);
  return new Set(roles.flatMap(granted).filter((p) => on.has(PERMISSIONS[p].module)));
}

// The presets a workspace of this kind has (01 §7.3), in the order they are listed.
export const presetsOf = (kind: WorkspaceKind): PresetKey[] =>
  PRESET_KEYS.filter((key) => PRESETS[key].kinds.includes(kind));

export type Scope = {
  schoolIds: readonly string[];
  departmentIds: readonly string[];
  batchIds: readonly string[];
};

// Whether a record lies inside a membership's scope (01 §7.4): an empty scope is the whole workspace; otherwise the
// record's department, the school that department belongs to, or its batch must be one the scope names.
export function inScope(
  scope: Scope,
  where: { schoolId?: string | null; departmentId?: string | null; batchId?: string | null },
): boolean {
  if (scope.schoolIds.length + scope.departmentIds.length + scope.batchIds.length === 0) return true;
  const named = (ids: readonly string[], id: string | null | undefined) => Boolean(id) && ids.some((x) => x === id);
  return (
    named(scope.departmentIds, where.departmentId) ||
    named(scope.schoolIds, where.schoolId) ||
    named(scope.batchIds, where.batchId)
  );
}

// The workspace switcher lists a workspace unless the person is only learning there (01 §7.6): a candidate, or every
// role they hold is the Student preset.
export function visibleInSwitcher(
  membership: { candidate: boolean; roleIds: readonly string[] },
  presetOf: (roleId: string) => PresetKey | null | undefined,
): boolean {
  if (membership.candidate) return false;
  return membership.roleIds.some((id) => presetOf(id) !== 'student');
}
