import 'server-only';
import { isValidObjectId, type Types } from 'mongoose';
import { requireViewer } from '@/lib/auth/session';
import { holdingOfViewer } from '@/lib/data/people';
import { db } from '@/lib/db';
import { grantsOf, roleLine } from '@/lib/domain/permissions';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import type { ModuleKey } from '@/lib/schemas/modules';
import { PRESET_KEYS, type Permission, type PresetKey } from '@/lib/schemas/permissions';

// M19 T8 (J4, §7.4): the workspace's roles. A preset's permissions come from code, a custom role's from its own list;
// both are shown whatever modules are on, so a role is seen as it is given (§10.2).

export type RoleRow = {
  id: string;
  name: string;
  description: string;
  preset: PresetKey | null;
  // A custom role's starting preset.
  basedOn: PresetKey | null;
  permissions: Permission[];
  people: number;
};

const rank = (preset: PresetKey | null | undefined) => (preset ? PRESET_KEYS.indexOf(preset) : PRESET_KEYS.length);

const asRow = (
  role: {
    _id: Types.ObjectId;
    name: string;
    description: string;
    preset?: PresetKey | null;
    basedOn?: PresetKey | null;
    permissions: string[];
  },
  people: number,
  modules: readonly ModuleKey[],
): RoleRow => ({
  id: String(role._id),
  name: role.name,
  description: roleLine(role, modules),
  preset: role.preset ?? null,
  basedOn: role.basedOn ?? null,
  permissions: [...grantsOf([{ preset: role.preset, permissions: role.permissions }])],
  people,
});

const FIELDS = { name: 1, description: 1, preset: 1, basedOn: 1, permissions: 1 } as const;

// Presets first in their order, then custom roles by name; a workspace has at most 31 (11 presets, 20 custom). The
// people holding each are counted in one pass over the workspace's memberships.
export async function listRoles(): Promise<RoleRow[]> {
  const viewer = await requireViewer('members.view');
  await db();
  const [roles, held] = await Promise.all([
    Role.find({}, FIELDS).limit(40).lean(),
    Membership.aggregate<{ _id: Types.ObjectId; people: number }>([
      { $project: { roleIds: 1 } },
      { $unwind: '$roleIds' },
      { $group: { _id: '$roleIds', people: { $sum: 1 } } },
    ]),
  ]);
  const peopleOf = new Map(held.map((h) => [String(h._id), h.people]));
  return roles
    .sort((a, b) => rank(a.preset) - rank(b.preset) || a.name.localeCompare(b.name))
    .map((role) => asRow(role, peopleOf.get(String(role._id)) ?? 0, viewer.workspace?.modules ?? []));
}

// One role, for its side panel (`/people/roles?role=<id>`), and whether the viewer may change it: a role of the
// workspace's own that can do nothing they cannot (WSP-14). Null when it is not here, or no longer.
export async function getRole(roleId: string): Promise<(RoleRow & { changeable: boolean }) | null> {
  const viewer = await requireViewer('members.view');
  if (!isValidObjectId(roleId)) return null;
  await db();
  const [role, people, actor] = await Promise.all([
    Role.findById(roleId, FIELDS).lean(),
    Membership.countDocuments({ roleIds: roleId }),
    holdingOfViewer(viewer),
  ]);
  if (!role) return null;
  const row = asRow(role, people, viewer.workspace?.modules ?? []);
  const changeable =
    !row.preset &&
    viewer.permissions.has('roles.manage') &&
    row.permissions.every((p) => actor?.permissions.has(p) === true);
  return { ...row, changeable };
}
