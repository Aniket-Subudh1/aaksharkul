'use server';

import { notFound } from 'next/navigation';
import { platformAction } from '@/lib/action';
import { findAnyReview } from '@/lib/data/platform-store';
import { moderateReview } from '@/lib/data/ratings';
import { ReviewReason, ReviewRef } from '@/lib/schemas/store';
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
