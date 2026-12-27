'use server';

import { refresh } from 'next/cache';
import { notFound } from 'next/navigation';
import { action } from '@/lib/action';
import { askRefund } from '@/lib/data/orders';
import { findMyOrder, refundsLately } from '@/lib/data/purchases';
import { limit } from '@/lib/rate-limit';
import { OrderRef } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-09; J6): what a learner does with their own purchases. An order is found by the account that paid for
// it, in whatever workspace it is, and what is written is written inside that workspace.

const DAY = 24 * 60 * 60_000;

// Asks for the money back. Inside the refund window it starts at once, and the course is theirs no longer; someone
// refunded three times in 90 days is answered that a person will look.
export const requestRefund = action({ input: OrderRef, can: 'account' }, async ({ ref }, viewer) => {
  await limit('refund', viewer.id, 5, DAY);
  const order = await findMyOrder(viewer.id, ref);
  if (!order) notFound();
  const now = new Date();
  const lately = await refundsLately(viewer.id, now);
  const state = await withWorkspace(order.workspaceId, () =>
    askRefund(order.id, { id: viewer.id, refundsLately: lately }, now),
  );
  refresh();
  return { state };
});
