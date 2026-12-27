import 'server-only';
import type { Types } from 'mongoose';
import { accessEnded, activeEnrolment } from '@/lib/auth/access';
import { workspaceUrl } from '@/lib/auth/address';
import { opensAt } from '@/lib/data/checkout';
import { refundStanding } from '@/lib/data/orders';
import { db } from '@/lib/db';
import type { RefundRefusal } from '@/lib/domain/store';
import { Invoice } from '@/lib/models/invoice';
import { Listing } from '@/lib/models/listing';
import { Order } from '@/lib/models/order';
import { Review } from '@/lib/models/review';
import { Workspace } from '@/lib/models/workspace';
import type { OrderStatus, ReviewStatus, SaleItem } from '@/lib/schemas/store';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// M21 (STO-09, STO-11): a learner's own orders, in every workspace. Whatever is read here is filtered by the account
// that paid, or that learns from it, so an order number of someone else's finds nothing; what is then written is
// written inside the order's own workspace.

const DAY_MS = 86_400_000;

// The order of this number that this account paid for.
export async function findMyOrder(buyerId: string, ref: string): Promise<{ id: string; workspaceId: string } | null> {
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref, buyerId }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}

// How many refunds this account asked for and got in the last 90 days, anywhere.
export async function refundsLately(buyerId: string, now: Date): Promise<number> {
  await db();
  return acrossWorkspaces(() =>
    Order.countDocuments({
      buyerId,
      status: { $in: ['refunding', 'refunded'] },
      'refund.by': 'buyer',
      'refund.requestedAt': { $gt: new Date(now.getTime() - 90 * DAY_MS) },
    }),
  );
}

// The order of this number by which this account learns: its own purchase, or one made for it (STO-22). A review is
// the learner's, as the course is.
export async function findOrderLearntBy(
  learnerId: string,
  ref: string,
): Promise<{ id: string; workspaceId: string } | null> {
  await db();
  const order = await acrossWorkspaces(() => Order.findOne({ ref, learnerId }, { workspaceId: 1 }).lean());
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}

export const PURCHASES_PAGE = 10;
// How a purchase stands for whoever paid: still to be paid for, paid and being given, theirs, or on its way back.
export type PurchaseStatus = 'pending' | 'confirming' | 'paid' | 'refunding' | 'refunded';
const SHOWN: Partial<Record<OrderStatus, PurchaseStatus>> = {
  created: 'pending',
  paid: 'confirming',
  fulfilled: 'paid',
  refunding: 'refunding',
  refunded: 'refunded',
};

export type PurchaseRow = {
  ref: string;
  title: string;
  workspace: string;
  paidAt: Date | null;
  amount: number;
  status: PurchaseStatus;
};

// Everything this account paid for or is paying for, newest first: in every workspace, or, for a learner on one
// workspace's address, what was bought there (`within`). A try that was given up is not a purchase.
export async function listMyPurchases(
  buyerId: string,
  page: number,
  within?: string,
): Promise<{ rows: PurchaseRow[]; total: number }> {
  await db();
  const mine = { buyerId, status: { $ne: 'failed' as const } };
  const read = async () => {
    const [orders, total] = await Promise.all([
      Order.find(mine, { ref: 1, title: 1, workspaceId: 1, paidAt: 1, amount: 1, status: 1 })
        .sort({ _id: -1 })
        .skip((Math.max(page, 1) - 1) * PURCHASES_PAGE)
        .limit(PURCHASES_PAGE)
        .lean(),
      Order.countDocuments(mine),
    ]);
    const workspaces = await Workspace.find(
      { _id: { $in: orders.map((order) => order.workspaceId) } },
      { name: 1 },
    ).lean();
    const names = new Map(workspaces.map((workspace) => [String(workspace._id), workspace.name]));
    return {
      total,
      rows: orders.map((order) => ({
        ref: order.ref,
        title: order.title,
        workspace: names.get(String(order.workspaceId)) ?? '',
        paidAt: order.paidAt ?? null,
        amount: order.amount,
        status: SHOWN[order.status] ?? 'pending',
      })),
    };
  };
  return within ? withWorkspace(within, read) : acrossWorkspaces(read);
}

export type MyReview = { rating: number; text: string; status: ReviewStatus };

// The account's review of what an order gave it, as its own pages show it. One the superadmin hid stays, and is not
// written again; one that left with the refund of an earlier purchase is not shown, since the next is written afresh.
async function reviewOf(
  order: { _id: Types.ObjectId; listingId: Types.ObjectId },
  userId: string,
): Promise<MyReview | null> {
  const review = await Review.findOne(
    { listingId: order.listingId, userId },
    { rating: 1, text: 1, status: 1, orderId: 1 },
  ).lean();
  if (!review || (review.status === 'hidden' && !review.orderId.equals(order._id))) return null;
  return { rating: review.rating, text: review.text, status: review.status };
}

export type Purchase = PurchaseRow & {
  item: SaleItem;
  // Where what was bought opens, at its workspace's address.
  opens: string;
  method: string | null;
  price: number;
  discount: number;
  coupon: string | null;
  gst: number;
  listingId: string;
  // The tax invoice and, after a refund, its credit note: each with its number and its file once drawn.
  invoice: { number: string; key: string | null } | null;
  creditNote: { number: string; key: string | null } | null;
  // While it is theirs: until when a refund may be asked for, and why not if it may not. Null otherwise.
  refund: { until: Date; days: number; refusal: RefundRefusal | null; asked: boolean } | null;
  refundedAt: Date | null;
  // Whether this account is the one that learns from it, and so the one that rates it; with its review, if written.
  learns: boolean;
  review: MyReview | null;
};

// One purchase of this account, for its panel. Null for an order number that is not theirs, or, on one workspace's
// address (`within`), not of that workspace.
export async function getMyPurchase(
  buyerId: string,
  ref: string,
  now: Date,
  within?: string,
): Promise<Purchase | null> {
  const found = await findMyOrder(buyerId, ref);
  if (!found || (within && found.workspaceId !== within)) return null;
  return withWorkspace(found.workspaceId, async () => {
    const [order, workspace] = await Promise.all([
      Order.findById(found.id).lean(),
      Workspace.findById(found.workspaceId, { name: 1, slug: 1 }).lean(),
    ]);
    const status = order && SHOWN[order.status];
    if (!order || !workspace || !status) return null;
    const [documents, review, standing] = await Promise.all([
      Invoice.find({ orderId: order._id, buyerId }, { kind: 1, number: 1, fileKey: 1 }).lean(),
      reviewOf(order, buyerId),
      order.status === 'fulfilled' && order.paidAt && order.amount > 0
        ? refundStanding({ ...order, paidAt: order.paidAt }, now)
        : null,
    ]);
    const document = (kind: 'invoice' | 'credit_note') => {
      const one = documents.find((doc) => doc.kind === kind);
      return one ? { number: one.number, key: one.fileKey ?? null } : null;
    };
    return {
      ref: order.ref,
      title: order.title,
      workspace: workspace.name,
      paidAt: order.paidAt ?? null,
      amount: order.amount,
      status,
      item: order.item,
      opens: workspaceUrl(
        workspace.slug,
        opensAt({
          item: order.item,
          itemId: String(order.itemId),
          offeringId: order.offeringId ? String(order.offeringId) : null,
        }),
      ),
      method: order.gateway?.method ?? null,
      price: order.price,
      discount: order.discount,
      coupon: order.coupon?.code ?? null,
      gst: order.gst,
      listingId: String(order.listingId),
      invoice: document('invoice'),
      creditNote: document('credit_note'),
      refund: standing && { ...standing, asked: Boolean(order.refund) },
      refundedAt: order.refund?.processedAt ?? null,
      learns: String(order.learnerId) === buyerId,
      review,
    };
  });
}

// What a learner's own page of a course adds: the day it was finished, the certificate's file once made, when the
// access they paid for ran out and where to buy it again while it is on sale, and, where an order gave them the
// course, its number with their rating if they wrote one. Read inside the course's workspace, for an account its
// caller has found to be the viewer's; the enrolment is the one the access check has read.
export async function getMyCourseExtras(
  userId: string,
  offeringId: string,
): Promise<{
  completedAt: Date | null;
  certificate: string | null;
  ended: Date | null;
  // The path of the page that sells the course, on this workspace's address.
  again: string | null;
  rating: { ref: string; review: MyReview | null } | null;
}> {
  await db();
  const [enrolment, ended] = await Promise.all([activeEnrolment(userId, offeringId), accessEnded(userId, offeringId)]);
  const order = enrolment?.orderId
    ? await Order.findOne(
        { _id: enrolment.orderId, learnerId: userId, status: 'fulfilled' },
        { ref: 1, listingId: 1 },
      ).lean()
    : null;
  // Access for a time comes only from an order, whose page may still be on sale.
  const [onSale, review] = await Promise.all([
    order && ended
      ? Listing.findOne({ _id: order.listingId, status: 'published', workspaceActive: true }, { slug: 1 }).lean()
      : null,
    order ? reviewOf(order, userId) : null,
  ]);
  return {
    completedAt: enrolment?.completedAt ?? null,
    certificate: enrolment?.certificate?.fileKey ?? null,
    ended,
    again: onSale ? `/c/${onSale.slug}` : null,
    rating: order && { ref: order.ref, review },
  };
}
