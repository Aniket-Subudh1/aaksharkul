import 'server-only';
import type { Types } from 'mongoose';
import { db } from '@/lib/db';
import { activeOn } from '@/lib/domain/membership';
import { permissionsOf } from '@/lib/domain/permissions';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import type { Permission, PresetKey } from '@/lib/schemas/permissions';

// M19 (WSP-05): the workspace's roles that give a permission (a preset's from code, a custom role's from its own
// list), and any presets named besides. A workspace has at most 28 roles. Who may teach or assist in a course, for
// example, is a member holding a role that gives `courses.create`, or the Assistant preset.
export async function rolesGranting(permission: Permission, ...presets: PresetKey[]): Promise<Types.ObjectId[]> {
  await db();
  const roles = await Role.find({}, { preset: 1, permissions: 1 }).limit(40).lean();
  return roles
    .filter(
      (role) => (role.preset && presets.includes(role.preset)) || permissionsOf([role], MODULE_KEYS).has(permission),
    )
    .map((role) => role._id);
}

// Whether someone may teach here now: a course's coordinator, and whoever takes over from a person who leaves (WSP-15).
export async function canTeach(userId: string): Promise<boolean> {
  const roleIds = { $in: await rolesGranting('courses.create') };
  return Boolean(await Membership.exists({ userId, roleIds, ...activeOn(new Date()) }));
}

// The workspace's roles of these presets: those enrolled by roll number or e-mail hold the Student preset, for example.
export async function presetRoles(...presets: PresetKey[]): Promise<Types.ObjectId[]> {
  await db();
  return (await Role.find({ preset: { $in: presets } }, { _id: 1 }).lean()).map((role) => role._id);
}

// A membership read as the person it is about: the account's id as `_id`, with the name, e-mail and roll number this
// workspace keeps for them.
export const asPerson = <M extends { userId: Types.ObjectId }>({ userId, ...rest }: M) => ({ ...rest, _id: userId });
