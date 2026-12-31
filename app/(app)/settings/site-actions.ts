'use server';

import { randomBytes } from 'node:crypto';
import { refresh, updateTag } from 'next/cache';
import mongoose from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { ownHost } from '@/lib/auth/host';
import { cacheTags } from '@/lib/cache-tags';
import { db, isDuplicateKey } from '@/lib/db';
import { siteEmail } from '@/lib/domain/email-templates';
import { checkOwnDomain } from '@/lib/domain/sites';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { SiteDomain } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, queueCheckDomain } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { AddDomain, RequestAddon } from '@/lib/schemas/sites';
import { workspaceInScope } from '@/lib/tenancy';

// M25 (SIT-01, SIT-02): what a workspace does about its own domain: its Owner asks for the add-on; whoever may set the
// site up adds the domain, has it looked at again, and removes it.

const DAY = 24 * 60 * 60_000;

// J1: the Owner asks. Nothing is turned on by it: the platform's people are told, and turn the add-on on once it is
// paid for.
export const requestSiteAddon = action({ input: RequestAddon, can: 'workspace.settings' }, async ({ note }, viewer) => {
  if (viewer.workspace?.modules.includes('site')) {
    throw new AppError('CONFLICT', 'Your workspace has its own domain already.');
  }
  const workspaceId = await workspaceInScope();
  await limit('site-request', workspaceId, 1, DAY);
  await db();
  const now = new Date();
  const workspace = await Workspace.findOneAndUpdate(
    { _id: workspaceId },
    { $set: { siteRequestedAt: now } },
    { projection: { name: 1 } },
  ).lean();
  if (!workspace) throw new AppError('NOT_FOUND', 'Workspace not found.');
  await writeAudit({
    actorId: viewer.id,
    action: 'site.requested',
    entity: 'workspace',
    entityId: workspaceId,
    ...(note && { after: { note } }),
  });
  const people = await User.find({ platformRoles: 'superadmin', status: 'active' }, { name: 1, email: 1 })
    .limit(20)
    .lean();
  const link = new URL(`/platform/workspaces?workspace=${workspaceId}`, env().APP_URL).href;
  await mailQueue().addBulk(
    people.flatMap(({ _id, name, email }) =>
      email
        ? [
            {
              name: 'send' as const,
              data: siteEmail({
                to: email,
                name,
                link,
                subject: `${workspace.name} asks for its own domain`,
                heading: 'A request for the own-domain add-on',
                said: `${viewer.name} of ${workspace.name} asks for the own domain and site.`,
                ...(note && { then: `They wrote: ${note}` }),
                button: 'Open the workspace',
              }),
              opts: { jobId: `mail-site-request-${workspaceId}-${String(_id)}-${Math.floor(now.getTime() / DAY)}` },
            },
          ]
        : [],
    ),
  );
  refresh();
  return {
    message: viewer.email
      ? `Request sent. We will write to you at ${viewer.email} within two working days.`
      : 'Request sent. We will write to you within two working days.',
  };
});

// J4: a domain is added. It waits until its record at the domain's provider points to the name made for it here.
export const addDomain = action(
  { input: AddDomain, can: 'site.manage', module: 'site' },
  async ({ host: typed }, viewer) => {
    const { APP_URL, SITE_DOMAIN } = env();
    const checked = checkOwnDomain(typed, new URL(APP_URL).hostname, SITE_DOMAIN);
    // What is wrong is said once, at the box.
    const refused = 'Please correct the highlighted fields.';
    if (!checked.ok) throw new AppError('VALIDATION', refused, { host: [checked.message] });
    const { host } = checked;
    await db();
    const workspaceId = await workspaceInScope();
    const connected = await ownHost(host);
    if (connected && connected.slug !== viewer.workspace?.slug) {
      const taken = 'This domain is connected to another workspace.';
      throw new AppError('CONFLICT', refused, { host: [taken] });
    }
    const now = new Date();
    try {
      const domainId = await mongoose.connection.transaction(async (session) => {
        const [domain] = await SiteDomain.create(
          [{ host, token: randomBytes(8).toString('hex'), waitingSince: now, lookAt: now, createdBy: viewer.id }],
          { session },
        );
        await writeAudit(
          {
            actorId: viewer.id,
            action: 'site.domain_added',
            entity: 'workspace',
            entityId: workspaceId,
            after: { host },
          },
          session,
        );
        return String(domain?._id);
      });
      await queueCheckDomain(domainId, now);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      throw new AppError('CONFLICT', 'Your workspace has a domain already. Remove it first.');
    }
    refresh();
  },
);

// "Check now": the record is looked up again at once. A domain that was given up is looked for anew.
export const checkDomainNow = action({ input: z.object({}), can: 'site.manage', module: 'site' }, async () => {
  const workspaceId = await workspaceInScope();
  await limit('domain-check', workspaceId, 1, 60_000);
  await db();
  const domain = await SiteDomain.findOne({}, { status: 1 }).lean();
  if (!domain) throw new AppError('NOT_FOUND', 'Add your domain first.');
  // The look asked for is the one the domain waits for from now on: an earlier chain of looks ends when it finds that.
  // A domain that was given up starts again, and a word of that which was not yet sent is not sent now.
  const at = new Date();
  await SiteDomain.updateOne(
    { _id: domain._id },
    domain.status === 'failed'
      ? { $set: { status: 'waiting', waitingSince: at, lookAt: at }, $unset: { seenAt: 1, owed: 1 } }
      : { $set: { lookAt: at } },
  );
  await queueCheckDomain(String(domain._id), at);
  refresh();
  return { message: 'We are looking at your record now. What we find shows here within a minute.' };
});

// J4 step 5: the domain is taken away. Its address serves by itself again at once.
export const removeDomain = action(
  { input: z.object({}), can: 'site.manage', module: 'site' },
  async (_input, viewer) => {
    await db();
    const workspaceId = await workspaceInScope();
    const domain = await SiteDomain.findOne({}, { host: 1 }).lean();
    if (!domain) throw new AppError('NOT_FOUND', 'There is no domain to remove.');
    const { host } = domain;
    await mongoose.connection.transaction(async (session) => {
      await SiteDomain.deleteOne({ _id: domain._id }, { session });
      await Workspace.updateOne({ _id: workspaceId, domain: host }, { $set: { domain: null } }, { session });
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'site.domain_removed',
          entity: 'workspace',
          entityId: workspaceId,
          before: { host },
        },
        session,
      );
    });
    updateTag(cacheTags.siteHost(host));
    updateTag(cacheTags.storeWorkspace(workspaceId));
    refresh();
    return { message: `${host} is removed.` };
  },
);
