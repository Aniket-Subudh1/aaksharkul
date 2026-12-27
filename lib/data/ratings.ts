import 'server-only';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import { db } from '@/lib/db';
import { grantsOf } from '@/lib/domain/permissions';
import { needsCheck, ratingShift } from '@/lib/domain/store';
import { AppError } from '@/lib/errors';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { Review } from '@/lib/models/review';
import { Role } from '@/lib/models/role';
import type { ReviewReport, ReviewStatus } from '@/lib/schemas/store';
import { workspaceInScope } from '@/lib/tenancy';

// M21 (STO-11): the writes of a review, and the rating of the page it is of. A page's rating is the sum and the count
// of its published reviews, changed only here, by one update in the transaction that changes the review, so the two
// never part. Every function runs inside the review's workspace.

type Rated = { status: ReviewStatus; rating: number } | null;

// Adds a change of one review to its page's rating, and works the mean out again from the new sum and count.
async function shiftRating(
  listingId: Types.ObjectId,
  before: Rated,
  after: Rated,
  session: ClientSession,
): Promise<void> {
  const { sum, count } = ratingShift(before, after);
  if (sum === 0 && count === 0) return;
  await Listing.updateOne(
    { _id: listingId },
    [
      {
        $set: {
          ratingSum: { $max: [0, { $add: ['$ratingSum', sum] }] },
          ratingCount: { $max: [0, { $add: ['$ratingCount', count] }] },
        },
      },
      {
        $set: {
          ratingAvg: { $cond: [{ $gt: ['$ratingCount', 0] }, { $divide: ['$ratingSum', '$ratingCount'] }, 0] },
        },
      },
    ],
    { updatePipeline: true, session },
  );
}

async function expire(listingId: string): Promise<void> {
  await expireTags([
    cacheTags.listing(listingId),
    cacheTags.storeWorkspace(await workspaceInScope()),
    cacheTags.market(),
  ]);
}

// Whether this account sells the thing: it teaches or assists in the course's run, or may manage selling here. Such a
// person does not review it, whichever door they came in by. `account` is the account itself, never a viewer's
// staff id: on a workspace's address that id is nobody's, and this is asked of the person.
async function sells(account: string, offeringId: Types.ObjectId | null | undefined): Promise<boolean> {
  const [teaches, member] = await Promise.all([
    offeringId ? Offering.exists({ _id: offeringId, $or: [{ facultyIds: account }, { assistantIds: account }] }) : null,
    Membership.findOne({ userId: account }, { roleIds: 1 }).lean(),
  ]);
  if (teaches) return true;
  const roles = member ? await Role.find({ _id: { $in: member.roleIds } }, { preset: 1, permissions: 1 }).lean() : [];
  return grantsOf(roles).has('store.manage');
}

// A learner's rating and review of what was bought for them to learn from: one a person a page, written again when
// they change it. It needs an order by which they learn, given and not refunded. Words that carry a web address, an
// e-mail or a phone number are held until the superadmin has looked. A review the superadmin hid stays hidden; one
// that went with a refund is written afresh by whoever bought the thing again.
export async function saveReview(
  order: { id: string },
  account: { id: string; name: string },
  input: { rating: number; text: string },
  now: Date,
): Promise<{ status: ReviewStatus }> {
  await db();
  const bought = await Order.findOne(
    { _id: order.id, learnerId: account.id, status: 'fulfilled' },
    { listingId: 1, offeringId: 1 },
  ).lean();
  if (!bought || (await sells(account.id, bought.offeringId))) {
    throw new AppError('FORBIDDEN', 'Only learners who bought the course can review it.');
  }
  const status: ReviewStatus = needsCheck(input.text) ? 'held' : 'published';
  const written = { rating: input.rating, text: input.text, status };
  await mongoose.connection.transaction(async (session) => {
    const key = { listingId: bought.listingId, userId: account.id };
    const before = await Review.findOne(key, { status: 1, rating: 1, orderId: 1 }).session(session).lean();
    const samePurchase = before?.orderId.equals(bought._id) ?? false;
    if (before?.status === 'hidden' && samePurchase) {
      throw new AppError('CONFLICT', 'This review was hidden. Write to us if that is not right.');
    }
    await Review.updateOne(
      key,
      samePurchase
        ? { $set: { ...written, editedAt: now } }
        : {
            $set: { ...written, orderId: bought._id, name: account.name, postedAt: now, reports: 0, reportReasons: [] },
            $unset: { hidden: '', editedAt: '' },
          },
      { upsert: true, session },
    );
    await shiftRating(bought.listingId, before, written, session);
  });
  await expire(String(bought.listingId));
  return { status };
}

// A review someone finds wrong. It stays in sight; the count and the last five reasons bring it before the superadmin.
export async function reportReview(reviewId: string, report: { reason: ReviewReport; details: string }): Promise<void> {
  await db();
  const reported = await Review.updateOne(
    { _id: reviewId, status: 'published' },
    { $inc: { reports: 1 }, $push: { reportReasons: { $each: [report], $slice: -5 } } },
  );
  if (reported.matchedCount === 0) throw new AppError('NOT_FOUND', 'This review is no longer there.');
}

const MODERATED = {
  hide: { from: ['published', 'held'], to: 'hidden', action: 'review.hidden' },
  publish: { from: ['held'], to: 'published', action: 'review.published' },
  restore: { from: ['hidden'], to: 'published', action: 'review.restored' },
} as const;

// The superadmin's word on a review: hidden with a reason, published after a look, or put back.
export async function moderateReview(
  reviewId: string,
  what: keyof typeof MODERATED,
  by: { actorId: string; reason?: string },
  now: Date,
): Promise<void> {
  await db();
  const { from, to, action } = MODERATED[what];
  const listingId = await mongoose.connection.transaction(async (session) => {
    const before = await Review.findOneAndUpdate(
      { _id: reviewId, status: { $in: from } },
      to === 'hidden'
        ? { $set: { status: to, hidden: { reason: by.reason ?? '', at: now, by: by.actorId } } }
        : { $set: { status: to }, $unset: { hidden: '' } },
      { session, projection: { status: 1, rating: 1, listingId: 1, orderId: 1 } },
    ).lean();
    if (!before) return null;
    // Whoever was given their money back does not speak for the course again, whoever hid the review first.
    if (what === 'restore' && !(await Order.exists({ _id: before.orderId, status: 'fulfilled' }).session(session))) {
      throw new AppError('CONFLICT', 'Its buyer was refunded, so this review stays hidden.');
    }
    await shiftRating(before.listingId, before, { status: to, rating: before.rating }, session);
    await writeAudit(
      {
        actorId: by.actorId,
        action,
        entity: 'review',
        entityId: reviewId,
        ...(by.reason && { reason: by.reason }),
        before: { status: before.status },
        after: { status: to },
      },
      session,
    );
    return String(before.listingId);
  });
  if (!listingId) throw new AppError('CONFLICT', 'This review has changed meanwhile. Open it again.');
  await expire(listingId);
}

// A refund takes the buyer's review with it: someone who was given their money back no longer speaks for the course.
// Inside the refund's own transaction.
export async function hideReviewOf(orderId: Types.ObjectId, now: Date, session: ClientSession): Promise<void> {
  const before = await Review.findOneAndUpdate(
    { orderId, status: { $in: MODERATED.hide.from } },
    { $set: { status: 'hidden', hidden: { reason: 'Refunded', at: now } } },
    { session, projection: { status: 1, rating: 1, listingId: 1 } },
  ).lean();
  if (before) await shiftRating(before.listingId, before, { status: 'hidden', rating: before.rating }, session);
}
