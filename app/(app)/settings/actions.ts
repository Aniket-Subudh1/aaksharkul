'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { checkPassword } from '@/lib/auth/sign-in';
import { setWorkspaceListings } from '@/lib/data/listings';
import { QUEUE_NAMES, queueOf } from '@/lib/data/integrations';
import { expireOwnHost } from '@/lib/data/sites';
import { addressTaken, deleteEmptyWorkspace, inTheWayOf, whatIsInside } from '@/lib/data/workspaces';
import { db, isDuplicateKey } from '@/lib/db';
import { settingsOn, usesOf, withUses } from '@/lib/domain/modules';
import { parseKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { deleteObjects } from '@/lib/integrations/storage';
import { Setting } from '@/lib/models/setting';
import { Workspace } from '@/lib/models/workspace';
import { SETTINGS, settingsKey } from '@/lib/schemas/settings';
import {
  ChangeAddressInput,
  DeleteWorkspaceInput,
  RenameWorkspaceInput,
  SaveBrandInput,
  SaveLogoInput,
  SetUsesInput,
} from '@/lib/schemas/workspace';
import { jobWorkspace, workspaceInScope } from '@/lib/tenancy';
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
    await db();
    // A stored value that no longer passes (a rule tightened since) counts as the defaults.
    const stored = schema.safeParse((await Setting.findOne({ key }, { value: 1 }).lean())?.value ?? {});
    const before = stored.success ? stored.data : schema.parse({});
    // A modal may show a part of the section: what it does not send stays as it is.
    const parsed = schema.safeParse({ ...before, ...fields });
    if (!parsed.success) {
      throw new AppError(
        'VALIDATION',
        'Please correct the highlighted fields.',
        z.flattenError(parsed.error).fieldErrors,
      );
    }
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
  { input: RenameWorkspaceInput, can: 'workspace.settings' },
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

// M20b (TST-01, D20): what the workspace is for, changed by its Owner: courses and tests, only courses, or only
// tests. Nothing is deleted: what goes out of sight comes back when this is changed again. Courses are not taken away
// while a student is in one that is not finished, nor tests while one is open.
export const setUses = action({ input: SetUsesInput, can: 'workspace.settings' }, async ({ uses }, viewer) => {
  if (!viewer.membership?.presets.includes('owner')) {
    throw new AppError('FORBIDDEN', 'Only the Owner can change what the workspace is for.');
  }
  await db();
  const id = await workspaceInScope();
  const before = await Workspace.findById(id, { modules: 1 }).lean();
  if (!before) throw new AppError('NOT_FOUND', 'Workspace not found.');
  if (usesOf(before.modules) === uses) return;
  const modules = withUses(before.modules, uses);
  for (const key of ['courses', 'tests'] as const) {
    const blocked = before.modules.includes(key) && !modules.includes(key) && (await inTheWayOf(key, new Date()));
    if (blocked) throw new AppError('CONFLICT', blocked);
  }
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne({ _id: id }, { $set: { modules } }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'workspace.modules',
        entity: 'workspace',
        entityId: id,
        before: { modules: before.modules },
        after: { modules },
      },
      session,
    );
  });
  // M21: a page that sells a kind of thing the workspace no longer has goes out of sight with it.
  await setWorkspaceListings(id, { status: 'active', modules });
  refresh();
});

const DAY = 24 * 60 * 60_000;
// How long a changed address keeps leading to the new one, and stays nobody else's.
const OLD_ADDRESS_DAYS = 90;

// M20 (SMP-11): the workspace's one logo, saved as soon as it is chosen. It must be this workspace's own upload; the one
// it replaces is deleted once the change is saved.
export const saveLogo = action({ input: SaveLogoInput, can: 'workspace.settings' }, async (input, viewer) => {
  const [logo] = input['logo[]'];
  const id = await workspaceInScope();
  const owner = parseKey(logo.key);
  if (!owner || owner.purpose !== 'workspace-logo' || owner.workspaceId !== id || owner.contextId !== id) {
    throw new AppError('VALIDATION', 'Upload the logo again.', { 'logo[]': ['Upload the logo again.'] });
  }
  const before = await changeBrand(id, viewer.id, { logoKey: logo.key });
  if (before?.logoKey && before.logoKey !== logo.key) await deleteObjects([before.logoKey]);
  refresh();
});

// M20 (SMP-11): the colour, and how students reach the workspace. An empty one goes back to the platform's colour and
// the Owner's e-mail.
export const saveBrand = action({ input: SaveBrandInput, can: 'workspace.settings' }, async (input, viewer) => {
  await changeBrand(await workspaceInScope(), viewer.id, input);
  refresh();
});

// Changes part of the brand, audited in the same transaction; answers with the brand as it was.
async function changeBrand(
  id: string,
  actorId: string,
  change: { logoKey?: string; colour?: string | null; email?: string | null; whatsapp?: string | null },
) {
  await db();
  const before = (await Workspace.findById(id, { brand: 1 }).lean())?.brand ?? null;
  const brand = Object.fromEntries(
    Object.entries({ ...before, ...change }).filter(([, value]) => value !== null && value !== undefined),
  );
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne({ _id: id }, { $set: { brand } }, { session });
    await writeAudit(
      { actorId, action: 'workspace.brand', entity: 'workspace', entityId: id, before, after: brand },
      session,
    );
  });
  return before;
}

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
    // M25: what is kept of its own domain names the address too.
    await expireOwnHost(id);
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
      throw new AppError('CONFLICT', 'Something was made in it since this page opened, so it cannot be deleted.');
    }
    await deleteEmptyWorkspace(viewer.workspace.id, viewer.id, viewer.workspace.name);
    return { next: '/home' };
  },
);

// A job of this workspace that ran out of tries is tried again, once its cause is put right.
export const retryJob = action(
  { input: z.object({ queue: z.enum(QUEUE_NAMES), jobId: z.string().min(1).max(200) }), can: 'workspace.settings' },
  async ({ queue, jobId }, viewer) => {
    const job = await queueOf(queue).getJob(jobId);
    if (!job || jobWorkspace(job.data) !== (await workspaceInScope()) || !(await job.isFailed()))
      throw new AppError('NOT_FOUND', 'That job is no longer waiting for a retry.');
    await job.retry('failed');
    await writeAudit({ actorId: viewer.id, action: 'job.retried', entity: 'job', entityId: `${queue}:${jobId}` });
    refresh();
  },
);
