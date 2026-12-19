'use server';

import { randomBytes } from 'node:crypto';
import { refresh } from 'next/cache';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { requireManage } from '@/lib/auth/access';
import { writeAudit } from '@/lib/audit';
import { presetRoles } from '@/lib/data/members';
import { requireOption } from '@/lib/auth/modules';
import { linkUrl } from '@/lib/data/test-links';
import { db } from '@/lib/db';
import { testInvitationEmail } from '@/lib/domain/email-templates';
import { activeOn } from '@/lib/domain/membership';
import { modeModule } from '@/lib/domain/modules';
import { cleanLoginId } from '@/lib/domain/student-id';
import { assessmentPath, emailAllowed, linkState } from '@/lib/domain/test-links';
import { parseIstLocal } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Assessment } from '@/lib/models/assessment';
import { Group } from '@/lib/models/group';
import { Membership } from '@/lib/models/membership';
import { NO_ID } from '@/lib/models/tenant';
import { TestGrant } from '@/lib/models/test-grant';
import { TestLink } from '@/lib/models/test-link';
import { mailQueue, queueTestGiven } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { MODE_DEFAULTS } from '@/lib/schemas/assessment';
import {
  CreateTest,
  GiveTest,
  InviteToTest,
  LinkRef,
  SaveLink,
  SetHelpers,
  SetLinkActive,
  TEST_LIMITS,
} from '@/lib/schemas/tests';

const DAY = 86_400_000;

// TP-02: a test outside any course, owned by whoever made it. It opens in the builder, like a course's assessment.
export const createTest = action({ input: CreateTest, can: 'tests.create' }, async (input, viewer) => {
  requireOption(viewer, modeModule(input.mode), 'mode');
  await db();
  const [created] = await Assessment.create([
    {
      offeringId: null,
      ownerIds: [viewer.staffId],
      mode: input.mode,
      title: input.title,
      opensAt: parseIstLocal(input.opensAt),
      closesAt: parseIstLocal(input.closesAt),
      ...MODE_DEFAULTS[input.mode],
      createdBy: viewer.id,
    },
  ]);
  return { next: `${assessmentPath(null, String(created._id))}/edit` };
});

// TP-01: a new share link. Guests (outside people) may take only a standalone test; a course's assessment is for its
// enrolled students, so its links are "this class" links that take them straight to it.
export const createLink = action({ input: SaveLink, can: 'member' }, async (input, viewer) => {
  const { offeringId } = await requireManage(viewer, input.assessmentId);
  if (offeringId && input.audience === 'guests') {
    throw new AppError('VALIDATION', 'Guests can take only tests outside a course. Choose “This class”.');
  }
  await db();
  if ((await TestLink.countDocuments({ assessmentId: input.assessmentId })) >= TEST_LIMITS.linksPerTest) {
    throw new AppError('CONFLICT', `A test has at most ${TEST_LIMITS.linksPerTest} links. Delete an unused one first.`);
  }
  await TestLink.create({
    assessmentId: input.assessmentId,
    token: randomBytes(18).toString('base64url'),
    label: input.label,
    audience: input.audience,
    accessCode: input.accessCode ?? null,
    expiresAt: input.expiresAt ? parseIstLocal(input.expiresAt) : null,
    maxUses: input.maxUses ?? null,
    allowedDomains: input.allowedDomains,
    createdBy: viewer.id,
  });
  refresh();
});

export const setLinkActive = action({ input: SetLinkActive, can: 'member' }, async (input, viewer) => {
  await requireManage(viewer, input.assessmentId);
  await db();
  const written = await TestLink.updateOne(
    { _id: input.linkId, assessmentId: input.assessmentId },
    { $set: { active: input.active } },
  );
  if (written.matchedCount === 0) throw new AppError('NOT_FOUND', 'Link not found.');
  refresh();
});

// A link someone came in through stays, as the record of how they got in; it can be turned off instead.
export const deleteLink = action({ input: LinkRef, can: 'member' }, async (input, viewer) => {
  await requireManage(viewer, input.assessmentId);
  await db();
  const removed = await TestLink.deleteOne({ _id: input.linkId, assessmentId: input.assessmentId, uses: 0 });
  if (removed.deletedCount === 0) {
    throw new AppError('CONFLICT', 'People have joined through this link. Turn it off instead.');
  }
  refresh();
});

// TP-01: the link emailed to a list of addresses, one mail each, through the mail queue. A day's repeat to the same
// address is dropped by its job id.
export const inviteToTest = action({ input: InviteToTest, can: 'member' }, async (input, viewer) => {
  await requireManage(viewer, input.assessmentId);
  await limit('test-invite', viewer.id, 20, DAY);
  const slug = viewer.workspace?.slug;
  if (!slug) throw new AppError('NOT_FOUND', 'Link not found.');
  await db();
  const [link, test] = await Promise.all([
    TestLink.findOne({ _id: input.linkId, assessmentId: input.assessmentId }).lean(),
    Assessment.findById(input.assessmentId, { title: 1, status: 1, opensAt: 1, closesAt: 1 }).lean(),
  ]);
  if (!link || !test) throw new AppError('NOT_FOUND', 'Link not found.');
  if (test.status === 'draft') throw new AppError('CONFLICT', 'Publish the test before inviting people.');
  const state = linkState({ ...link, expiresAt: link.expiresAt ?? null, maxUses: link.maxUses ?? null }, new Date());
  if (state !== 'open') throw new AppError('CONFLICT', 'This link is not open. Turn it on or make a new one.');
  const outside = input.emails.filter((email) => !emailAllowed(email, link.allowedDomains));
  if (outside.length > 0) {
    throw new AppError(
      'VALIDATION',
      `${outside.slice(0, 3).join(', ')}${outside.length > 3 ? ` and ${outside.length - 3} more` : ''} cannot use this link (allowed: ${link.allowedDomains.join(', ')}).`,
    );
  }
  const day = Math.floor(Date.now() / DAY);
  await mailQueue().addBulk(
    input.emails.map((to) => ({
      name: 'send' as const,
      data: testInvitationEmail({
        to,
        test: test.title,
        from: viewer.name,
        opensAt: test.opensAt,
        closesAt: test.closesAt,
        link: linkUrl(slug, link.token),
      }),
      opts: { jobId: `mail-test-invite-${String(link._id)}-${Buffer.from(to).toString('base64url')}-${day}` },
    })),
  );
  return { sent: input.emails.length };
});

// A standalone test whoever is asking manages; a course's test is for the course's students.
async function ownTest(viewer: Parameters<typeof requireManage>[0], assessmentId: string) {
  const { offeringId } = await requireManage(viewer, assessmentId);
  if (offeringId) throw new AppError('VALIDATION', 'A course’s test is for the students of its course.');
  await db();
  const test = await Assessment.findById(assessmentId, { status: 1, givenTo: 1, helperIds: 1 }).lean();
  if (!test) throw new AppError('NOT_FOUND', 'Test not found.');
  return test;
}

// M20b (TST-02): who takes a standalone test without a link: every student of the workspace, or the groups and people
// chosen, or nobody. Groups and people are this workspace's, found by the query and never taken from the form's word;
// people are students, by the picker or by a pasted list of e-mails and IDs. The test's own line and the grants by
// name are written together. Someone no longer named loses the grant; what they already did stays theirs to see
// (`assessmentAccess`). Once the test is published, those it is new for are told.
export const giveTest = action({ input: GiveTest, can: 'member' }, async (input, viewer) => {
  const test = await ownTest(viewer, input.assessmentId);
  const chosen = input.to === 'chosen';
  const groupIds = chosen ? input['groupIds[]'] : [];
  if (groupIds.length > 0 && (await Group.countDocuments({ _id: { $in: groupIds } })) !== groupIds.length) {
    throw new AppError('VALIDATION', 'Choose groups of this workspace.', {
      'groupIds[]': ['Choose groups of this workspace.'],
    });
  }
  const typed = (chosen ? input.names : []).map((line) =>
    line.includes('@') ? { email: line.toLowerCase() } : { loginId: cleanLoginId(line) },
  );
  const memberIds = chosen ? input['memberIds[]'] : [];
  const students = { roleIds: { $in: await presetRoles('student') }, ...activeOn(new Date()) };
  const [byLine, ticked] = await Promise.all([
    typed.length > 0
      ? Membership.find(
          {
            ...students,
            $or: [
              { email: { $in: typed.flatMap((t) => ('email' in t ? [t.email] : [])) } },
              { loginId: { $in: typed.flatMap((t) => ('loginId' in t && t.loginId ? [t.loginId] : [])) } },
            ],
          },
          { userId: 1, email: 1, loginId: 1 },
        ).lean()
      : [],
    memberIds.length > 0 ? Membership.find({ ...students, _id: { $in: memberIds } }, { userId: 1 }).lean() : [],
  ]);
  const wrong = typed.findIndex((t) =>
    'email' in t
      ? !byLine.some((m) => m.email === t.email)
      : !t.loginId || !byLine.some((m) => m.loginId === t.loginId),
  );
  if (wrong >= 0) {
    const message = `Line ${wrong + 1}: '${input.names[wrong]}' is not a student here.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  if (ticked.length !== memberIds.length) {
    throw new AppError('VALIDATION', 'Choose students of this workspace.', {
      'memberIds[]': ['Choose students of this workspace.'],
    });
  }
  const people = [...new Set([...byLine, ...ticked].map((m) => String(m.userId)))];
  if (people.length > TEST_LIMITS.named) {
    const message = `Name at most ${TEST_LIMITS.named} people, or give it to a group.`;
    throw new AppError('VALIDATION', message, { names: [message] });
  }
  const now = new Date();
  const counts = await mongoose.connection.transaction(async (session) => {
    // One after the other: a transaction takes one operation at a time.
    const named = await TestGrant.find(
      { assessmentId: test._id, by: { $gt: NO_ID } },
      { userId: 1 },
      { session },
    ).lean();
    const holders = await TestGrant.find(
      { assessmentId: test._id, userId: { $in: people } },
      { userId: 1 },
      { session },
    ).lean();
    const holds = new Set(holders.map((g) => String(g.userId)));
    const dropped = named.filter((g) => !people.includes(String(g.userId)));
    // Someone a link already let in keeps that grant: they can take the test as it is.
    const added = people.filter((id) => !holds.has(id));
    if (dropped.length > 0) {
      await TestGrant.deleteMany({ _id: { $in: dropped.map((g) => g._id) } }, { session });
    }
    if (added.length > 0) {
      await TestGrant.insertMany(
        added.map((userId) => ({ assessmentId: test._id, userId, by: viewer.id, grantedAt: now })),
        { session },
      );
    }
    await Assessment.updateOne(
      { _id: test._id },
      { $set: { 'givenTo.everyone': input.to === 'everyone', 'givenTo.groupIds': groupIds } },
      { session },
    );
    const after = { everyone: input.to === 'everyone', groups: groupIds.length, people: people.length };
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'test.given',
        entity: 'assessment',
        entityId: String(test._id),
        before: {
          everyone: Boolean(test.givenTo?.everyone),
          groups: test.givenTo?.groupIds?.length ?? 0,
          people: named.length,
        },
        after,
      },
      session,
    );
    return after;
  });
  if (test.status !== 'draft') await queueTestGiven(String(test._id));
  refresh();
  return counts;
});

// M20b (TST-03): the staff who watch a test, add minutes and mark it without managing it. People who work here: any
// role but Student, and nobody a link let in.
export const setHelpers = action({ input: SetHelpers, can: 'member' }, async (input, viewer) => {
  const test = await ownTest(viewer, input.assessmentId);
  const memberIds = input['memberIds[]'];
  const staff = await Membership.find(
    {
      _id: { $in: memberIds },
      ...activeOn(new Date()),
      candidate: { $ne: true },
      roleIds: { $elemMatch: { $nin: await presetRoles('student') } },
    },
    { userId: 1 },
  ).lean();
  if (staff.length !== memberIds.length) {
    throw new AppError('VALIDATION', 'Choose people who work in this workspace.', {
      'memberIds[]': ['Choose people who work in this workspace.'],
    });
  }
  const helperIds = staff.map((m) => m.userId);
  await mongoose.connection.transaction(async (session) => {
    await Assessment.updateOne({ _id: test._id }, { $set: { helperIds } }, { session });
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'test.helpers',
        entity: 'assessment',
        entityId: String(test._id),
        before: { helpers: test.helperIds?.length ?? 0 },
        after: { helpers: helperIds.length },
      },
      session,
    );
  });
  refresh();
});
