import 'server-only';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { workspaceUrl } from '@/lib/auth/address';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import type { OnSale } from '@/lib/data/checkout';
import { enrol } from '@/lib/data/enrolment';
import { notify } from '@/lib/data/notify';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { hideReviewOf } from '@/lib/data/ratings';
import { begunAtEdge } from '@/lib/data/sittings';
import { db } from '@/lib/db';
import { giftEmail, schoolLook } from '@/lib/domain/email-templates';
import { chargeable, couponDiscount, GST_BPS, splitSale, sumPaise } from '@/lib/domain/money';
import {
  accessFrom,
  accessUntil,
  feeBpsOf,
  needsReview,
  opensAt,
  ORDER_MOVES,
  placedAs,
  refundableUntil,
  refundBy,
  refundLine,
  type RefundRefusal,
  saleSource,
} from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { AppError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import {
  createGatewayOrder,
  createRefund,
  getPayment,
  getRefund,
  listOrderPayments,
  verifyCheckout,
  type GatewayPayment,
} from '@/lib/integrations/payments';
import { Coupon } from '@/lib/models/coupon';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { Role } from '@/lib/models/role';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, queueFulfil, queueInvoice, queueRefund, queueTakenOut } from '@/lib/queue';
import type { Refunder, SaleItem, StateCode } from '@/lib/schemas/store';
import { acrossWorkspaces, withWorkspace, workspaceInScope } from '@/lib/tenancy';

// M21 (STO-04, STO-05, STO-08): an order from the moment it is placed to the moment its learner has what was
// bought. Every function here runs inside the order's workspace. The amounts are worked out once, by the rules of
// lib/domain/money.ts, and written once.

// Pressing Pay again finds the order still waiting, for this long.
const REUSE_MS = 30 * 60_000;

export type NewOrder = {
  page: OnSale;
  buyer: { id: string; name: string; email: string; state: StateCode };
  learnerId: string;
  coupon: { id: string; code: string; percent: number } | null;
  // The versions of the policies the buyer ticked, and that they are 18 or older.
  consent: { terms: number; refunds: number; privacy: number; adult?: true };
  // When the marketplace brought this browser here, and since when the buyer has been of this workspace.
  broughtAt: Date | null;
  studentSince: Date | null;
  now: Date;
};

export type Placed = { id: string; ref: string; amount: number; status: 'created' | 'paid' | 'fulfilled' };

// Places an order: what the learner pays is the page's price as it is now, less the coupon's discount. An order of
// nothing to pay is given at once; one to pay waits for its payment. The same order asked for again while it waits
// is that order, not a second one.
export async function createOrder(input: NewOrder): Promise<Placed> {
  const { page, buyer, coupon, now } = input;
  const discount = coupon ? couponDiscount(page.price, coupon.percent) : 0;
  const amount = page.price - discount;
  if (!chargeable(amount)) {
    const message = 'This coupon makes the price too small to charge. Ask for a 100 % coupon instead.';
    throw new AppError('VALIDATION', message, { coupon: [message] });
  }
  await db();
  if (amount > 0) {
    const waiting = await Order.findOne(
      {
        buyerId: buyer.id,
        listingId: page.id,
        status: 'created',
        learnerId: input.learnerId,
        price: page.price,
        amount,
        'coupon.id': coupon ? coupon.id : { $exists: false },
        createdAt: { $gt: new Date(now.getTime() - REUSE_MS) },
      },
      { ref: 1 },
    )
      .sort({ _id: -1 })
      .lean();
    if (waiting) return { id: String(waiting._id), ref: waiting.ref, amount, status: 'created' };
  }
  const [rules, fees] = await Promise.all([readPlatformSetting('rules'), readPlatformSetting('fees')]);
  const source = saleSource({
    couponUsed: coupon !== null,
    broughtAt: input.broughtAt,
    studentSince: input.studentSince,
    now,
    days: rules.linkDays,
  });
  const feeBps = feeBpsOf(source, fees);
  const status = placedAs(amount);
  const _id = new mongoose.Types.ObjectId();
  const ref = codeFromBytes(randomBytes(10));
  await mongoose.connection.transaction(async (session) => {
    await Order.create(
      [
        {
          _id,
          ref,
          listingId: page.id,
          item: page.item,
          itemId: page.itemId,
          offeringId: page.offeringId,
          access: page.access,
          title: page.title,
          buyerId: buyer.id,
          learnerId: input.learnerId,
          buyer: { name: buyer.name, email: buyer.email, state: buyer.state },
          source,
          ...(source === 'marketplace' && input.broughtAt && { viaAt: input.broughtAt }),
          ...(coupon && { coupon }),
          price: page.price,
          discount,
          amount,
          gstBps: GST_BPS,
          feeBps,
          ...splitSale({ amount, feeBps }),
          status,
          consent: { ...input.consent, at: now },
          ...(status === 'paid' && { paidAt: now }),
        },
      ],
      { session },
    );
    await writeAudit(
      {
        actorId: buyer.id,
        action: 'order.created',
        entity: 'order',
        entityId: String(_id),
        ...(page.offeringId && { offeringId: page.offeringId }),
        after: { ref, amount, source, ...(coupon && { coupon: coupon.code }) },
      },
      session,
    );
  });
  const placed = { id: String(_id), ref, amount };
  if (status === 'created') return { ...placed, status };
  return { ...placed, status: (await fulfilOrder(placed.id, now)) === 'fulfilled' ? 'fulfilled' : 'paid' };
}

// The gateway's order for an order of ours that waits for its payment. Asked of the gateway once: it would make a
// second for the same receipt. A failure leaves the order waiting without one, and the next press of Pay asks again.
export async function gatewayOrderFor(order: { id: string; ref: string; amount: number }): Promise<string> {
  await db();
  const held = await Order.findOne({ _id: order.id, status: 'created' }, { gateway: 1 }).lean();
  if (!held) throw new AppError('CONFLICT', 'This order is no longer waiting for a payment.');
  if (held.gateway?.orderId) return held.gateway.orderId;
  const made = await createGatewayOrder({
    ref: order.ref,
    amount: order.amount,
    workspaceId: await workspaceInScope(),
  });
  const kept = await Order.findOneAndUpdate(
    { _id: order.id, 'gateway.orderId': { $exists: false } },
    { $set: { 'gateway.orderId': made.id } },
    { returnDocument: 'after', projection: { gateway: 1 } },
  ).lean();
  if (kept?.gateway?.orderId) return kept.gateway.orderId;
  // Another press of Pay kept its own a moment earlier: that is the order's.
  const theirs = await Order.findById(order.id, { gateway: 1 }).lean();
  if (!theirs?.gateway?.orderId) throw new AppError('INTERNAL', 'The payment could not be started. Try again.');
  return theirs.gateway.orderId;
}

type Fulfilment = 'fulfilled' | 'full' | 'ended' | 'unchanged';

// STO-05: gives the learner what a paid order bought, once: a student's membership, the enrolment or the test's
// grant, the sale's line in the ledger and the coupon's use, in one transaction. Only a paid order with nothing wrong
// moves, so the browser's return, the webhook and the sweep may all call this. A course with no seat left, or whose
// last day has passed (M23), is not given: the order says why, and what was paid goes back by itself.
export async function fulfilOrder(orderId: string, now: Date): Promise<Fulfilment> {
  await db();
  const ready = { _id: orderId, status: 'paid', problem: { $exists: false } } as const;
  const order = await Order.findOne(ready).lean();
  if (!order) return 'unchanged';
  const learnerId = String(order.learnerId);
  const offeringId = order.offeringId ? String(order.offeringId) : null;
  const [student, learner, rules] = await Promise.all([
    Role.findOne({ preset: 'student' }, { _id: 1 }).lean(),
    User.findById(learnerId, { name: 1, email: 1, status: 1 }).lean(),
    readPlatformSetting('rules'),
  ]);
  if (!student || !learner) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
  const paidAt = order.paidAt ?? now;
  const until = accessUntil(accessFrom(order.access), paidAt);
  // Bought again, the week's notice of the new end is owed afresh.
  const open = until
    ? { $set: { accessUntil: until }, $unset: { accessNoticeAt: '' } }
    : { $unset: { accessUntil: '', accessNoticeAt: '' } };
  const outcome = await mongoose.connection.transaction(async (session): Promise<Fulfilment> => {
    if (!(await Order.exists(ready).session(session))) return 'unchanged';
    if (order.item === 'course') {
      const update = {
        $unset: open.$unset,
        $set: { ...open.$set, status: 'active', orderId: order._id, source: 'checkout' },
      };
      const { state } = await enrol(String(order.offeringId), [learnerId], update, session, { now });
      if (state !== 'open') {
        await Order.updateOne(ready, { $set: { problem: state } }, { session });
        return state;
      }
    }
    await Order.updateOne(ready, { $set: { status: 'fulfilled', fulfilledAt: now } }, { session });
    await Membership.updateOne(
      { userId: learnerId },
      { $setOnInsert: { name: learner.name, email: learner.email, roleIds: [student._id], addedBy: order.buyerId } },
      { upsert: true, session },
    );
    if (order.item !== 'course') {
      await TestGrant.updateOne(
        {
          ...(order.item === 'series' ? { seriesId: order.itemId } : { assessmentId: order.itemId }),
          userId: learnerId,
        },
        { $unset: open.$unset, $set: { ...open.$set, orderId: order._id }, $setOnInsert: { grantedAt: now } },
        { upsert: true, session },
      );
    }
    if (order.amount > 0) {
      await Earning.create(
        [
          {
            kind: 'sale',
            orderId: order._id,
            amount: order.amount,
            gst: order.gst,
            taxable: order.taxable,
            fee: order.fee,
            share: order.share,
            source: order.source,
            payableAt: refundableUntil(paidAt, rules.refundDays),
            at: now,
          },
        ],
        { session },
      );
    }
    if (order.coupon) await Coupon.updateOne({ _id: order.coupon.id }, { $inc: { uses: 1 } }, { session });
    await writeAudit(
      {
        actorId: String(order.buyerId),
        action: 'order.fulfilled',
        entity: 'order',
        entityId: orderId,
        ...(offeringId && { offeringId }),
        after: { ref: order.ref, item: order.item, learnerId },
      },
      session,
    );
    return 'fulfilled';
  });
  if (outcome === 'unchanged') return outcome;
  if (outcome !== 'fulfilled') {
    // What was paid goes back by itself: nobody has to look at it first.
    if (order.amount > 0) {
      const reason = outcome === 'full' ? 'The course is full.' : 'The course has ended.';
      await refundOrder(orderId, { by: 'system', actorId: String(order.buyerId), reason }, now);
    }
    return outcome;
  }
  // STO-22 (J14): bought for someone else, they are told who gave it and where it opens.
  if (!order.buyerId.equals(learnerId)) {
    const path = opensAt({ item: order.item, itemId: String(order.itemId), offeringId });
    const title = `${order.buyer.name} gave you ${order.title}`;
    await notify([learnerId], { kind: order.item === 'course' ? 'course.enrolled' : 'test.given', title, href: path });
    const workspace = await Workspace.findById(await workspaceInScope(), {
      name: 1,
      slug: 1,
      domain: 1,
      kind: 1,
      brand: 1,
      modules: 1,
    }).lean();
    if (learner.email && workspace) {
      await mailQueue().add(
        'send',
        giftEmail({
          to: learner.email,
          name: learner.status === 'invited' ? '' : learner.name,
          giver: order.buyer.name,
          title: order.title,
          school: schoolLook(workspace, workspaceUrl(workspace, '/api/address/logo')),
          link: workspaceUrl(workspace, path),
        }),
        { jobId: `mail-gift-${orderId}` },
      );
    }
  }
  // The invoice and the receipt follow in a job; nothing was paid for a free order, so it has neither.
  if (order.amount > 0) await queueInvoice(orderId, 'invoice');
  if (offeringId) await expireTags([cacheTags.classroom(offeringId)]);
  return 'fulfilled';
}

// STO-05: a payment the gateway captured pays its order, once: one conditional update from `created` or `failed`,
// so the browser's return, the webhook (also delivered twice) and the sweep change the order once between them. The
// payment must be of the gateway order we hold for this order. An amount or a currency that differs is kept for a
// person to look at and is never given.
export async function markPaid(
  orderId: string,
  payment: GatewayPayment,
  now: Date,
): Promise<'paid' | 'amount' | 'unchanged'> {
  if (payment.status !== 'captured') return 'unchanged';
  await db();
  const order = await Order.findById(orderId, { ref: 1, amount: 1, buyerId: 1, offeringId: 1, gateway: 1 }).lean();
  if (!order?.gateway?.orderId || order.gateway.orderId !== payment.orderId) return 'unchanged';
  const matches = payment.amount === order.amount && payment.currency === 'INR';
  let paid = false;
  await mongoose.connection.transaction(async (session) => {
    const moved = await Order.updateOne(
      { _id: orderId, status: { $in: ORDER_MOVES.captured.from } },
      {
        $set: {
          status: ORDER_MOVES.captured.to,
          paidAt: now,
          'gateway.paymentId': payment.id,
          ...(payment.method !== null && { 'gateway.method': payment.method }),
          ...(payment.fee !== null && { 'gateway.fee': payment.fee }),
          ...(payment.tax !== null && { 'gateway.tax': payment.tax }),
          ...(!matches && { problem: 'amount' }),
        },
        $unset: { 'gateway.lastError': '' },
      },
      { session },
    );
    paid = moved.modifiedCount === 1;
    if (!paid) return;
    await writeAudit(
      {
        actorId: String(order.buyerId),
        action: 'order.paid',
        entity: 'order',
        entityId: orderId,
        ...(order.offeringId && { offeringId: String(order.offeringId) }),
        after: {
          ref: order.ref,
          paid: payment.amount,
          method: payment.method,
          ...(!matches && { problem: 'amount', expected: order.amount, currency: payment.currency }),
        },
      },
      session,
    );
  });
  if (!paid) return 'unchanged';
  return matches ? 'paid' : 'amount';
}

export type Confirmed = 'fulfilled' | 'confirming' | 'amount' | 'full' | 'ended';

// How an order stands for the person who paid: theirs, still being confirmed, or kept for a person to look at.
async function standing(orderId: string): Promise<Confirmed> {
  const order = await Order.findById(orderId, { status: 1, problem: 1 }).lean();
  if (order?.status === 'fulfilled') return 'fulfilled';
  return order?.problem && order.problem !== 'refund' ? order.problem : 'confirming';
}

// The buyer's browser comes back from the gateway's window with three fields (J5). The signature is worked out
// again with the gateway order we hold, never the one the browser sent; then the payment is asked of the gateway
// itself and compared, and the order is paid and given here, so the buyer sees it done.
export async function confirmCheckout(
  orderId: string,
  fields: { gatewayOrderId: string; paymentId: string; signature: string },
  now: Date,
): Promise<Confirmed> {
  await db();
  const order = await Order.findById(orderId, { gateway: 1 }).lean();
  const held = order?.gateway?.orderId;
  if (
    !held ||
    held !== fields.gatewayOrderId ||
    !verifyCheckout({ gatewayOrderId: held, paymentId: fields.paymentId, signature: fields.signature })
  ) {
    throw new AppError('FORBIDDEN', 'We could not confirm this payment.');
  }
  if ((await markPaid(orderId, await getPayment(fields.paymentId), now)) !== 'amount') await fulfilOrder(orderId, now);
  return standing(orderId);
}

// The order a gateway order is of: the one read across workspaces, by an id only the gateway and we hold, naming
// nothing but the order and its workspace.
export async function findOrderByGateway(gatewayOrderId: string): Promise<{ id: string; workspaceId: string } | null> {
  await db();
  const order = await acrossWorkspaces(() =>
    Order.findOne({ 'gateway.orderId': gatewayOrderId }, { workspaceId: 1 }).lean(),
  );
  return order && { id: String(order._id), workspaceId: String(order.workspaceId) };
}

// The gateway's webhook says an order was paid. It must be answered within seconds: the order is marked paid here,
// and given by a job. An order already paid by the browser's return is queued again all the same: giving happens once.
export async function payFromWebhook(gatewayOrderId: string, payment: GatewayPayment, now: Date): Promise<void> {
  const order = await findOrderByGateway(gatewayOrderId);
  if (!order) return;
  await withWorkspace(order.workspaceId, async () => {
    if ((await markPaid(order.id, payment, now)) !== 'amount') await queueFulfil(order.id);
  });
}

// A try at paying that failed is only noted on the order: the window lets the buyer try again, and a later capture
// pays it.
export async function noteFailedPayment(gatewayOrderId: string, error: string): Promise<void> {
  const order = await findOrderByGateway(gatewayOrderId);
  if (!order) return;
  await withWorkspace(order.workspaceId, () =>
    Order.updateOne({ _id: order.id, status: 'created' }, { $set: { 'gateway.lastError': error.slice(0, 300) } }),
  );
}

// Asks the gateway whether a waiting order was paid after all (the sweep): a captured payment among its tries pays
// and gives it. Answers whether it did.
export async function settleFromGateway(order: { id: string; gatewayOrderId: string }, now: Date): Promise<boolean> {
  const captured = (await listOrderPayments(order.gatewayOrderId)).find((payment) => payment.status === 'captured');
  if (!captured) return false;
  if ((await markPaid(order.id, captured, now)) === 'paid') await fulfilOrder(order.id, now);
  return true;
}

// --- Refunds (STO-09) ---

const REFUND_AUDIT: Record<Refunder, string> = {
  buyer: 'order.refund_requested',
  workspace: 'order.refunded_by_workspace',
  superadmin: 'order.refunded_by_platform',
  system: 'order.refunded_by_platform',
};

type Learnt = { item: SaleItem; itemId: mongoose.Types.ObjectId; learnerId: mongoose.Types.ObjectId };

// The tests an order bought. A course's own tests are not counted: it is returned whatever was done in it.
async function testsOf({ item, itemId }: Learnt): Promise<mongoose.Types.ObjectId[]> {
  if (item === 'course') return [];
  if (item === 'test') return [itemId];
  return (await TestSeries.findById(itemId, { testIds: 1 }).lean())?.testIds ?? [];
}

// Whether a test of what the order bought was started by its learner: such a purchase is no longer returned by the
// learner's own request. A test taken at the edge is known here only from its hand-in.
async function testStarted(order: Learnt): Promise<boolean> {
  const started = { assessmentId: { $in: await testsOf(order) }, studentId: order.learnerId };
  return (await Submission.exists(started)) !== null;
}

// The same for the request itself, which asks the edge as well, and is refused while it does not answer. With `leaving`
// the money is about to go back: the learner first loses the way into the tests they have not begun, and all is asked
// once more, so nobody begins in the moment between.
async function startedAnywhere(order: Learnt, leaving: boolean): Promise<boolean> {
  const tests = await testsOf(order);
  const learner = String(order.learnerId);
  if ((await testStarted(order)) || (await begunAtEdge(tests, learner, false))) return true;
  return leaving && ((await begunAtEdge(tests, learner, true)) || (await testStarted(order)));
}

// Why this person cannot give the money back now (`refundBy`), or null. The edge is asked last, and only when nothing
// else stands in the way.
async function refusalOf(
  who: Refunder,
  order: Learnt,
  sale: { now: Date; paidAt: Date; days: number; inPayout: boolean },
  leaving: boolean,
): Promise<RefundRefusal | null> {
  const asked = (started: boolean) => refundBy(who, { ...sale, item: order.item, started });
  return asked(false) ?? (who === 'buyer' ? asked(await startedAnywhere(order, leaving)) : null);
}

// STO-17 (§8.7): what one of these students paid for here and still holds, for whoever would take them out of the
// workspace, or (with `offeringId`) of that course. Null when nothing stands in the way: nothing was paid for, it was
// free, it was given back, or its time is over. Whoever paid is refunded first; a refund takes them out by itself.
export async function standingPurchase(
  learnerIds: readonly (string | mongoose.Types.ObjectId)[],
  offeringId?: string,
): Promise<{ learnerId: string; title: string; amount: number } | null> {
  if (learnerIds.length === 0) return null;
  await db();
  const orders = await Order.find(
    { learnerId: { $in: learnerIds }, status: 'fulfilled', amount: { $gt: 0 }, ...(offeringId && { offeringId }) },
    { learnerId: 1, title: 1, amount: 1, access: 1, paidAt: 1, createdAt: 1 },
  )
    .sort({ _id: -1 })
    .limit(200)
    .lean();
  const now = Date.now();
  const held = orders.find((order) => {
    const until = accessUntil(accessFrom(order.access), order.paidAt ?? order.createdAt);
    return until === null || until.getTime() > now;
  });
  return held ? { learnerId: String(held.learnerId), title: held.title, amount: held.amount } : null;
}

const SIX_MONTHS_MS = 183 * 86_400_000;

// STO-17 (§8.7): the paid orders of the workspace that still stand and whose access still runs, of the last six
// months, which the gateway can still give back: at most `limit` of them, the oldest first, with how many older ones
// stand beside them for a person to look at.
export async function runningOrders(
  now: Date,
  limit: number,
): Promise<{ orders: { id: string }[]; amount: number; older: number }> {
  await db();
  const standing = { status: 'fulfilled' as const, amount: { $gt: 0 } };
  const since = new Date(now.getTime() - SIX_MONTHS_MS);
  const runs = (order: {
    access: { kind: string; days?: number | null; until?: string | null };
    paidAt?: Date | null;
  }) => {
    const until = order.paidAt ? accessUntil(accessFrom(order.access), order.paidAt) : null;
    return until === null || until.getTime() > now.getTime();
  };
  const [recent, old] = await Promise.all([
    Order.find({ ...standing, paidAt: { $gte: since } }, { amount: 1, access: 1, paidAt: 1 })
      .sort({ _id: 1 })
      .limit(limit)
      .lean(),
    Order.find({ ...standing, paidAt: { $lt: since } }, { access: 1, paidAt: 1 })
      .limit(1_000)
      .lean(),
  ]);
  const running = recent.filter(runs);
  return {
    orders: running.map((order) => ({ id: String(order._id) })),
    amount: sumPaise(running.map((order) => order.amount)),
    older: old.filter(runs).length,
  };
}

// What the learner's own request for a refund would be answered now, for the page that offers it: when the window
// ends, and why it cannot be asked for (null when it can). The request itself asks again, and the edge as well.
export async function refundStanding(
  order: { paidAt: Date; item: SaleItem; itemId: mongoose.Types.ObjectId; learnerId: mongoose.Types.ObjectId },
  now: Date,
): Promise<{ until: Date; days: number; refusal: RefundRefusal | null }> {
  const { refundDays: days } = await readPlatformSetting('rules');
  const started = await testStarted(order);
  return {
    until: refundableUntil(order.paidAt, days),
    days,
    refusal: refundBy('buyer', { now, paidAt: order.paidAt, days, item: order.item, started, inPayout: false }),
  };
}

// STO-09, STO-18: gives an order's money back. Who may, and until when, is `refundBy`'s to say; a refusal is thrown.
// One transaction takes back what was given: the order starts its refund, its learner leaves the course or loses the
// test's grant (what they did there stays), and the ledger gets the sale's line again, below zero. The gateway is
// asked by a job. An order kept for a person (an amount that differed, a full course) is refunded the same way.
export async function refundOrder(
  orderId: string,
  by: { by: Refunder; actorId: string; reason?: string },
  now: Date,
): Promise<void> {
  await db();
  const order = await Order.findById(orderId).lean();
  if (!order) throw new AppError('NOT_FOUND', 'There is no such order.');
  if (order.status === 'refunding' || order.status === 'refunded') {
    throw new AppError('CONFLICT', 'A refund of this order has already started.');
  }
  if (!ORDER_MOVES.refund.from.some((status) => status === order.status) || order.amount === 0 || !order.paidAt) {
    throw new AppError('CONFLICT', 'Nothing was paid for this order, so there is nothing to give back.');
  }
  const [rules, sale] = await Promise.all([
    readPlatformSetting('rules'),
    Earning.findOne({ orderId: order._id, kind: 'sale' }).lean(),
  ]);
  const { refundDays: days } = rules;
  const refusal = await refusalOf(by.by, order, { now, paidAt: order.paidAt, days, inPayout: !!sale?.payoutId }, true);
  if (refusal === 'window') {
    const ended = formatDate(refundableUntil(order.paidAt, rules.refundDays));
    throw new AppError(
      'CLOSED',
      `The ${rules.refundDays}-day refund window ended on ${ended}. For a problem with it, raise a complaint.`,
    );
  }
  if (refusal === 'started') {
    throw new AppError('CLOSED', 'You have started a test of this, so it can no longer be returned here.');
  }
  if (refusal === 'paid_out') {
    throw new AppError('CONFLICT', 'This sale has already been paid out to you. Write to us to refund it.');
  }
  if (refusal === 'old') {
    throw new AppError('CLOSED', 'This payment is over 6 months old. Refund it from the bank and add an adjustment.');
  }
  let started = false;
  await mongoose.connection.transaction(async (session) => {
    const moved = await Order.updateOne(
      { _id: orderId, status: { $in: ORDER_MOVES.refund.from } },
      {
        $set: {
          status: ORDER_MOVES.refund.to,
          refund: { requestedAt: order.refund?.requestedAt ?? now, by: by.by, ...(by.reason && { reason: by.reason }) },
        },
      },
      { session },
    );
    started = moved.modifiedCount === 1;
    if (!started) return;
    if (order.item === 'course') {
      await Enrollment.updateOne(
        { offeringId: order.offeringId, studentId: order.learnerId, orderId: order._id },
        { $set: { status: 'dropped' } },
        { session },
      );
    } else {
      await TestGrant.deleteOne({ userId: order.learnerId, orderId: order._id }, { session });
    }
    if (sale) {
      await Earning.create(
        [{ kind: 'refund', orderId: order._id, ...refundLine(sale), source: sale.source, payableAt: now, at: now }],
        { session },
      );
    }
    await hideReviewOf(order._id, now, session);
    await writeAudit(
      {
        actorId: by.actorId,
        action: REFUND_AUDIT[by.by],
        entity: 'order',
        entityId: orderId,
        ...(order.offeringId && { offeringId: String(order.offeringId) }),
        ...(by.reason && { reason: by.reason }),
        after: { ref: order.ref, amount: order.amount, by: by.by },
      },
      session,
    );
  });
  if (!started) throw new AppError('CONFLICT', 'A refund of this order has already started.');
  await queueRefund(orderId);
  await queueTakenOut({ userIds: [String(order.learnerId)] });
  // The page's rating may have changed with the buyer's review.
  await expireTags([
    cacheTags.listing(String(order.listingId)),
    cacheTags.market(),
    ...(order.offeringId ? [cacheTags.classroom(String(order.offeringId))] : []),
  ]);
}

// The learner's own request (J6). It is granted at once inside the window; someone who was already refunded three
// times in 90 days is not refused, but a person looks first: the request is kept on the order.
export async function askRefund(
  orderId: string,
  buyer: { id: string; refundsLately: number },
  now: Date,
): Promise<'started' | 'review'> {
  if (!needsReview(buyer.refundsLately)) {
    await refundOrder(orderId, { by: 'buyer', actorId: buyer.id }, now);
    return 'started';
  }
  await db();
  const order = await Order.findOne(
    { _id: orderId, buyerId: buyer.id },
    { paidAt: 1, item: 1, itemId: 1, learnerId: 1, status: 1, ref: 1 },
  ).lean();
  if (!order?.paidAt || order.status !== 'fulfilled') {
    throw new AppError('CONFLICT', 'A refund of this order has already started.');
  }
  const { refundDays } = await readPlatformSetting('rules');
  const refusal = await refusalOf(
    'buyer',
    order,
    { now, paidAt: order.paidAt, days: refundDays, inPayout: false },
    false,
  );
  if (refusal) {
    throw new AppError(
      'CLOSED',
      refusal === 'started'
        ? 'You have started a test of this, so it can no longer be returned here.'
        : `The ${refundDays}-day refund window ended on ${formatDate(refundableUntil(order.paidAt, refundDays))}. For a problem with it, raise a complaint.`,
    );
  }
  await mongoose.connection.transaction(async (session) => {
    const asked = await Order.updateOne(
      { _id: orderId, status: 'fulfilled', refund: { $exists: false } },
      { $set: { refund: { requestedAt: now, by: 'buyer' } } },
      { session },
    );
    if (asked.modifiedCount === 0) return;
    await writeAudit(
      {
        actorId: buyer.id,
        action: 'order.refund_requested',
        entity: 'order',
        entityId: orderId,
        after: { ref: order.ref, waits: 'for a person' },
      },
      session,
    );
  });
  return 'review';
}

// The superadmin looked at a request that waited and does not grant it: the request is taken off the order, with why.
export async function declineRefundRequest(
  orderId: string,
  by: { actorId: string; reason: string },
): Promise<{ ref: string; title: string; buyer: { name: string; email: string } }> {
  await db();
  let declined: { ref: string; title: string; buyer: { name: string; email: string } } | null = null;
  await mongoose.connection.transaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: orderId, status: 'fulfilled', 'refund.by': 'buyer' },
      { $unset: { refund: '' } },
      { session, projection: { ref: 1, title: 1, buyer: 1 } },
    ).lean();
    if (!order) return;
    declined = { ref: order.ref, title: order.title, buyer: { name: order.buyer.name, email: order.buyer.email } };
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'order.refund_declined',
        entity: 'order',
        entityId: orderId,
        reason: by.reason,
        after: { ref: order.ref },
      },
      session,
    );
  });
  if (!declined) throw new AppError('CONFLICT', 'This order has no refund request waiting.');
  return declined;
}

// The gateway's answer to a refund settles the order: sent, the order is refunded and its credit note is issued;
// failed, the order is kept for a person.
export async function settleRefund(orderId: string, status: 'processed' | 'failed', now: Date): Promise<void> {
  await db();
  if (status === 'failed') {
    await Order.updateOne(
      { _id: orderId, status: 'refunding' },
      { $set: { 'refund.status': 'failed', problem: 'refund' } },
    );
    return;
  }
  let refunded = false;
  await mongoose.connection.transaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: orderId, status: { $in: ORDER_MOVES.refunded.from } },
      { $set: { status: ORDER_MOVES.refunded.to, 'refund.status': 'processed', 'refund.processedAt': now } },
      { session, projection: { ref: 1, buyerId: 1, amount: 1 } },
    ).lean();
    refunded = order !== null;
    if (!order) return;
    await writeAudit(
      {
        actorId: String(order.buyerId),
        action: 'order.refunded',
        entity: 'order',
        entityId: orderId,
        after: { ref: order.ref, amount: order.amount },
      },
      session,
    );
  });
  if (refunded) await queueInvoice(orderId, 'credit_note');
}

// A refund the gateway refused, or took and could not send, asked for again by a person (`actorId`).
export async function resendRefund(orderId: string, actorId: string): Promise<void> {
  await db();
  await mongoose.connection.transaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: orderId, status: 'refunding', problem: 'refund' },
      { $unset: { problem: '', 'refund.error': '' } },
      { session, projection: { ref: 1 } },
    ).lean();
    if (!order) throw new AppError('CONFLICT', 'This refund is on its way already.');
    await writeAudit(
      { actorId, action: 'order.refund_resent', entity: 'order', entityId: orderId, after: { ref: order.ref } },
      session,
    );
  });
  await queueRefund(orderId);
}

// Asks the gateway to send back what the order's payment took: the payment's own amount, under the order's number,
// which the gateway knows again if it is asked twice. A refund it took and could not send is asked for under a key of
// its own, or the gateway would answer with that one. An order nothing was paid through the gateway for is settled
// here. On the job's last try a failure keeps the order for a person, with what the gateway said.
export async function sendRefund(orderId: string, now: Date, lastTry: boolean): Promise<void> {
  await db();
  const order = await Order.findOne(
    { _id: orderId, status: 'refunding' },
    { ref: 1, gateway: 1, refund: 1, problem: 1 },
  ).lean();
  if (!order) return;
  const { gatewayId, status } = order.refund ?? {};
  if (gatewayId && status !== 'failed') return;
  const key = gatewayId ? `${order.ref}-${gatewayId.slice(-6)}` : order.ref;
  const paymentId = order.gateway?.paymentId;
  if (!paymentId) return settleRefund(orderId, 'processed', now);
  try {
    const payment = await getPayment(paymentId);
    const refund = await createRefund({ paymentId, amount: payment.amount, key });
    await Order.updateOne(
      { _id: orderId, status: 'refunding' },
      {
        $set: { 'refund.gatewayId': refund.id, 'refund.status': refund.status },
        $unset: { 'refund.error': '', ...(order.problem === 'refund' && { problem: '' }) },
      },
    );
    if (refund.status !== 'pending') await settleRefund(orderId, refund.status, now);
  } catch (error) {
    if (lastTry) {
      const said = error instanceof Error ? (typeof error.cause === 'string' ? error.cause : error.message) : '';
      const message = said.slice(0, 300) || 'The refund could not be sent.';
      await Order.updateOne(
        { _id: orderId, status: 'refunding' },
        { $set: { problem: 'refund', 'refund.error': message } },
      );
    }
    throw error;
  }
}

// A refund the gateway was slow to confirm, asked about again (the sweep).
export async function checkRefund(orderId: string, now: Date): Promise<void> {
  await db();
  const order = await Order.findOne({ _id: orderId, status: 'refunding' }, { gateway: 1, refund: 1 }).lean();
  if (!order?.gateway?.paymentId || !order.refund?.gatewayId) return;
  const { status } = await getRefund(order.gateway.paymentId, order.refund.gatewayId);
  if (status !== 'pending') await settleRefund(orderId, status, now);
}

// The gateway's webhook says a refund was sent, or failed. It names the payment; the payment's gateway order finds
// our order, which must hold this very refund.
export async function refundFromWebhook(
  paymentId: string,
  refundId: string,
  status: 'processed' | 'failed',
  now: Date,
): Promise<void> {
  const order = await findOrderByGateway((await getPayment(paymentId)).orderId);
  if (!order) return;
  await withWorkspace(order.workspaceId, async () => {
    const holds = await Order.exists({ _id: order.id, 'refund.gatewayId': refundId });
    if (holds) await settleRefund(order.id, status, now);
  });
}

// STO-10: a line the superadmin adds to a workspace's ledger by hand, to pay it more or take from it, with the reason.
export async function addLedgerLine(by: { actorId: string; note: string }, share: number, now: Date): Promise<void> {
  await db();
  await mongoose.connection.transaction(async (session) => {
    const [line] = await Earning.create(
      [{ kind: 'adjustment', amount: 0, gst: 0, taxable: 0, fee: 0, share, payableAt: now, note: by.note, at: now }],
      { session },
    );
    await writeAudit(
      {
        actorId: by.actorId,
        action: 'earning.adjusted',
        entity: 'earning',
        entityId: String(line?._id),
        reason: by.note,
        after: { share },
      },
      session,
    );
  });
}
