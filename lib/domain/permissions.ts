import { permissionOn } from '@/lib/domain/modules';
import { MODULE_KEYS, MODULE_NAMES, type ModuleKey, type WorkspaceKind } from '@/lib/schemas/modules';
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

function grantedBy(role: RoleGrant): readonly Permission[] {
  if (!role.preset) return role.permissions.filter(isPermission);
  const { permissions } = PRESETS[role.preset];
  if (permissions === 'all') return PERMISSION_KEYS;
  if (permissions === 'all-but-payouts') return PERMISSION_KEYS.filter((p) => p !== 'store.payouts');
  return permissions;
}

// What a person may do in a workspace (M19 §6.2): every permission any of their roles gives, only for modules the
// workspace has on (`core` always is). Grants only add; there are no deny rules. A candidate holds no roles.
export function permissionsOf(roles: readonly RoleGrant[], modules: readonly ModuleKey[]): ReadonlySet<Permission> {
  return new Set(roles.flatMap(grantedBy).filter((p) => permissionOn(p, modules)));
}

// Everything the roles give, whatever modules are on: what giving or taking them away hands over (T8, `covers`).
export const grantsOf = (roles: readonly RoleGrant[]): ReadonlySet<Permission> => new Set(roles.flatMap(grantedBy));

// What a role is for, as shown: a preset's line follows the code, as its permissions do, in the words of a workspace
// without courses when it has none (AC-M20b-01); a custom role keeps the line it was given.
export const roleLine = (
  role: { preset?: PresetKey | null; description: string },
  modules: readonly ModuleKey[],
): string =>
  role.preset
    ? (!modules.includes('courses') && PRESETS[role.preset].withoutCourses) || PRESETS[role.preset].line
    : role.description;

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

const whole = (scope: Scope) => scope.schoolIds.length + scope.departmentIds.length + scope.batchIds.length === 0;

// Whether `inner` reaches nowhere `outer` does not: the whole workspace only within the whole workspace; a school only
// where `outer` names it; a department where `outer` names it or its school; a batch only where `outer` names it.
function within(inner: Scope, outer: Scope, schoolOf: (departmentId: string) => string | null | undefined): boolean {
  if (whole(outer)) return true;
  if (whole(inner)) return false;
  return (
    inner.schoolIds.every((id) => outer.schoolIds.includes(id)) &&
    inner.departmentIds.every(
      (id) => outer.departmentIds.includes(id) || outer.schoolIds.includes(schoolOf(id) ?? ''),
    ) &&
    inner.batchIds.every((id) => outer.batchIds.includes(id))
  );
}

export type Holding = { permissions: ReadonlySet<Permission>; scope: Scope; owner?: boolean };

// T8 (WSP-14, M19 §10.2): whether someone may give, change or take away what `needed` holds: every permission of it is
// among theirs, over a scope at least as wide. Both sides count their roles' permissions before the filter by module
// (`grantsOf`), so a permission of a module that is off still counts. The Owner preset passes only by a transfer, and
// nobody acts on themselves: the callers check that.
export function covers(
  giver: Holding,
  needed: Holding,
  schoolOf: (departmentId: string) => string | null | undefined,
): boolean {
  if (needed.owner) return false;
  for (const permission of needed.permissions) if (!giver.permissions.has(permission)) return false;
  return within(needed.scope, giver.scope, schoolOf);
}

export type PermissionGroup = { title: string; permissions: { key: Permission; label: string }[] };

// The permissions of these parts in the order and words of 01 §7.2, for Roles: one heading a module.
export function permissionGroups(modules: readonly ModuleKey[]): PermissionGroup[] {
  const titleOf = (key: Permission) => MODULE_NAMES[PERMISSIONS[key].module].name;
  const groups = new Map<string, PermissionGroup>();
  for (const part of MODULE_KEYS) {
    if (!modules.includes(part)) continue;
    for (const key of PERMISSION_KEYS.filter((p) => PERMISSIONS[p].module === part)) {
      const title = titleOf(key);
      const group = groups.get(title) ?? { title, permissions: [] };
      group.permissions.push({ key, label: PERMISSIONS[key].label });
      groups.set(title, group);
    }
  }
  return [...groups.values()];
}
