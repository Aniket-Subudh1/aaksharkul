'use server';

import { refresh } from 'next/cache';
import { notFound } from 'next/navigation';
import mongoose from 'mongoose';
import { action } from '@/lib/action';
import { writeAudit } from '@/lib/audit';
import { db, isDuplicateKey } from '@/lib/db';
import { couponEnd } from '@/lib/domain/store';
import { istDayKey } from '@/lib/domain/time';
import { AppError } from '@/lib/errors';
import { Coupon } from '@/lib/models/coupon';
import { Listing } from '@/lib/models/listing';
import { CouponRef, CreateCoupon } from '@/lib/schemas/store';

// M21 (STO-07; J7): a workspace's discount codes. A code is used at the checkout of the workspace's own pages only.

const fieldError = (field: string, message: string) =>
  new AppError('VALIDATION', 'Please correct the highlighted fields.', { [field]: [message] });

export const createCoupon = action(
  { input: CreateCoupon, can: 'store.manage', module: 'store' },
  async ({ code, percent, listingId, maxUses, endsOn }, viewer) => {
    await db();
    if (listingId && !(await Listing.exists({ _id: listingId }))) throw fieldError('listingId', 'Choose a page.');
    if (endsOn && endsOn < istDayKey(new Date())) throw fieldError('endsOn', 'Choose today or a later day.');
    const fields = {
      code,
      percent,
      listingId: listingId ?? null,
      maxUses: maxUses ?? null,
      ...(endsOn && { endsAt: couponEnd(endsOn) }),
    };
    const _id = new mongoose.Types.ObjectId();
    try {
      await mongoose.connection.transaction(async (session) => {
        await Coupon.create([{ _id, ...fields, createdBy: viewer.id }], { session });
        await writeAudit(
          { actorId: viewer.id, action: 'coupon.created', entity: 'coupon', entityId: String(_id), after: fields },
          session,
        );
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const message = 'That code is already used in your workspace.';
      throw new AppError('CONFLICT', message, { code: [message] });
    }
    refresh();
    return { id: String(_id) };
  },
);

async function setActive(couponId: string, active: boolean, actorId: string): Promise<void> {
  await db();
  await mongoose.connection.transaction(async (session) => {
    const changed = await Coupon.findOneAndUpdate(
      { _id: couponId, active: !active },
      { $set: { active } },
      { session, projection: { code: 1 } },
    ).lean();
    if (!changed) {
      if (!(await Coupon.exists({ _id: couponId }).session(session))) notFound();
      return;
    }
    await writeAudit(
      {
        actorId,
        action: active ? 'coupon.restarted' : 'coupon.ended',
        entity: 'coupon',
        entityId: couponId,
        after: { code: changed.code },
      },
      session,
    );
  });
  refresh();
}

// Orders already placed with the code keep their discount; no new one gets it.
export const endCoupon = action({ input: CouponRef, can: 'store.manage', module: 'store' }, ({ couponId }, viewer) =>
  setActive(couponId, false, viewer.id),
);

// The Undo of ending one.
export const restartCoupon = action(
  { input: CouponRef, can: 'store.manage', module: 'store' },
  ({ couponId }, viewer) => setActive(couponId, true, viewer.id),
);
