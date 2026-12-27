import 'server-only';
import { requirePlatform } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { payoutStanding, workspacesDue } from '@/lib/data/payouts';
import { Order } from '@/lib/models/order';
import { Listing } from '@/lib/models/listing';
import { Payout } from '@/lib/models/payout';
import { Review } from '@/lib/models/review';
import { Workspace } from '@/lib/models/workspace';
import type { PayoutStatus, ReviewReport, ReviewStatus } from '@/lib/schemas/store';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M21: what the superadmin's console reads of selling, across workspaces. Every function starts with
// `requirePlatform`.

// The order of this number, in whatever workspace it is.
export async function findAnyOrder(ref: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}

// The payout of this id, in whatever workspace it is.
export async function findAnyPayout(payoutId: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const payout = await acrossWorkspaces(() => Payout.findById(payoutId, { workspaceId: 1 }).lean());
  return payout && { id: String(payout._id), workspaceId: String(payout.workspaceId) };
}

// A run's file for the bank is a file some payout of that run names: nothing else is served as one.
export async function isPayoutFile(key: string): Promise<boolean> {
  await requirePlatform();
  await db();
  return (await acrossWorkspaces(() => Payout.exists({ fileKey: key }))) !== null;
}

export type Readiness = { ready: number; amount: number; held: number; noAccount: number };

// J8 step 1: what a run would do now. How many workspaces would be paid and how much in all, how many wait out the
// hold on a changed bank account, and how many have given none. At most 500 workspaces are looked at.
export async function payoutReadiness(now: Date): Promise<Readiness> {
  await requirePlatform();
  const out: Readiness = { ready: 0, amount: 0, held: 0, noAccount: 0 };
  for (const workspaceId of (await workspacesDue(now)).slice(0, 500)) {
    const { due, block } = await withWorkspace(workspaceId, () => payoutStanding(now));
    if (block === null) {
      out.ready += 1;
      out.amount += due;
    } else if (block === 'held') out.held += 1;
    else if (block === 'no_account') out.noAccount += 1;
  }
  return out;
}

export const BATCH_PAGE = 25;
export type BatchRow = {
  id: string;
  workspace: { id: string; name: string };
  gross: number;
  tds: number;
  net: number;
  last4: string;
  status: PayoutStatus;
  bankRef: string | null;
  fileKey: string | null;
};

// The runs there have been, the newest first: their days.
export async function listBatches(): Promise<string[]> {
  await requirePlatform();
  await db();
  const batches = await acrossWorkspaces(() => Payout.distinct('batch'));
  return batches.sort().reverse().slice(0, 52);
}

// One run's payouts, with whose each is.
export async function listBatch(batch: string, page: number): Promise<{ rows: BatchRow[]; total: number }> {
  await requirePlatform();
  await db();
  const [payouts, total] = await acrossWorkspaces(() =>
    Promise.all([
      Payout.find({ batch })
        .select('workspaceId gross tds net status bankRef fileKey account.last4')
        .sort({ _id: 1 })
        .skip((Math.max(page, 1) - 1) * BATCH_PAGE)
        .limit(BATCH_PAGE)
        .lean(),
      Payout.countDocuments({ batch }),
    ]),
  );
  const workspaces = await Workspace.find({ _id: { $in: payouts.map((p) => p.workspaceId) } }, { name: 1 }).lean();
  const names = new Map(workspaces.map((workspace) => [String(workspace._id), workspace.name]));
  return {
    total,
    rows: payouts.map((payout) => ({
      id: String(payout._id),
      workspace: { id: String(payout.workspaceId), name: names.get(String(payout.workspaceId)) ?? '' },
      gross: payout.gross,
      tds: payout.tds,
      net: payout.net,
      last4: payout.account.last4,
      status: payout.status,
      bankRef: payout.bankRef ?? null,
      fileKey: payout.fileKey ?? null,
    })),
  };
}

// The review of this id, in whatever workspace it is.
export async function findAnyReview(reviewId: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const review = await acrossWorkspaces(() => Review.findById(reviewId, { workspaceId: 1 }).lean());
  return review && { id: String(review._id), workspaceId: String(review.workspaceId) };
}

export const MODERATION_PAGE = 10;
export type ReviewToModerate = {
  id: string;
  name: string;
  rating: number;
  text: string;
  status: ReviewStatus;
  postedAt: Date;
  reports: number;
  reasons: { reason: ReviewReport; details: string }[];
  page: { title: string; workspace: string };
};

// The reviews that wait for the superadmin: held for a look, or reported. The most reported first, then the newest,
// ten a page.
export async function listReviewsToModerate(page: number): Promise<{ rows: ReviewToModerate[]; total: number }> {
  await requirePlatform();
  await db();
  const waiting = { $or: [{ status: 'held' as const }, { status: 'published' as const, reports: { $gt: 0 } }] };
  return acrossWorkspaces(async () => {
    const [reviews, total] = await Promise.all([
      Review.find(waiting)
        .sort({ reports: -1, _id: -1 })
        .skip((Math.max(page, 1) - 1) * MODERATION_PAGE)
        .limit(MODERATION_PAGE)
        .lean(),
      Review.countDocuments(waiting),
    ]);
    const [listings, workspaces] = await Promise.all([
      Listing.find({ _id: { $in: reviews.map((r) => r.listingId) } }, { title: 1 }).lean(),
      Workspace.find({ _id: { $in: reviews.map((r) => r.workspaceId) } }, { name: 1 }).lean(),
    ]);
    const titles = new Map(listings.map((listing) => [String(listing._id), listing.title]));
    const names = new Map(workspaces.map((workspace) => [String(workspace._id), workspace.name]));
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
        reasons: review.reportReasons.map(({ reason, details }) => ({ reason, details })),
        page: {
          title: titles.get(String(review.listingId)) ?? '',
          workspace: names.get(String(review.workspaceId)) ?? '',
        },
      })),
    };
  });
}
