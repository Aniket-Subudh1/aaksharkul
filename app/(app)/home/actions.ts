'use server';

import { refresh } from 'next/cache';
import mongoose, { Types } from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Announcement } from '@/lib/models/announcement';
import { Group } from '@/lib/models/group';
import { mailQueue } from '@/lib/queue';
import { limit } from '@/lib/rate-limit';
import { PostNoticeInput } from '@/lib/schemas/workspace';
import { workspaceInScope } from '@/lib/tenancy';

const DAY = 24 * 60 * 60_000;

// M20 (SMP-14): a notice of the workspace to all its students or to some groups, on their Home, in the bell and by
// e-mail (the worker sends it). Ten a day a workspace.
export const postNotice = action({ input: PostNoticeInput, can: 'notices.send' }, async (input, viewer) => {
  await db();
  const groupIds = input.to === 'groups' ? [...new Set(input['groupIds[]'])] : [];
  if (groupIds.length > 0 && (await Group.countDocuments({ _id: { $in: groupIds } })) !== groupIds.length) {
    throw new AppError('VALIDATION', 'Choose groups of this workspace.', {
      'groupIds[]': ['Choose groups of this workspace.'],
    });
  }
  await limit('notice', await workspaceInScope(), 10, DAY);
  const announcementId = new Types.ObjectId();
  await mongoose.connection.transaction(async (session) => {
    await Announcement.create(
      [{ _id: announcementId, offeringId: null, groupIds, authorId: viewer.id, title: input.title, body: input.body }],
      { session },
    );
    await writeAudit(
      {
        actorId: viewer.id,
        action: 'notice.posted',
        entity: 'announcement',
        entityId: String(announcementId),
        after: { title: input.title, to: input.to, groups: groupIds.length },
      },
      session,
    );
  });
  await mailQueue().add(
    'fanout',
    { kind: 'announcement', announcementId: String(announcementId) },
    { jobId: `notice-${String(announcementId)}` },
  );
  refresh();
});
