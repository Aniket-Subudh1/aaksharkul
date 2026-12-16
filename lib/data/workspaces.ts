import 'server-only';
import { randomInt } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { db, isDuplicateKey } from '@/lib/db';
import { presetsOf } from '@/lib/domain/permissions';
import { slugFromName } from '@/lib/domain/workspace';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { Workspace } from '@/lib/models/workspace';
import { KIND_MODULES, type WorkspaceKind } from '@/lib/schemas/modules';
import { PRESETS } from '@/lib/schemas/permissions';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';
import { withWorkspace } from '@/lib/tenancy';

const SUFFIX = 'abcdefghijklmnopqrstuvwxyz0123456789';
const suffix = () => Array.from({ length: 4 }, () => SUFFIX[randomInt(SUFFIX.length)]).join('');

// M19 (WSP-02): a new workspace and its owner, in one transaction: the workspace with its kind's modules, the presets of
// its kind, and the owner's membership holding the Owner preset. The address comes from the name (§10.1); a taken or
// unusable one gets four random letters, up to five tries.
export async function createWorkspaceFor(
  owner: { id: string; name: string; email: string },
  name: string,
  kind: WorkspaceKind = 'individual',
): Promise<{ id: string; slug: string }> {
  await db();
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = (attempt === 0 ? slugFromName(name) : null) ?? slugFromName(name, suffix());
    if (!slug || (await Workspace.exists({ slug }))) continue;
    const workspaceId = new Types.ObjectId();
    try {
      await mongoose.connection.transaction(async (session) => {
        await Workspace.create(
          [
            {
              _id: workspaceId,
              name,
              slug,
              kind,
              modules: [...KIND_MODULES[kind]],
              ownerId: owner.id,
              createdBy: owner.id,
            },
          ],
          { session },
        );
        await withWorkspace(String(workspaceId), async () => {
          const roles = await Role.insertMany(
            presetsOf(kind).map((preset) => ({
              preset,
              name: PRESETS[preset].name,
              description: PRESETS[preset].line,
              createdBy: owner.id,
            })),
            { session },
          );
          await Membership.create(
            [
              {
                userId: owner.id,
                name: owner.name,
                email: owner.email,
                roleIds: roles.filter((role) => role.preset === 'owner').map((role) => role._id),
                addedBy: owner.id,
              },
            ],
            { session },
          );
          await writeAudit(
            {
              actorId: owner.id,
              action: 'workspace.create',
              entity: 'workspace',
              entityId: String(workspaceId),
              after: { name, slug, kind },
            },
            session,
          );
        });
      });
      return { id: String(workspaceId), slug };
    } catch (error) {
      // Another workspace took the address meanwhile: try another.
      if (!isDuplicateKey(error)) throw error;
    }
  }
  throw new AppError('CONFLICT', 'Could not find a free address for this name. Try a slightly different name.');
}

// M19 (§7.2, J6): the workspace a link names, for the account opening it. A member enters (the membership moves to the
// top of the switcher); anyone else gets the workspace's name, for the page that says they are not a member. Null when
// no active workspace has the address.
export async function enterWorkspace(userId: string, slug: string): Promise<{ id: string } | { name: string } | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  await db();
  const workspace = await Workspace.findOne({ slug, status: 'active' }, { name: 1 }).lean();
  if (!workspace) return null;
  const id = String(workspace._id);
  const member = await withWorkspace(id, () =>
    Membership.findOneAndUpdate(
      { userId, status: 'active' },
      { $set: { lastUsedAt: new Date() } },
      { projection: { _id: 1 } },
    ).lean(),
  );
  return member ? { id } : { name: workspace.name };
}

// The name of the active workspace at an address, for the page that tells someone they are not a member of it: the
// name the link they followed already points to.
export async function getWorkspaceName(slug: string): Promise<string | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  await db();
  return (await Workspace.findOne({ slug, status: 'active' }, { name: 1 }).lean())?.name ?? null;
}
