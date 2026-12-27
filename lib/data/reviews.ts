import 'server-only';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { sellableFor } from '@/lib/data/listings';
import { db } from '@/lib/db';
import { Listing } from '@/lib/models/listing';
import { Review } from '@/lib/models/review';
import { REVIEW_STATUSES, type ReviewStatus, type SaleItem } from '@/lib/schemas/store';

// M21 (STO-11): the reviews of a page as two people read them who are not the public: whoever sells it, and whoever
// wrote one. The public's reads are in `lib/data/store-public.ts`; the writes in `lib/data/ratings.ts`.

export const SELLING_REVIEWS_PAGE = 10;

export type SellingReview = {
  id: string;
  name: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  postedAt: Date;
  reports: number;
};

// Every review of the page that sells this course, test or series, with how each stands, so one held for a look or
// hidden by the platform is no surprise to whoever sells it. Newest first, ten a page.
export async function listReviewsForSelling(
  ref: { item: SaleItem; id: string },
  page: number,
): Promise<{ rows: SellingReview[]; total: number }> {
  await requireViewer('member');
  await requireModule('store');
  const thing = await sellableFor(await requireViewer('store.manage'), ref);
  await db();
  const listing = await Listing.findOne({ itemId: thing.itemId }, { _id: 1 }).lean();
  if (!listing) return { rows: [], total: 0 };
  // Every status by name, so the page's own index gives the newest first without sorting them all.
  const all = { listingId: listing._id, status: { $in: [...REVIEW_STATUSES] } };
  const [reviews, total] = await Promise.all([
    Review.find(all, { name: 1, rating: 1, text: 1, status: 1, postedAt: 1, reports: 1 })
      .sort({ postedAt: -1 })
      .skip((Math.max(page, 1) - 1) * SELLING_REVIEWS_PAGE)
      .limit(SELLING_REVIEWS_PAGE)
      .lean(),
    Review.countDocuments(all),
  ]);
  return {
    total,
    rows: reviews.map((review) => ({
      id: String(review._id),
      name: review.name,
      rating: review.rating,
      text: review.text,
      status: review.status,
      postedAt: review.postedAt,
      reports: review.reports,
    })),
  };
}

export type MyReview = { rating: number; text: string; status: ReviewStatus };

// This account's own review of a page, however it stands, for the page that offers to write or change it. Read inside
// the page's workspace, for an account its caller has already found to be the viewer's.
export async function getMyReview(userId: string, listingId: string): Promise<MyReview | null> {
  await db();
  const review = await Review.findOne({ listingId, userId }, { rating: 1, text: 1, status: 1 }).lean();
  return review && { rating: review.rating, text: review.text, status: review.status };
}
