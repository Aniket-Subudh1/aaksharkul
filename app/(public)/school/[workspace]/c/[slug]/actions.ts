'use server';

import { action, publicAction } from '@/lib/action';
import { reportReview as report } from '@/lib/data/ratings';
import { listCourseReviews } from '@/lib/data/store-public';
import { AppError } from '@/lib/errors';
import { clientIp, limit } from '@/lib/rate-limit';
import { ReportReview, ReviewsPage } from '@/lib/schemas/store';

// M21 (STO-11): what anyone signed in at a workspace may do on the page that sells a course there.

const HOUR = 60 * 60_000;

// Says a review is wrong, and why. It stays where it is; the platform looks at what is reported.
export const reportReview = action({ input: ReportReview, can: 'member' }, async ({ reviewId, ...why }, viewer) => {
  await limit('review-report', viewer.id, 10, HOUR);
  await report(reviewId, why);
});

// One page of the reviews of a page on sale, as they are now, for the panel that lists them all. Anyone's to read.
export const moreReviews = publicAction(ReviewsPage, async ({ listingId, page }) => {
  await limit('reviews-ip', await clientIp(), 120, 15 * 60_000);
  const found = await listCourseReviews(listingId, page);
  if (!found) throw new AppError('NOT_FOUND', 'This page is no longer on sale.');
  return found;
});
