import 'server-only';
import { requirePlatform } from '@/lib/auth/session';
import { db } from '@/lib/db';
import { payoutStanding, workspacesDue } from '@/lib/data/payouts';
import { marginOf, payoutReference, salesFigures, sumPayouts } from '@/lib/domain/store';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { Complaint } from '@/lib/models/complaint';
import { Earning } from '@/lib/models/earning';
import { Invoice } from '@/lib/models/invoice';
import { Lesson } from '@/lib/models/lesson';
import { Order } from '@/lib/models/order';
import { Listing } from '@/lib/models/listing';
import { Payout } from '@/lib/models/payout';
import { Review } from '@/lib/models/review';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { payoutRun } from '@/lib/queue';
import {
  ORDER_PROBLEMS,
  orderRef,
  type ComplaintKind,
  type OrderStatus,
  type PayoutStatus,
  type Refunder,
  type ReviewReport,
  type ReviewStatus,
  type SaleItem,
  type SaleSource,
} from '@/lib/schemas/store';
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

export type OrderProblem = (typeof ORDER_PROBLEMS)[number];
export const ORDERS_PAGE = 10;
export type OrderShow = 'attention' | 'requests' | 'all';
export type AnyOrderRow = {
  ref: string;
  at: Date;
  buyer: { name: string; email: string };
  workspace: { id: string; name: string };
  amount: number;
  status: OrderStatus;
  problem: OrderProblem | null;
  // A refund the learner asked for that waits for a person.
  asked: boolean;
};

const WAITING = { status: 'fulfilled' as const, 'refund.requestedAt': { $exists: true } };
const PROBLEM = { problem: { $in: [...ORDER_PROBLEMS] } };

async function workspaceNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const workspaces = await Workspace.find({ _id: { $in: ids } }, { name: 1 }).lean();
  return new Map(workspaces.map((workspace) => [String(workspace._id), workspace.name]));
}

// The orders of every workspace, ten a page. Typed in the box: an order number, or the e-mail of the account that
// paid, exact; then every order of it is shown, however it stands. Otherwise what needs a person (newest first), the
// refunds learners asked for that wait (the longest wait first), or everything (newest first).
export async function listAllOrders(filter: {
  q?: string;
  show: OrderShow;
  page: number;
}): Promise<{ rows: AnyOrderRow[]; total: number }> {
  await requirePlatform();
  await db();
  const q = filter.q?.trim() ?? '';
  const ref = orderRef.safeParse(q);
  const buyer = q && !ref.success ? await User.findOne({ email: q }, { _id: 1 }).lean() : null;
  if (q && !ref.success && !buyer) return { rows: [], total: 0 };
  const match = ref.success
    ? { ref: ref.data }
    : buyer
      ? { buyerId: buyer._id }
      : filter.show === 'attention'
        ? PROBLEM
        : filter.show === 'requests'
          ? WAITING
          : {};
  const oldestFirst = !q && filter.show === 'requests';
  return acrossWorkspaces(async () => {
    const [orders, total] = await Promise.all([
      Order.find(match, {
        ref: 1,
        createdAt: 1,
        buyer: 1,
        workspaceId: 1,
        amount: 1,
        status: 1,
        problem: 1,
        refund: 1,
      })
        .sort(oldestFirst ? { 'refund.requestedAt': 1 } : { _id: -1 })
        .skip((Math.max(filter.page, 1) - 1) * ORDERS_PAGE)
        .limit(ORDERS_PAGE)
        .lean(),
      q || filter.show !== 'all' ? Order.countDocuments(match) : Order.estimatedDocumentCount(),
    ]);
    const names = await workspaceNames(orders.map((order) => order.workspaceId));
    return {
      total,
      rows: orders.map((order) => ({
        ref: order.ref,
        at: order.createdAt,
        buyer: { name: order.buyer.name, email: order.buyer.email },
        workspace: { id: String(order.workspaceId), name: names.get(String(order.workspaceId)) ?? '' },
        amount: order.amount,
        status: order.status,
        problem: order.problem ?? null,
        asked: order.status === 'fulfilled' && Boolean(order.refund),
      })),
    };
  });
}

export type AnyOrder = AnyOrderRow & {
  title: string;
  item: SaleItem;
  workspace: { id: string; name: string; slug: string };
  state: string;
  // Bought for someone else to learn from.
  gift: boolean;
  source: SaleSource;
  coupon: { code: string; percent: number } | null;
  price: number;
  discount: number;
  gst: number;
  feeBps: number;
  fee: number;
  share: number;
  gateway: { orderId: string | null; paymentId: string | null; method: string | null; fee: number } | null;
  // What the platform keeps of it, its fee less the gateway's charge: null until it is paid for.
  margin: number | null;
  paidAt: Date | null;
  fulfilledAt: Date | null;
  failedAt: Date | null;
  refund: {
    requestedAt: Date;
    by: Refunder;
    reason: string | null;
    processedAt: Date | null;
    error: string | null;
  } | null;
  invoice: string | null;
  creditNote: string | null;
};

// Every fact of one order, for its window.
export async function getAnyOrder(ref: string): Promise<AnyOrder | null> {
  const found = await findAnyOrder(ref);
  if (!found) return null;
  const [order, workspace, documents] = await Promise.all([
    withWorkspace(found.workspaceId, () => Order.findById(found.id).lean()),
    Workspace.findById(found.workspaceId, { name: 1, slug: 1 }).lean(),
    Invoice.find({ orderId: found.id }, { kind: 1, number: 1 }).lean(),
  ]);
  if (!order || !workspace) return null;
  const numberOf = (kind: 'invoice' | 'credit_note') => documents.find((doc) => doc.kind === kind)?.number ?? null;
  return {
    ref: order.ref,
    at: order.createdAt,
    buyer: { name: order.buyer.name, email: order.buyer.email },
    state: order.buyer.state,
    workspace: { id: found.workspaceId, name: workspace.name, slug: workspace.slug },
    amount: order.amount,
    status: order.status,
    problem: order.problem ?? null,
    asked: order.status === 'fulfilled' && Boolean(order.refund),
    title: order.title,
    item: order.item,
    gift: !order.learnerId.equals(order.buyerId),
    source: order.source,
    coupon: order.coupon ? { code: order.coupon.code, percent: order.coupon.percent } : null,
    price: order.price,
    discount: order.discount,
    gst: order.gst,
    feeBps: order.feeBps,
    fee: order.fee,
    share: order.share,
    gateway: order.gateway
      ? {
          orderId: order.gateway.orderId ?? null,
          paymentId: order.gateway.paymentId ?? null,
          method: order.gateway.method ?? null,
          fee: order.gateway.fee ?? 0,
        }
      : null,
    margin: order.paidAt ? marginOf({ fee: order.fee, gatewayFee: order.gateway?.fee ?? 0 }) : null,
    paidAt: order.paidAt ?? null,
    fulfilledAt: order.fulfilledAt ?? null,
    failedAt: order.failedAt ?? null,
    refund: order.refund
      ? {
          requestedAt: order.refund.requestedAt,
          by: order.refund.by,
          reason: order.refund.reason ?? null,
          processedAt: order.refund.processedAt ?? null,
          error: order.refund.error ?? null,
        }
      : null,
    invoice: numberOf('invoice'),
    creditNote: numberOf('credit_note'),
  };
}

const DAY_MS = 86_400_000;
const SALES_DAYS = 30;

export type OrderFigures = ReturnType<typeof salesFigures> & {
  // Orders with a problem, by which: the amount paid differs, the course was full or had ended, the refund failed.
  attention: Record<OrderProblem, number>;
  // Refunds learners asked for that wait for a person, and since when the first of them waits.
  requests: { total: number; oldest: Date | null };
};

// The figures above the orders (M21 Q37): what was sold on each of the last thirty days and today, where this month's
// sales came from and the platform's margin of them, and what waits for a person. The sums are of paid orders that
// still stand (not refunded, not free), grouped by the database from one index into at most 93 rows.
export async function getOrderFigures(now: Date): Promise<OrderFigures> {
  await requirePlatform();
  await db();
  const today = istDayKey(now);
  const first = Math.min(
    istDateToDate(today).getTime() - (SALES_DAYS - 1) * DAY_MS,
    istDateToDate(`${today.slice(0, 7)}-01`).getTime(),
  );
  const [sums, problems, waiting, oldest] = await acrossWorkspaces(() =>
    Promise.all([
      Order.aggregate<{
        _id: { day: string; source: SaleSource };
        orders: number;
        amount: number;
        fee: number;
        gatewayFee: number;
      }>([
        {
          $match: {
            paidAt: { $gte: new Date(first), $lte: now },
            status: { $in: ['paid', 'fulfilled'] },
            amount: { $gt: 0 },
          },
        },
        {
          $group: {
            _id: {
              day: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } },
              source: '$source',
            },
            orders: { $sum: 1 },
            amount: { $sum: '$amount' },
            fee: { $sum: '$fee' },
            gatewayFee: { $sum: { $ifNull: ['$gateway.fee', 0] } },
          },
        },
      ]),
      Order.aggregate<{ _id: OrderProblem; orders: number }>([
        { $match: PROBLEM },
        { $group: { _id: '$problem', orders: { $sum: 1 } } },
      ]),
      Order.countDocuments(WAITING),
      Order.findOne(WAITING, { refund: 1 }).sort({ 'refund.requestedAt': 1 }).lean(),
    ]),
  );
  const count = (problem: OrderProblem) => problems.find((sum) => sum._id === problem)?.orders ?? 0;
  return {
    ...salesFigures(
      sums.map(({ _id, ...sum }) => ({ ..._id, ...sum })),
      now,
      SALES_DAYS,
    ),
    attention: { amount: count('amount'), full: count('full'), ended: count('ended'), refund: count('refund') },
    requests: { total: waiting, oldest: oldest?.refund?.requestedAt ?? null },
  };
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

export const BATCH_PAGE = 10;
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

export type BatchTotals = ReturnType<typeof sumPayouts> & {
  fileKey: string | null;
  // Still being prepared by the worker, or its last try failed.
  run: 'running' | 'failed' | null;
};

// One run in sum: how many payouts, what they hold and send, how many are marked, its file for the bank, and whether
// the worker is still at it.
export async function batchTotals(batch: string): Promise<BatchTotals> {
  await requirePlatform();
  await db();
  const [sums, run] = await Promise.all([
    acrossWorkspaces(() =>
      Payout.aggregate<{
        _id: PayoutStatus;
        payouts: number;
        gross: number;
        tds: number;
        net: number;
        fileKey: string | null;
      }>([
        { $match: { batch } },
        {
          $group: {
            _id: '$status',
            payouts: { $sum: 1 },
            gross: { $sum: '$gross' },
            tds: { $sum: '$tds' },
            net: { $sum: '$net' },
            fileKey: { $max: '$fileKey' },
          },
        },
      ]),
    ),
    payoutRun(batch),
  ]);
  return {
    ...sumPayouts(sums.map(({ _id, ...sum }) => ({ status: _id, ...sum }))),
    fileKey: sums.find((sum) => sum.fileKey)?.fileKey ?? null,
    run,
  };
}

export type AnyPayout = BatchRow & {
  batch: string;
  holder: string;
  ifsc: string;
  // What the bank's statement shows beside it.
  reference: string;
  sales: number;
  paidOn: Date | null;
  failure: string | null;
};

// One payout, for its window: whose, to which account, and what it is made of.
export async function getAnyPayout(payoutId: string): Promise<AnyPayout | null> {
  const found = await findAnyPayout(payoutId);
  if (!found) return null;
  const [payout, sales, workspace] = await Promise.all([
    withWorkspace(found.workspaceId, () =>
      Payout.findById(found.id)
        .select('batch gross tds net status bankRef paidOn failure fileKey account.holder account.last4 account.ifsc')
        .lean(),
    ),
    withWorkspace(found.workspaceId, () => Earning.countDocuments({ payoutId: found.id, kind: 'sale' })),
    Workspace.findById(found.workspaceId, { name: 1 }).lean(),
  ]);
  if (!payout) return null;
  return {
    id: found.id,
    workspace: { id: found.workspaceId, name: workspace?.name ?? '' },
    batch: payout.batch,
    gross: payout.gross,
    tds: payout.tds,
    net: payout.net,
    last4: payout.account.last4,
    holder: payout.account.holder,
    ifsc: payout.account.ifsc,
    status: payout.status,
    bankRef: payout.bankRef ?? null,
    fileKey: payout.fileKey ?? null,
    reference: payoutReference(payout.batch, found.id),
    sales,
    paidOn: payout.paidOn ?? null,
    failure: payout.failure ?? null,
  };
}

// The lesson, and the page that sells, of this id, in whatever workspace each is.
export async function findAnyLesson(lessonId: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const lesson = await acrossWorkspaces(() => Lesson.findById(lessonId, { workspaceId: 1 }).lean());
  return lesson && { id: String(lesson._id), workspaceId: String(lesson.workspaceId) };
}

export async function findAnyListing(listingId: string): Promise<{ id: string; workspaceId: string } | null> {
  await requirePlatform();
  await db();
  const listing = await acrossWorkspaces(() => Listing.findById(listingId, { workspaceId: 1 }).lean());
  return listing && { id: String(listing._id), workspaceId: String(listing.workspaceId) };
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
  // Why it is out of sight, for one that is.
  hidden: { reason: string; at: Date } | null;
};

// The reviews that wait for the superadmin: held for a look, or reported. The most reported first, then the newest,
// ten a page. With `hidden`, those out of sight instead, in the same order, to put one back.
export async function listReviewsToModerate(
  page: number,
  hidden = false,
): Promise<{ rows: ReviewToModerate[]; total: number }> {
  await requirePlatform();
  await db();
  const waiting = hidden
    ? { status: 'hidden' as const }
    : { $or: [{ status: 'held' as const }, { status: 'published' as const, reports: { $gt: 0 } }] };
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
        hidden: review.hidden ? { reason: review.hidden.reason, at: review.hidden.at } : null,
      })),
    };
  });
}

export const COMPLAINTS_PAGE = 10;
export type ComplaintRow = {
  id: string;
  number: string;
  kind: ComplaintKind;
  name: string;
  email: string;
  orderRef: string | null;
  page: string | null;
  workspace: string | null;
  receivedAt: Date;
  resolveBy: Date;
  status: 'open' | 'resolved';
};

// Complaints and reports, ten a page: the open ones with the nearest time first, or the settled ones, the newest
// first; of one kind when one is named. They are made to the platform, so they belong to no workspace.
export async function listComplaints(filter: {
  show: 'open' | 'resolved';
  kind?: ComplaintKind;
  page: number;
}): Promise<{ rows: ComplaintRow[]; total: number }> {
  await requirePlatform();
  await db();
  const match = { status: filter.show, ...(filter.kind && { kind: filter.kind }) };
  const [complaints, total] = await Promise.all([
    Complaint.find(match, { text: 0, replies: 0, done: 0 })
      .sort(filter.show === 'open' ? { resolveBy: 1 } : { resolvedAt: -1 })
      .skip((Math.max(filter.page, 1) - 1) * COMPLAINTS_PAGE)
      .limit(COMPLAINTS_PAGE)
      .lean(),
    Complaint.countDocuments(match),
  ]);
  const names = await workspaceNames(complaints.flatMap((complaint) => complaint.workspaceId ?? []));
  return {
    total,
    rows: complaints.map((complaint) => ({
      id: String(complaint._id),
      number: complaint.number,
      kind: complaint.kind,
      name: complaint.name ?? '',
      email: complaint.email,
      orderRef: complaint.orderRef ?? null,
      page: complaint.page ?? null,
      workspace: complaint.workspaceId ? (names.get(String(complaint.workspaceId)) ?? null) : null,
      receivedAt: complaint.receivedAt,
      resolveBy: complaint.resolveBy,
      status: complaint.status,
    })),
  };
}

export type ComplaintDetail = ComplaintRow & {
  workspaceId: string | null;
  text: string;
  whose: string | null;
  ackSentAt: Date | null;
  resolvedAt: Date | null;
  replies: { text: string; at: Date }[];
  done: { outcome: 'hidden' | 'nothing'; reason: string; at: Date } | null;
};

// One complaint by its number, with what was written and every reply, for its window.
export async function getComplaint(number: string): Promise<ComplaintDetail | null> {
  await requirePlatform();
  await db();
  const complaint = await Complaint.findOne({ number }).lean();
  if (!complaint) return null;
  const workspace = complaint.workspaceId ? await Workspace.findById(complaint.workspaceId, { name: 1 }).lean() : null;
  return {
    id: String(complaint._id),
    number: complaint.number,
    kind: complaint.kind,
    name: complaint.name ?? '',
    email: complaint.email,
    orderRef: complaint.orderRef ?? null,
    page: complaint.page ?? null,
    workspace: workspace?.name ?? null,
    receivedAt: complaint.receivedAt,
    resolveBy: complaint.resolveBy,
    status: complaint.status,
    workspaceId: complaint.workspaceId ? String(complaint.workspaceId) : null,
    text: complaint.text,
    whose: complaint.whose ?? null,
    ackSentAt: complaint.ackSentAt ?? null,
    resolvedAt: complaint.resolvedAt ?? null,
    replies: complaint.replies.map(({ text, at }) => ({ text, at })),
    done: complaint.done
      ? { outcome: complaint.done.outcome, reason: complaint.done.reason, at: complaint.done.at }
      : null,
  };
}

export type ComplaintFigures = {
  open: number;
  // Of the open ones, how many are reports of a page and not complaints about a purchase.
  reports: number;
  // Open, and to be acted on within a day; the nearest of them.
  soon: number;
  nearest: Date | null;
  late: number;
  // Settled this calendar month in India, and how many of those within their time.
  settled: number;
  inTime: number;
};

// The four figures above the complaints (M21 Q37).
export async function getComplaintFigures(now: Date): Promise<ComplaintFigures> {
  await requirePlatform();
  await db();
  const open = { status: 'open' as const };
  const day = new Date(now.getTime() + DAY_MS);
  const month = istDateToDate(`${istDayKey(now).slice(0, 7)}-01`);
  const settled = { status: 'resolved' as const, resolvedAt: { $gte: month, $lte: now } };
  const [all, reports, soon, nearest, late, done, inTime] = await Promise.all([
    Complaint.countDocuments(open),
    Complaint.countDocuments({ ...open, kind: { $ne: 'sale' } }),
    Complaint.countDocuments({ ...open, resolveBy: { $gte: now, $lt: day } }),
    Complaint.findOne({ ...open, resolveBy: { $gte: now } }, { resolveBy: 1 })
      .sort({ resolveBy: 1 })
      .lean(),
    Complaint.countDocuments({ ...open, resolveBy: { $lt: now } }),
    Complaint.countDocuments(settled),
    Complaint.countDocuments({ ...settled, $expr: { $lte: ['$resolvedAt', '$resolveBy'] } }),
  ]);
  return { open: all, reports, soon, nearest: nearest?.resolveBy ?? null, late, settled: done, inTime };
}

// What a report of a page can be acted on: the page that sells at the path it names, and that course's lessons, so
// that one can be hidden. Null where the report names no page of a workspace that sells there.
export async function getReportTargets(number: string): Promise<{
  listing: { id: string; title: string; removed: boolean };
  lessons: { id: string; title: string }[];
} | null> {
  await requirePlatform();
  await db();
  const report = await Complaint.findOne({ number }, { page: 1, workspaceId: 1 }).lean();
  const slug = /\/c\/([a-z0-9-]+)/.exec(report?.page ?? '')?.[1];
  if (!report?.workspaceId || !slug) return null;
  return withWorkspace(String(report.workspaceId), async () => {
    const listing = await Listing.findOne({ slug }, { title: 1, status: 1, offeringId: 1 }).lean();
    if (!listing) return null;
    const lessons = listing.offeringId
      ? await Lesson.find({ offeringId: listing.offeringId, hiddenByPlatform: null }, { title: 1 })
          .sort({ order: 1 })
          .limit(200)
          .lean()
      : [];
    return {
      listing: { id: String(listing._id), title: listing.title, removed: listing.status === 'removed' },
      lessons: lessons.map((lesson) => ({ id: String(lesson._id), title: lesson.title })),
    };
  });
}

export const LISTINGS_PAGE = 10;
export type AnyListing = {
  id: string;
  title: string;
  workspace: { id: string; name: string; slug: string };
  slug: string;
  item: SaleItem;
  status: 'draft' | 'published' | 'removed';
  price: number;
  // Why it was taken off sale, and when.
  removed: { reason: string; at: Date } | null;
};

// Every page that sells, in every workspace, ten a page: those whose name or summary holds the words searched for,
// the best match first, or all of them, the newest first.
export async function searchAllListings(
  q: string | undefined,
  page: number,
): Promise<{ rows: AnyListing[]; total: number }> {
  await requirePlatform();
  await db();
  const words = q?.trim() ?? '';
  const match = words ? { $text: { $search: words } } : {};
  return acrossWorkspaces(async () => {
    const [listings, total] = await Promise.all([
      Listing.find(match, { title: 1, workspaceId: 1, slug: 1, item: 1, status: 1, price: 1, removed: 1 })
        .sort(words ? { score: { $meta: 'textScore' }, _id: -1 } : { _id: -1 })
        .skip((Math.max(page, 1) - 1) * LISTINGS_PAGE)
        .limit(LISTINGS_PAGE)
        .lean(),
      words ? Listing.countDocuments(match) : Listing.estimatedDocumentCount(),
    ]);
    const workspaces = await Workspace.find(
      { _id: { $in: listings.map((listing) => listing.workspaceId) } },
      { name: 1, slug: 1 },
    ).lean();
    const of = new Map(workspaces.map((workspace) => [String(workspace._id), workspace]));
    return {
      total,
      rows: listings.map((listing) => {
        const workspace = of.get(String(listing.workspaceId));
        return {
          id: String(listing._id),
          title: listing.title,
          workspace: {
            id: String(listing.workspaceId),
            name: workspace?.name ?? '',
            slug: workspace?.slug ?? '',
          },
          slug: listing.slug,
          item: listing.item,
          status: listing.status,
          price: listing.price,
          removed: listing.removed ? { reason: listing.removed.reason, at: listing.removed.at } : null,
        };
      }),
    };
  });
}
