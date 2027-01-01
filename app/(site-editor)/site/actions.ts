'use server';

import { updateTag } from 'next/cache';
import type { UpdateQuery } from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { cacheTags } from '@/lib/cache-tags';
import { findSiteListings } from '@/lib/data/sites';
import { newestOnSale } from '@/lib/data/store-public';
import { db, isDuplicateKey } from '@/lib/db';
import { defaultSiteConfig, sitePictures } from '@/lib/domain/sites';
import { parseKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { Listing } from '@/lib/models/listing';
import { Site, type SiteDoc } from '@/lib/models/site';
import { Workspace } from '@/lib/models/workspace';
import { limit } from '@/lib/rate-limit';
import { SiteConfig } from '@/lib/schemas/sites';
import { workspaceInScope } from '@/lib/tenancy';

// M25 (SIT-04): a workspace's landing page: its editor saves a draft as it is changed, and the draft becomes what the
// address shows at Publish site.

// The page may show nothing but this workspace's own: each picture is a `site-picture` upload of it, and each thing
// on its list is a page of its own (one no longer on sale stays on the list, and is not shown).
async function ownAlone(config: SiteConfig, workspaceId: string): Promise<void> {
  for (const key of sitePictures(config)) {
    const owner = parseKey(key);
    if (owner?.purpose !== 'site-picture' || owner.workspaceId !== workspaceId || owner.contextId !== workspaceId) {
      throw new AppError('VALIDATION', 'Choose the picture again.');
    }
  }
  const ids = config.sections.courses.listingIds;
  if (ids.length > 0 && (await Listing.countDocuments({ _id: { $in: ids } })) !== ids.length) {
    throw new AppError('VALIDATION', 'Choose from what you have on sale.');
  }
}

// The first save makes the workspace's one record. Two at the same moment both try to: the one that came second
// writes into what the first made.
async function write(update: UpdateQuery<SiteDoc>): Promise<void> {
  try {
    await Site.updateOne({}, update, { upsert: true });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    await Site.updateOne({}, update);
  }
}

// J5 step 3: each change, a moment after the typing stops. Nothing a visitor sees changes by it.
export const saveSiteDraft = action(
  { input: SiteConfig, can: 'site.manage', module: 'site' },
  async (config, viewer) => {
    const workspaceId = await workspaceInScope();
    await limit('site-save', viewer.id, 60, 60_000);
    await db();
    await ownAlone(config, workspaceId);
    await write({ $set: { draft: config, updatedBy: viewer.id } });
    return { saved: true };
  },
);

// J5 step 4: the draft becomes the page. Before anything was saved it is the page a workspace starts from, so Publish
// site works with nothing typed.
export const publishSite = action(
  { input: z.object({}), can: 'site.manage', module: 'site' },
  async (_input, viewer) => {
    const workspaceId = await workspaceInScope();
    await db();
    const [site, workspace] = await Promise.all([
      Site.findOne({}, { draft: 1 }).lean(),
      Workspace.findById(workspaceId, { name: 1 }).lean(),
    ]);
    if (!workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
    const kept = SiteConfig.safeParse(site?.draft);
    const config = kept.success ? kept.data : defaultSiteConfig(workspace.name, await newestOnSale());
    await ownAlone(config, workspaceId);
    const publishedAt = new Date();
    await write({ $set: { draft: config, published: config, on: true, publishedAt, updatedBy: viewer.id } });
    await writeAudit({ actorId: viewer.id, action: 'site.published', entity: 'workspace', entityId: workspaceId });
    updateTag(cacheTags.storeWorkspace(workspaceId));
    return { publishedAt };
  },
);

// J5 step 5: the address shows what the workspace sells again, or its sign-in. The draft and the page last published
// stay, for the next Publish site.
export const takeSiteOffline = action(
  { input: z.object({}), can: 'site.manage', module: 'site' },
  async (_input, viewer) => {
    const workspaceId = await workspaceInScope();
    await db();
    const taken = await Site.updateOne({ on: true }, { $set: { on: false, updatedBy: viewer.id } });
    if (taken.matchedCount === 0) throw new AppError('CONFLICT', 'Your site is offline already.');
    await writeAudit({ actorId: viewer.id, action: 'site.unpublished', entity: 'workspace', entityId: workspaceId });
    updateTag(cacheTags.storeWorkspace(workspaceId));
    return { offline: true };
  },
);

// The list the Courses section is chosen from: what the workspace has on sale, by words of its title.
export const searchSiteListings = action(
  {
    input: z.object({
      q: z.string().trim().max(80).default(''),
      page: z.coerce.number().int().min(1).max(500).default(1),
    }),
    can: 'site.manage',
    module: 'site',
  },
  ({ q, page }) => findSiteListings(q, page),
);
