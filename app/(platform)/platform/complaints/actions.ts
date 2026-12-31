'use server';

import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { notFound } from 'next/navigation';
import { platformAction } from '@/lib/action';
import { ownHost } from '@/lib/auth/host';
import { findAnyLesson, findAnyListing, findAnyReview } from '@/lib/data/platform-store';
import { moderateReview } from '@/lib/data/ratings';
import {
  hideLesson as hide,
  removeListing as remove,
  restoreListing as restore,
  settleReport as settle,
  showLesson as show,
} from '@/lib/data/takedowns';
import { db } from '@/lib/db';
import { complaintReplyEmail, takenDownEmail } from '@/lib/domain/email-templates';
import { classifyHost, normalizeHost } from '@/lib/domain/hosts';
import { resolveBy } from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Complaint } from '@/lib/models/complaint';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import {
  EnterOrder,
  LessonId,
  LessonReason,
  ListingId,
  ListingReason,
  ReplyToComplaint,
  ReviewReason,
  ReviewRef,
  SettleReport,
  STORE_LIMITS,
} from '@/lib/schemas/store';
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

// --- Reports (STO-21; J13) ---

const support = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace(workspaceId, work, { support: true });

// The workspace's owner is told what was taken out of sight, why, and how to answer.
async function tellOwner(workspaceId: string, what: 'lesson' | 'page', title: string, reason: string, id: string) {
  const workspace = await Workspace.findById(workspaceId, { name: 1, ownerId: 1 }).lean();
  const owner = workspace && (await User.findById(workspace.ownerId, { name: 1, email: 1 }).lean());
  if (!workspace || !owner?.email) return;
  await mailQueue().add(
    'send',
    takenDownEmail({
      to: owner.email,
      name: owner.name,
      school: workspace.name,
      what,
      title,
      reason,
      link: new URL('/legal/contact', env().APP_URL).href,
    }),
    { jobId: `mail-taken-${id}-${Date.now()}` },
  );
}

// Hides one lesson from everyone. From a report's window it also settles the report.
export const hideLesson = platformAction(LessonReason, async ({ lessonId, complaintId, reason }, viewer) => {
  const lesson = await findAnyLesson(lessonId);
  if (!lesson) notFound();
  const now = new Date();
  const hidden = await support(lesson.workspaceId, () => hide(lessonId, { actorId: viewer.id, reason }, now));
  if (complaintId) await settle(complaintId, { outcome: 'hidden', reason }, viewer.id, now);
  await tellOwner(lesson.workspaceId, 'lesson', hidden.title, reason, lessonId);
});

// Puts a hidden lesson back as it was.
export const showLesson = platformAction(LessonId, async ({ lessonId }, viewer) => {
  const lesson = await findAnyLesson(lessonId);
  if (!lesson) notFound();
  await support(lesson.workspaceId, () => show(lessonId, { actorId: viewer.id }));
});

// Takes a page off sale. From a report's window it also settles the report.
export const removeListing = platformAction(ListingReason, async ({ listingId, complaintId, reason }, viewer) => {
  const listing = await findAnyListing(listingId);
  if (!listing) notFound();
  const now = new Date();
  const removed = await support(listing.workspaceId, () => remove(listingId, { actorId: viewer.id, reason }, now));
  if (complaintId) await settle(complaintId, { outcome: 'hidden', reason }, viewer.id, now);
  await tellOwner(listing.workspaceId, 'page', removed.title, reason, listingId);
});

// Puts a page back as it stood.
export const restoreListing = platformAction(ListingId, async ({ listingId }, viewer) => {
  const listing = await findAnyListing(listingId);
  if (!listing) notFound();
  await support(listing.workspaceId, () => restore(listingId, { actorId: viewer.id }));
});

// Settles a report by what was done about it: something was taken out of sight (a workspace closed, say), or nothing
// was found wrong. A complaint about a purchase is settled by its answer instead.
export const settleReport = platformAction(SettleReport, async ({ complaintId, done, reason }, viewer) => {
  await db();
  if (await settle(complaintId, { outcome: done, reason }, viewer.id, new Date())) return;
  if (!(await Complaint.exists({ _id: complaintId, kind: { $ne: 'sale' } }))) notFound();
  throw new AppError('CONFLICT', 'This report is settled already.');
});

// An order of a court or the government (§19 Q34), entered by the superadmin who received it: it stands among the
// reports with the three hours the law gives, and names the workspace when the address is one of ours, or a
// workspace's own domain while that is connected.
export const enterOrder = platformAction(EnterOrder, async ({ page, text }, viewer) => {
  if (!viewer.email) throw new AppError('CONFLICT', 'Your account has no e-mail to enter it under.');
  await db();
  const { APP_URL, SITE_DOMAIN } = env();
  // An address as it was written to us, with or without `https://` and a path.
  const host = normalizeHost(URL.canParse(page) ? new URL(page).host : page.split('/')[0]);
  const place = host ? classifyHost(host, new URL(APP_URL).hostname, SITE_DOMAIN) : null;
  const slug = place?.at === 'address' ? place.slug : place?.at === 'own' ? (await ownHost(place.host))?.slug : null;
  const workspace = slug ? await Workspace.findOne({ slug }, { _id: 1 }).lean() : null;
  const receivedAt = new Date();
  const order = await Complaint.create({
    number: `ORD-${codeFromBytes(randomBytes(10))}`,
    kind: 'order',
    name: viewer.name,
    email: viewer.email,
    page,
    text,
    receivedAt,
    resolveBy: resolveBy('order', receivedAt),
    ...(workspace && { workspaceId: workspace._id }),
  });
  return { next: `/platform/complaints?complaint=${order.number}` };
});
