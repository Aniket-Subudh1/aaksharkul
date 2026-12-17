'use server';

import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { holdingOfViewer } from '@/lib/data/people';
import { db, isDuplicateKey } from '@/lib/db';
import { grantsOf, presetsOf } from '@/lib/domain/permissions';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { PERMISSIONS } from '@/lib/schemas/permissions';
import { RoleRef, SaveRoleInput, WORKSPACE_LIMITS } from '@/lib/schemas/workspace';

// M19 T8 (J4, §7.4): a workspace's own roles. Presets come from code and never change; a custom role starts from one,
// keeps its own list of permissions (of modules that are on), and nobody makes or changes a role that can do something
// they cannot (WSP-14).

const invalid = (fieldErrors: Record<string, string[]>) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', fieldErrors);

export const saveRole = action({ input: SaveRoleInput, can: 'roles.manage' }, async (input, viewer) => {
  const workspace = viewer.workspace;
  if (!workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  if (!presetsOf(workspace.kind).includes(input.basedOn)) {
    throw invalid({ basedOn: ['Start from one of this workspace’s roles.'] });
  }
  const on = new Set(['core', ...workspace.modules]);
  const off = input['permissions[]'].find((p) => !on.has(PERMISSIONS[p].module));
  if (off) throw invalid({ 'permissions[]': [`“${PERMISSIONS[off].label}” belongs to a part that is off here.`] });
  await db();
  const [actor, before] = await Promise.all([
    holdingOfViewer(viewer),
    input.roleId ? Role.findOne({ _id: input.roleId }, { preset: 1, name: 1, permissions: 1 }).lean() : null,
  ]);
  if (input.roleId && !before) throw new AppError('NOT_FOUND', 'Role not found.');
  if (before?.preset)
    throw new AppError('FORBIDDEN', 'A preset role cannot be changed. Start a role of your own from it.');
  // What the role can do before and after the change: the viewer must hold all of it.
  const involved = new Set([...input['permissions[]'], ...(before ? grantsOf([before]) : [])]);
  if ([...involved].some((p) => !actor?.permissions.has(p))) {
    throw new AppError('FORBIDDEN', 'You cannot make a role that can do something you cannot.');
  }
  if (!before && (await Role.countDocuments({ preset: { $exists: false } })) >= WORKSPACE_LIMITS.customRoles) {
    throw new AppError('CONFLICT', `A workspace can have ${WORKSPACE_LIMITS.customRoles} roles of its own.`);
  }
  // The form lists only the parts that are on: what the role holds of the others stays.
  const unseen = before ? [...grantsOf([before])].filter((p) => !on.has(PERMISSIONS[p].module)) : [];
  const fields = {
    name: input.name,
    description: input.description,
    basedOn: input.basedOn,
    permissions: [...new Set([...input['permissions[]'], ...unseen])],
  };
  try {
    const roleId = await mongoose.connection.transaction(async (session) => {
      const saved = before
        ? await Role.findOneAndUpdate({ _id: before._id }, { $set: fields }, { session, returnDocument: 'after' })
        : (await Role.create([{ ...fields, createdBy: viewer.id }], { session }))[0];
      if (!saved) throw new AppError('NOT_FOUND', 'Role not found.');
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'role.save',
          entity: 'role',
          entityId: String(saved._id),
          before: before && { name: before.name, permissions: before.permissions },
          after: fields,
        },
        session,
      );
      return String(saved._id);
    });
    refresh();
    return { roleId };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    // Said above the form too: the name is on the modal's first step.
    const message = `This workspace already has a role named “${input.name}”.`;
    throw new AppError('VALIDATION', message, { name: [message] });
  }
});

// Only a role of the workspace's own, and only while nobody holds it.
export const deleteRole = action({ input: RoleRef, can: 'roles.manage' }, async ({ roleId }, viewer) => {
  await db();
  const [role, held, actor] = await Promise.all([
    Role.findOne({ _id: roleId }, { preset: 1, name: 1, permissions: 1 }).lean(),
    Membership.countDocuments({ roleIds: roleId }),
    holdingOfViewer(viewer),
  ]);
  if (!role) throw new AppError('NOT_FOUND', 'Role not found.');
  if (role.preset) throw new AppError('FORBIDDEN', 'A preset role cannot be deleted.');
  if ([...grantsOf([role])].some((p) => !actor?.permissions.has(p))) {
    throw new AppError('FORBIDDEN', 'You cannot delete a role that can do something you cannot.');
  }
  if (held > 0) {
    throw new AppError(
      'CONFLICT',
      `${held} ${held === 1 ? 'person has' : 'people have'} this role. Give them another role first.`,
    );
  }
  await mongoose.connection.transaction(async (session) => {
    await Role.deleteOne({ _id: role._id }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'role.delete',
        entity: 'role',
        entityId: roleId,
        before: { name: role.name, permissions: role.permissions },
      },
      session,
    );
  });
  refresh();
});
