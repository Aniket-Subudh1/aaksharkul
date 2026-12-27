'use server';

import mongoose from 'mongoose';
import { notFound } from 'next/navigation';
import { platformAction } from '@/lib/action';
import { findAnyReview } from '@/lib/data/platform-store';
import { moderateReview } from '@/lib/data/ratings';
import { db } from '@/lib/db';
import { complaintReplyEmail } from '@/lib/domain/email-templates';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Complaint } from '@/lib/models/complaint';
import { mailQueue } from '@/lib/queue';
import { ReplyToComplaint, ReviewReason, ReviewRef, STORE_LIMITS } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-11): the superadmin's word on a review of any workspace: hidden with a reason, published after a look, or
// put back. Each is written to that workspace's activity log as the platform's support.

async function inItsWorkspace(reviewId: string, work: () => Promise<void>): Promise<void> {
  const review = await findAnyReview(reviewId);
  if (!review) notFound();
  await withWorkspace(review.workspaceId, work, { support: true });
}

// Takes a review out of sight and out of its page's rating.
export const hideReview = platformAction(ReviewReason, async ({ reviewId, reason }, viewer) =>
  inItsWorkspace(reviewId, () => moderateReview(reviewId, 'hide', { actorId: viewer.id, reason }, new Date())),
);

// Lets a review that was held for a look be seen.
export const publishReview = platformAction(ReviewRef, async ({ reviewId }, viewer) =>
  inItsWorkspace(reviewId, () => moderateReview(reviewId, 'publish', { actorId: viewer.id }, new Date())),
);

// Puts a hidden review back.
export const restoreReview = platformAction(ReviewRef, async ({ reviewId }, viewer) =>
  inItsWorkspace(reviewId, () => moderateReview(reviewId, 'restore', { actorId: viewer.id }, new Date())),
);

// J12: the superadmin's answer to a complaint, kept with it and e-mailed to whoever made it. "Resolved" settles it,
// at the moment of the first answer that did; "Still working on it" leaves it open, or opens it again.
export const replyToComplaint = platformAction(ReplyToComplaint, async ({ complaintId, text, status }, viewer) => {
  await db();
  const at = new Date();
  const answered = await Complaint.findOneAndUpdate(
    { _id: complaintId, [`replies.${STORE_LIMITS.replies - 1}`]: { $exists: false } },
    [
      {
        $set: {
          replies: { $concatArrays: ['$replies', [{ text, at, by: new mongoose.Types.ObjectId(viewer.id) }]] },
          status,
          resolvedAt: status === 'resolved' ? { $ifNull: ['$resolvedAt', at] } : '$$REMOVE',
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true, projection: { number: 1, name: 1, email: 1, replies: 1 } },
  ).lean();
  if (!answered) {
    if (!(await Complaint.exists({ _id: complaintId }))) notFound();
    throw new AppError('CONFLICT', `A complaint holds ${STORE_LIMITS.replies} replies. Write to them by e-mail.`);
  }
  await mailQueue().add(
    'send',
    complaintReplyEmail({
      to: answered.email,
      name: answered.name ?? '',
      number: answered.number,
      reply: text,
      settled: status === 'resolved',
      link: new URL('/legal/contact', env().APP_URL).href,
    }),
    { jobId: `mail-complaint-reply-${complaintId}-${answered.replies.length}` },
  );
});
