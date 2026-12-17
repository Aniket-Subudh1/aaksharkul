'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { checkPassword } from '@/lib/auth/sign-in';
import { addressTaken, deleteEmptyWorkspace, whatIsInside } from '@/lib/data/workspaces';
import { db, isDuplicateKey } from '@/lib/db';
import { settingsOn } from '@/lib/domain/modules';
import { parseKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { deleteObjects } from '@/lib/integrations/storage';
import { Setting } from '@/lib/models/setting';
import { Workspace } from '@/lib/models/workspace';
import { SETTINGS, settingsKey } from '@/lib/schemas/settings';
import {
  ChangeAddressInput,
  CreateWorkspaceInput,
  DeleteWorkspaceInput,
  SaveBrandInput,
} from '@/lib/schemas/workspace';
import { workspaceInScope } from '@/lib/tenancy';
import { cacheTags } from '@/lib/cache-tags';

// The key picks the schema; the other fields are that key's form fields, checked by it below.
const SaveSettings = z.looseObject({ key: settingsKey });

export const saveSettings = action(
  { input: SaveSettings, can: 'workspace.settings' },
  async ({ key, ...fields }, viewer) => {
    // M20 (SMP-10): a section of a module the workspace does not have is not there to change.
    if (!settingsOn(key, viewer.workspace?.modules ?? [])) {
      throw new AppError('NOT_FOUND', 'This is not available in this workspace.');
    }
    // Every key's schema parses its form fields into a flat record.
    const schema: z.ZodType<Record<string, unknown>> = SETTINGS[key].schema;
    const parsed = schema.safeParse(fields);
    if (!parsed.success) {
      throw new AppError(
        'VALIDATION',
        'Please correct the highlighted fields.',
        z.flattenError(parsed.error).fieldErrors,
      );
    }
    await db();
    // A stored value that no longer passes (a rule tightened since) counts as the defaults.
    const stored = schema.safeParse((await Setting.findOne({ key }, { value: 1 }).lean())?.value ?? {});
    const before = stored.success ? stored.data : schema.parse({});
    const after = parsed.data;
    const changed = Object.keys(after).filter((field) => !isDeepStrictEqual(before[field], after[field]));
    if (changed.length === 0) return;

    await mongoose.connection.transaction(async (session) => {
      await Setting.updateOne({ key }, { $set: { value: after, updatedBy: viewer.id } }, { upsert: true, session });
      // A settings key is not an ObjectId; like an import, the entry gets its own id and names the key in `entity`.
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'settings.updated',
          entity: `${key}_settings`,
          entityId: String(new Types.ObjectId()),
          before: Object.fromEntries(changed.map((field) => [field, before[field]])),
          after: Object.fromEntries(changed.map((field) => [field, after[field]])),
        },
        session,
      );
    });
    updateTag(cacheTags.settings(await workspaceInScope(), key));
    refresh();
  },
);

// M20 (SMP-10): the workspace's name; its address stays as it is.
export const renameWorkspace = action(
  { input: CreateWorkspaceInput, can: 'workspace.settings' },
  async ({ name }, viewer) => {
    await db();
    const id = await workspaceInScope();
    const before = await Workspace.findById(id, { name: 1 }).lean();
    if (!before) throw new AppError('NOT_FOUND', 'Workspace not found.');
    if (before.name === name) return;
    await mongoose.connection.transaction(async (session) => {
      await Workspace.updateOne({ _id: id }, { $set: { name } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.renamed',
          entity: 'workspace',
          entityId: id,
          before: { name: before.name },
          after: { name },
        },
        session,
      );
    });
    refresh();
  },
);

const DAY = 24 * 60 * 60_000;
// How long a changed address keeps leading to the new one, and stays nobody else's.
const OLD_ADDRESS_DAYS = 90;

// M20 (SMP-11): the logo, the colour and how students reach the workspace. A new logo must be this workspace's own
// upload; the one it replaces is deleted once the change is saved.
export const saveBrand = action({ input: SaveBrandInput, can: 'workspace.settings' }, async (input, viewer) => {
  await db();
  const id = await workspaceInScope();
  const before = (await Workspace.findById(id, { brand: 1 }).lean())?.brand ?? null;
  const [logo] = input['logo[]'];
  if (logo) {
    const owner = parseKey(logo.key);
    if (!owner || owner.purpose !== 'workspace-logo' || owner.workspaceId !== id || owner.contextId !== id) {
      throw new AppError('VALIDATION', 'Upload the logo again.', { 'logo[]': ['Upload the logo again.'] });
    }
  }
  const brand = Object.fromEntries(
    Object.entries({
      logoKey: logo?.key ?? before?.logoKey ?? null,
      colour: input.colour,
      email: input.email,
      whatsapp: input.whatsapp,
    }).filter(([, value]) => value !== null),
  );
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne({ _id: id }, { $set: { brand } }, { session });
    await writeAudit(
      { actorId: viewer.id, action: 'workspace.brand', entity: 'workspace', entityId: id, before, after: brand },
      session,
    );
  });
  if (logo && before?.logoKey && before.logoKey !== logo.key) await deleteObjects([before.logoKey]);
  refresh();
});

// M20 (SMP-11): a new address. The old one leads to it for 90 days and is nobody else's meanwhile; a second change
// lets the first old one go. Students sign in once more at the new one.
export const changeAddress = action(
  { input: ChangeAddressInput, can: 'workspace.settings' },
  async ({ slug }, viewer) => {
    await db();
    const id = await workspaceInScope();
    const current = await Workspace.findById(id, { slug: 1 }).lean();
    if (!current) throw new AppError('NOT_FOUND', 'Workspace not found.');
    if (current.slug === slug) return;
    const now = new Date();
    const taken = () => new AppError('CONFLICT', 'This address is taken.', { slug: ['This address is taken.'] });
    if (await addressTaken(slug, now, id)) throw taken();
    try {
      await mongoose.connection.transaction(async (session) => {
        // Another workspace's old address that no longer leads anywhere gives way to this one's.
        await Workspace.updateMany(
          { _id: { $ne: id }, previousSlug: current.slug, previousSlugUntil: { $lte: now } },
          { $set: { previousSlug: null, previousSlugUntil: null } },
          { session },
        );
        await Workspace.updateOne(
          { _id: id, slug: current.slug },
          {
            $set: {
              slug,
              previousSlug: current.slug,
              previousSlugUntil: new Date(now.getTime() + OLD_ADDRESS_DAYS * DAY),
            },
          },
          { session },
        );
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'workspace.address',
            entity: 'workspace',
            entityId: id,
            before: { slug: current.slug },
            after: { slug },
          },
          session,
        );
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw taken();
      throw error;
    }
    refresh();
  },
);

// M20 (SMP-11): an empty workspace, by its Owner with their password: no student, course or test may be in it.
export const deleteWorkspace = action(
  { input: DeleteWorkspaceInput, can: 'workspace.settings' },
  async ({ password }, viewer) => {
    if (!viewer.membership?.presets.includes('owner') || !viewer.email || !viewer.workspace) {
      throw new AppError('FORBIDDEN', 'Only the Owner can delete the workspace.');
    }
    await checkPassword(viewer.email, password).catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'UNAUTHENTICATED') {
        throw new AppError('VALIDATION', 'That password is not right.', { password: ['That password is not right.'] });
      }
      throw error;
    });
    const inside = await whatIsInside(viewer);
    if (inside.students + inside.courses + inside.tests > 0) {
      throw new AppError(
        'CONFLICT',
        `It has ${inside.courses} ${inside.courses === 1 ? 'course' : 'courses'}, ${inside.tests} ${inside.tests === 1 ? 'test' : 'tests'} and ${inside.students} ${inside.students === 1 ? 'student' : 'students'}, so it cannot be deleted.`,
      );
    }
    await deleteEmptyWorkspace(viewer.workspace.id, viewer.id, viewer.workspace.name);
    return { next: '/home' };
  },
);
