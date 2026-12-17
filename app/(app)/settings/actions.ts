'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { settingsOn } from '@/lib/domain/modules';
import { AppError } from '@/lib/errors';
import { Setting } from '@/lib/models/setting';
import { Workspace } from '@/lib/models/workspace';
import { SETTINGS, settingsKey } from '@/lib/schemas/settings';
import { CreateWorkspaceInput } from '@/lib/schemas/workspace';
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
