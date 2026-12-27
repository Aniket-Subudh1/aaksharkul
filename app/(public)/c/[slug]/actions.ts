'use server';

import { action } from '@/lib/action';
import { reportReview as report } from '@/lib/data/ratings';
import { limit } from '@/lib/rate-limit';
import { ReportReview } from '@/lib/schemas/store';

// M21 (STO-11): what anyone signed in at a workspace may do on the page that sells a course there.

const HOUR = 60 * 60_000;

// Says a review is wrong, and why. It stays where it is; the platform looks at what is reported.
export const reportReview = action({ input: ReportReview, can: 'member' }, async ({ reviewId, ...why }, viewer) => {
  await limit('review-report', viewer.id, 10, HOUR);
  await report(reviewId, why);
});
