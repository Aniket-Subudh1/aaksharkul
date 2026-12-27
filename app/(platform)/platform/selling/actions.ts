'use server';

import { isDeepStrictEqual } from 'node:util';
import { refresh, updateTag } from 'next/cache';
import { z } from 'zod';
import { platformAction } from '@/lib/action';
import { cacheTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { PLATFORM_SETTINGS, platformKey, SavePolicy, STORE_LIMITS, type PlatformKey } from '@/lib/schemas/store';

// M21 (STO-13; J9): the superadmin's settings for selling. They belong to no workspace's activity log, so each
// document keeps its own last changes: who, when, what was there and what is.

async function keep(
  key: PlatformKey,
  value: unknown,
  change: { before: unknown; after: unknown },
  by: string,
): Promise<void> {
  const at = new Date();
  await PlatformSetting.updateOne(
    { _id: key },
    {
      $set: { value, updatedBy: by, updatedAt: at },
      $push: { history: { $each: [{ by, at, ...change }], $slice: -STORE_LIMITS.history } },
    },
    { upsert: true },
  );
  updateTag(cacheTags.platform(key));
  refresh();
}

const SaveSection = z.looseObject({ key: platformKey.exclude(['policies']) });

// One section: the seller, the grievance officer, the tax, the rules, the fees or the tax on payouts. A modal may
// show a part of a section: what it does not send stays as it is.
export const savePlatformSetting = platformAction(SaveSection, async ({ key, ...fields }, viewer) => {
  const schema: z.ZodType<Record<string, unknown>> = PLATFORM_SETTINGS[key];
  await db();
  const before = schema.parse((await PlatformSetting.findById(key, { value: 1 }).lean())?.value ?? {});
  const parsed = schema.safeParse({ ...before, ...fields });
  if (!parsed.success) {
    throw new AppError(
      'VALIDATION',
      'Please correct the highlighted fields.',
      z.flattenError(parsed.error).fieldErrors,
    );
  }
  if (isDeepStrictEqual(before, parsed.data)) return;
  await keep(key, parsed.data, { before, after: parsed.data }, viewer.id);
});

// One policy, written in the full-screen editor. Each save is a new version: a buyer's consent names the version
// they agreed to.
export const savePolicy = platformAction(SavePolicy, async ({ policy, doc }, viewer) => {
  await db();
  const before = PLATFORM_SETTINGS.policies.parse(
    (await PlatformSetting.findById('policies', { value: 1 }).lean())?.value ?? {},
  );
  if (isDeepStrictEqual(before[policy].doc, doc)) return;
  const after = { ...before, [policy]: { doc, version: before[policy].version + 1, updatedAt: new Date() } };
  // The history says which policy changed and its versions; the texts themselves would not fit fifty times over.
  const versions = (value: typeof before) => ({ policy, version: value[policy].version });
  await keep('policies', after, { before: versions(before), after: versions(after) }, viewer.id);
});
