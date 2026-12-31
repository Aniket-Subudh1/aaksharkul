'use server';

import { refresh, updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import mongoose, { type ClientSession } from 'mongoose';
import { z } from 'zod';
import { platformAction } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { cacheTags } from '@/lib/cache-tags';
import { keepLink } from '@/lib/auth/keep';
import { enterAsSupport, leaveAsSupport } from '@/lib/auth/session';
import { assertRunsFit } from '@/lib/data/enrolment';
import { setWorkspaceListings } from '@/lib/data/listings';
import { expireOwnHost } from '@/lib/data/sites';
import { settleReport } from '@/lib/data/takedowns';
import { presetRoles } from '@/lib/data/members';
import { passOwnership } from '@/lib/data/ownership';
import { QUEUE_NAMES, queueOf } from '@/lib/data/platform';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { siteEmail, transferAskedEmail } from '@/lib/domain/email-templates';
import { activeOn } from '@/lib/domain/membership';
import { presetsOf } from '@/lib/domain/permissions';
import { handLimitOf } from '@/lib/domain/store';
import { istDateToDate } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Membership } from '@/lib/models/membership';
import { Role } from '@/lib/models/role';
import { SiteDomain } from '@/lib/models/site-domain';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { CODE_FIRST, mailQueue, queueRefundWorkspace } from '@/lib/queue';
import { KIND_MODULES, MODULE_KEYS } from '@/lib/schemas/modules';
import { PRESETS } from '@/lib/schemas/permissions';
import {
  AskTransferInput,
  PlatformCreateInput,
  SetKindInput,
  SetModulesInput,
  SuspendInput,
  WithReasonInput,
  WorkspaceRef,
} from '@/lib/schemas/workspace';
import { SetSitePaid } from '@/lib/schemas/sites';
import { SetHandLimit } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M19 T9 (WSP-09, WSP-10, WSP-18; J8): what the superadmin does to a workspace from outside it. Each change is written to
// that workspace's activity log as the platform's support.

const DAY = 24 * 60 * 60_000;
const NOTICE_MS = 7 * DAY;

async function workspaceBy(id: string) {
  await db();
  const workspace = await Workspace.findById(id).lean();
  if (!workspace) throw new AppError('NOT_FOUND', 'There is no such workspace.');
  return workspace;
}

const inIt = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace(workspaceId, work, { support: true });

// J8 step 2: a workspace made for a customer; its owner is invited, with an account of their own if they had none.
export const platformCreateWorkspace = platformAction(PlatformCreateInput, async (input, viewer) => {
  await db();
  const { name, kind, ownerEmail: email } = input;
  const owner =
    (await User.findOne({ email }, { name: 1, status: 1 }).lean()) ??
    (await User.create({ name: email.slice(0, email.indexOf('@')), email, status: 'invited' }));
  if (owner.status === 'disabled') {
    throw new AppError('VALIDATION', 'Please correct the highlighted fields.', {
      ownerEmail: ['This account is turned off.'],
    });
  }
  const userId = String(owner._id);
  const { id } = await createWorkspaceFor({ id: userId, name: owner.name, email }, name, kind, viewer.id);
  await inIt(id, () =>
    mailQueue().add('fanout', { kind: 'invitation', userIds: [userId] }, { jobId: `invitation-${userId}-${id}` }),
  );
  refresh();
  return { message: `${name} is ready. ${email} was invited as its owner.` };
});

// J8 step 3: the modules become the kind's starting set, and the ready-made roles of the new kind are added; nobody loses
// a role. A University adds its students itself (LRN-05).
export const platformSetKind = platformAction(SetKindInput, async ({ workspaceId, kind }, viewer) => {
  const workspace = await workspaceBy(workspaceId);
  if (workspace.kind === kind) throw new AppError('CONFLICT', 'It is of this kind already.');
  // M25: the own-domain add-on is paid for by itself, so it stays through a change of kind.
  const modules = MODULE_KEYS.filter(
    (key) => KIND_MODULES[kind].includes(key) || (key === 'site' && workspace.modules.includes('site')),
  );
  await inIt(workspaceId, () => assertRunsFit(workspace, modules));
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne(
      { _id: workspaceId },
      { $set: { kind, modules, ...(kind === 'university' && { joining: 'added' as const }) } },
      { session },
    );
    await inIt(workspaceId, async () => {
      const held = new Set((await Role.find({}, { preset: 1 }, { session }).lean()).map((role) => role.preset));
      await Role.insertMany(
        presetsOf(kind)
          .filter((preset) => !held.has(preset))
          .map((preset) => ({
            preset,
            name: PRESETS[preset].name,
            description: PRESETS[preset].line,
            createdBy: viewer.id,
          })),
        { session },
      );
      await writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.kind',
          entity: 'workspace',
          entityId: workspaceId,
          before: { kind: workspace.kind, modules: workspace.modules },
          after: { kind, modules },
        },
        session,
      );
    });
  });
  await setWorkspaceListings(workspaceId, { status: workspace.status, modules });
  refresh();
});

// M25 (SIT-03): every link to a workspace names its own domain only while that domain is connected and the add-on is
// on. What `workspaces.domain` is with these modules: without the add-on none, so the address serves by itself and
// leads nowhere; with it, the connected domain again.
async function domainWith(
  workspaceId: string,
  modules: readonly string[],
  session: ClientSession,
): Promise<string | null> {
  if (!modules.includes('site')) return null;
  const connected = await inIt(workspaceId, () =>
    SiteDomain.findOne({ status: 'active' }, { host: 1 }, { session }).lean(),
  );
  return connected?.host ?? null;
}

export const platformSetModules = platformAction(SetModulesInput, async (input, viewer) => {
  const { workspaceId } = input;
  const before = await workspaceBy(workspaceId);
  const chosen = new Set(input['modules[]']);
  const modules = MODULE_KEYS.filter((key) => key === 'core' || chosen.has(key));
  await inIt(workspaceId, () => assertRunsFit(before, modules));
  // M25 (J2): turning the own site on answers its Owner's request for it.
  const siteOn = modules.includes('site') && !before.modules.includes('site');
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne(
      { _id: workspaceId },
      {
        $set: { modules, domain: await domainWith(workspaceId, modules, session) },
        ...(siteOn && { $unset: { siteRequestedAt: 1 } }),
      },
      { session },
    );
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.modules',
          entity: 'workspace',
          entityId: workspaceId,
          before: { modules: before.modules },
          after: { modules },
        },
        session,
      ),
    );
  });
  await setWorkspaceListings(workspaceId, { status: before.status, modules });
  // M25 (SIT-03): its own domain is served only with the add-on, so what is kept of it is read anew. J2: an Owner
  // whose add-on has just been turned on is told that it is there.
  await expireOwnHost(workspaceId);
  if (modules.includes('site') !== before.modules.includes('site')) updateTag(cacheTags.storeWorkspace(workspaceId));
  if (siteOn) {
    const owner = await User.findById(before.ownerId, { name: 1, email: 1 }).lean();
    if (owner?.email) {
      await mailQueue().add(
        'send',
        siteEmail({
          to: owner.email,
          name: owner.name,
          link: new URL(`/settings?section=site&w=${before.slug}`, env().APP_URL).href,
          subject: `Your own domain and site are ready for ${before.name}`,
          heading: 'Your own domain and site are ready',
          said: `${before.name} now has the own domain and site. Our name no longer shows on your pages and e-mails.`,
          then: 'Open Settings to connect your domain.',
          button: 'Open Settings',
        }),
        { jobId: `mail-site-ready-${workspaceId}-${Date.now()}` },
      );
    }
  }
  refresh();
});

// M25 (SIT-01): the last day a workspace's own-domain add-on is paid for, set once the money has come. The module is
// turned on and off as every module is; this day is what its Owner is reminded of.
export const setSitePaidUntil = platformAction(SetSitePaid, async ({ workspaceId, paidUntil, note }, viewer) => {
  const before = await workspaceBy(workspaceId);
  // The day itself, at its start: what is told and shown of it is the day.
  const until = paidUntil ? istDateToDate(paidUntil) : null;
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne(
      { _id: workspaceId },
      until ? { $set: { sitePaidUntil: until } } : { $unset: { sitePaidUntil: 1 } },
      { session },
    );
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: viewer.id,
          action: 'site.addon_paid',
          entity: 'workspace',
          entityId: workspaceId,
          before: { paidUntil: before.sitePaidUntil ?? null },
          after: { paidUntil: until, ...(note && { note }) },
        },
        session,
      ),
    );
  });
  refresh();
});

// M21 (STO-19, D22): how many students a workspace may hold by hand without paying. An empty box is no limit. Nobody
// already there is taken out by a smaller number: it is asked only when people are added.
export const setHandLimit = platformAction(SetHandLimit, async ({ workspaceId, limit }, viewer) => {
  const before = await workspaceBy(workspaceId);
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne({ _id: workspaceId }, { $set: { handLimit: limit } }, { session });
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.hand_limit',
          entity: 'workspace',
          entityId: workspaceId,
          before: { limit: handLimitOf(before) },
          after: { limit },
        },
        session,
      ),
    );
  });
  refresh();
});

async function setStatus(
  workspaceId: string,
  by: string,
  change: { status: 'suspended'; reason: string; keep: boolean } | { status: 'active' },
) {
  const workspace = await workspaceBy(workspaceId);
  if (workspace.status === change.status) throw new AppError('CONFLICT', `It is ${change.status} already.`);
  const reason = 'reason' in change ? change.reason : undefined;
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne(
      { _id: workspaceId },
      'keep' in change
        ? { $set: { status: change.status, suspendedReason: change.reason, studentsKeep: change.keep } }
        : { $set: { status: change.status, studentsKeep: false }, $unset: { suspendedReason: 1 } },
      { session },
    );
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: by,
          action: change.status === 'suspended' ? 'workspace.suspend' : 'workspace.restore',
          entity: 'workspace',
          entityId: workspaceId,
          reason,
          ...('keep' in change && { after: { students: change.keep ? 'keep' : 'refund' } }),
        },
        session,
      ),
    );
  });
  await setWorkspaceListings(workspaceId, { status: change.status, modules: workspace.modules });
}

// M21 (STO-17, §8.7): suspending says what happens to the students who paid. "They keep what they have": they still
// sign in and learn, nobody new joins, nothing is sold, staff cannot work. "Refund them": the address closes and a job
// gives back every running order of the last six months. From a report's window, it settles that report.
export const platformSuspend = platformAction(
  SuspendInput,
  async ({ workspaceId, reason, students, complaintId }, viewer) => {
    await setStatus(workspaceId, viewer.id, { status: 'suspended', reason, keep: students === 'keep' });
    if (students === 'refund') {
      await inIt(workspaceId, () => queueRefundWorkspace({ actorId: viewer.id, reason }));
    }
    if (complaintId) await settleReport(complaintId, { outcome: 'hidden', reason }, viewer.id, new Date());
    refresh();
  },
);

export const platformRestore = platformAction(WorkspaceRef, async ({ workspaceId }, viewer) => {
  await setStatus(workspaceId, viewer.id, { status: 'active' });
  refresh();
});

// WSP-10: in with a reason, for an hour. The row that says so is written first, and every change made inside names it.
export const platformEnter = platformAction(WithReasonInput, async ({ workspaceId, reason }, viewer) => {
  await workspaceBy(workspaceId);
  const entryId = await inIt(workspaceId, () =>
    writeAudit({
      actorId: viewer.id,
      action: 'workspace.enter',
      entity: 'workspace',
      entityId: workspaceId,
      reason,
    }),
  );
  await enterAsSupport(workspaceId, entryId, Date.now());
  return { next: '/home' };
});

export const platformLeave = platformAction(z.object({}), async (_input, viewer) => {
  if (viewer.entry && viewer.workspace) {
    const { id } = viewer.workspace;
    await withWorkspace(
      id,
      () => writeAudit({ actorId: viewer.id, action: 'workspace.leave', entity: 'workspace', entityId: id }),
      { entryId: viewer.entry.id },
    );
  }
  await leaveAsSupport();
  // Not by `next`: the page left behind is drawn again first, and finds nothing of that workspace any more.
  redirect('/platform');
});

// WSP-18: the owner is told and has seven days to object; nothing happens by itself after them.
export const platformAskTransfer = platformAction(AskTransferInput, async ({ workspaceId, email, reason }, viewer) => {
  const workspace = await workspaceBy(workspaceId);
  const wrong = (message: string) =>
    new AppError('VALIDATION', 'Please correct the highlighted fields.', { email: [message] });
  if (workspace.transfer) throw new AppError('CONFLICT', 'A transfer is waiting already. Cancel it first.');
  const to = await inIt(workspaceId, async () => {
    const student = await presetRoles('student');
    return Membership.findOne(
      { email, ...activeOn(new Date()), roleIds: { $elemMatch: { $nin: student } } },
      { userId: 1, name: 1 },
    ).lean();
  });
  if (!to) throw wrong('Nobody who works in this workspace has this e-mail.');
  if (to.userId.equals(workspace.ownerId)) throw wrong('This is its owner already.');
  const owner = await User.findById(workspace.ownerId, { name: 1, email: 1 }).lean();
  const askedAt = new Date();
  const readyAt = new Date(askedAt.getTime() + NOTICE_MS);
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne(
      { _id: workspaceId },
      { $set: { transfer: { toUserId: to.userId, reason, askedBy: viewer.id, askedAt, readyAt } } },
      { session },
    );
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.transfer_asked',
          entity: 'workspace',
          entityId: workspaceId,
          reason,
          after: { owner: String(to.userId), readyAt },
        },
        session,
      ),
    );
  });
  if (owner?.email) {
    const mail = transferAskedEmail({
      to: owner.email,
      name: owner.name,
      workspace: workspace.name,
      newOwner: to.name,
      readyAt,
      reason,
      link: await keepLink(workspaceId, askedAt),
    });
    await mailQueue().add('send', mail, {
      jobId: `mail-transfer-${workspaceId}-${askedAt.getTime()}`,
      ...CODE_FIRST,
    });
  }
  refresh();
});

export const platformCancelTransfer = platformAction(WorkspaceRef, async ({ workspaceId }, viewer) => {
  const workspace = await workspaceBy(workspaceId);
  if (!workspace.transfer) throw new AppError('CONFLICT', 'No transfer is waiting.');
  await mongoose.connection.transaction(async (session) => {
    await Workspace.updateOne({ _id: workspaceId }, { $unset: { transfer: 1 } }, { session });
    await inIt(workspaceId, () =>
      writeAudit(
        {
          actorId: viewer.id,
          action: 'workspace.transfer_cancelled',
          entity: 'workspace',
          entityId: workspaceId,
        },
        session,
      ),
    );
  });
  refresh();
});

export const platformCompleteTransfer = platformAction(WorkspaceRef, async ({ workspaceId }, viewer) => {
  const { transfer, ownerId: owner } = await workspaceBy(workspaceId);
  const people = { from: String(owner), to: String(transfer?.toUserId), by: viewer.id };
  if (!transfer) throw new AppError('CONFLICT', 'No transfer is waiting.');
  if (transfer.readyAt > new Date()) {
    throw new AppError('CONFLICT', 'The owner still has time to object. Complete it after the seven days.');
  }
  await mongoose.connection.transaction(async (session) => {
    // The owner may have pressed "Keep my workspace" meanwhile.
    const still = await Workspace.exists({ _id: workspaceId, 'transfer.askedAt': transfer.askedAt }).session(session);
    if (!still) throw new AppError('CONFLICT', 'The owner stopped this transfer.');
    await inIt(workspaceId, () => passOwnership(people, session));
  });
  refresh();
});

// J8 step 4: a job that ran out of tries, once its cause is fixed.
export const platformRetryJob = platformAction(
  z.object({ queue: z.enum(QUEUE_NAMES), jobId: z.string().min(1).max(200) }),
  async ({ queue, jobId }) => {
    const job = await queueOf(queue).getJob(jobId);
    if (!job || !(await job.isFailed())) {
      throw new AppError('NOT_FOUND', 'That job is no longer waiting for a retry.');
    }
    await job.retry('failed');
    refresh();
  },
);
