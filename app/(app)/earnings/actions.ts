'use server';

import { refresh } from 'next/cache';
import { action } from '@/lib/action';
import { refundOrder } from '@/lib/data/orders';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { Order } from '@/lib/models/order';
import { OrderReason } from '@/lib/schemas/store';

// M21 (STO-18; J7 step 2; §8.7): whoever may give a student their money back does so from the sale's panel, with a
// reason, while the sale is in no payout. The learner loses access now and the workspace's share is taken back;
// `refundOrder` says who may and until when, and writes `order.refunded_by_workspace`. The sale is this workspace's:
// an order number of another's finds nothing.
export const refundSale = action(
  { input: OrderReason, can: 'store.refund', module: 'store' },
  async ({ ref, reason }, viewer) => {
    await db();
    const order = await Order.findOne({ ref }, { _id: 1 }).lean();
    if (!order) throw new AppError('NOT_FOUND', 'There is no such sale here.');
    await refundOrder(String(order._id), { by: 'workspace', actorId: viewer.id, reason }, new Date());
    refresh();
    return { message: 'Refund started. The money goes back to how they paid, in 5 to 7 working days.' };
  },
);
