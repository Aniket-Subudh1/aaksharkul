import 'server-only';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { cacheTags, expireTags } from '@/lib/cache-tags';
import type { OnSale } from '@/lib/data/checkout';
import { getPlatformSetting } from '@/lib/data/platform-settings';
import { db } from '@/lib/db';
import { chargeable, couponDiscount, GST_BPS, splitSale } from '@/lib/domain/money';
import { accessFrom, accessUntil, feeBpsOf, placedAs, refundableUntil, saleSource } from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { AppError } from '@/lib/errors';
import { createGatewayOrder } from '@/lib/integrations/payments';
import { Coupon } from '@/lib/models/coupon';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { Role } from '@/lib/models/role';
import { TestGrant } from '@/lib/models/test-grant';
import { User } from '@/lib/models/user';
import type { StateCode } from '@/lib/schemas/store';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { workspaceInScope } from '@/lib/tenancy';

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
  // The versions of the policies the buyer ticked.
  consent: { terms: number; refunds: number; privacy: number };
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
  const [rules, fees] = await Promise.all([getPlatformSetting('rules'), getPlatformSetting('fees')]);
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

// STO-05: gives the learner what a paid order bought, once: a student's membership, the enrolment or the test's
// grant, the sale's line in the ledger and the coupon's use, in one transaction. Only a paid order with nothing wrong
// moves, so the browser's return, the webhook and the sweep may all call this. A course with no seat left is marked
// for a person and not given.
export async function fulfilOrder(orderId: string, now: Date): Promise<'fulfilled' | 'full' | 'unchanged'> {
  await db();
  const ready = { _id: orderId, status: 'paid', problem: { $exists: false } } as const;
  const order = await Order.findOne(ready).lean();
  if (!order) return 'unchanged';
  const learnerId = String(order.learnerId);
  const offeringId = order.offeringId ? String(order.offeringId) : null;
  if (order.item === 'course') {
    const [seats, seated] = await Promise.all([
      Enrollment.countDocuments({ offeringId }),
      Enrollment.exists({ offeringId, studentId: learnerId }),
    ]);
    if (seats >= MAX_ENROLLMENTS && !seated) {
      await Order.updateOne(ready, { $set: { problem: 'full' } });
      return 'full';
    }
  }
  const [student, learner, rules] = await Promise.all([
    Role.findOne({ preset: 'student' }, { _id: 1 }).lean(),
    User.findById(learnerId, { name: 1, email: 1 }).lean(),
    getPlatformSetting('rules'),
  ]);
  if (!student || !learner) throw new AppError('INTERNAL', 'This workspace cannot take students right now.');
  const paidAt = order.paidAt ?? now;
  const until = accessUntil(accessFrom(order.access), paidAt);
  const open = until ? { $set: { accessUntil: until } } : { $unset: { accessUntil: '' } };
  let given = false;
  await mongoose.connection.transaction(async (session) => {
    const moved = await Order.updateOne(ready, { $set: { status: 'fulfilled', fulfilledAt: now } }, { session });
    given = moved.modifiedCount === 1;
    if (!given) return;
    await Membership.updateOne(
      { userId: learnerId },
      { $setOnInsert: { name: learner.name, email: learner.email, roleIds: [student._id], addedBy: order.buyerId } },
      { upsert: true, session },
    );
    if (order.item === 'course') {
      await Enrollment.updateOne(
        { offeringId, studentId: learnerId },
        { ...open, $set: { ...open.$set, status: 'active', orderId: order._id, source: 'checkout' } },
        { upsert: true, session },
      );
    } else {
      await TestGrant.updateOne(
        {
          ...(order.item === 'series' ? { seriesId: order.itemId } : { assessmentId: order.itemId }),
          userId: learnerId,
        },
        { ...open, $set: { ...open.$set, orderId: order._id }, $setOnInsert: { grantedAt: now } },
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
  });
  if (!given) return 'unchanged';
  if (offeringId) await expireTags([cacheTags.classroom(offeringId)]);
  return 'fulfilled';
}
