'use server';

import { refresh } from 'next/cache';
import { notFound } from 'next/navigation';
import { action } from '@/lib/action';
import { askRefund } from '@/lib/data/orders';
import { findMyOrder, findOrderLearntBy, refundsLately } from '@/lib/data/purchases';
import { saveReview } from '@/lib/data/ratings';
import { AppError } from '@/lib/errors';
import { limit } from '@/lib/rate-limit';
import { OrderRef, PostReview } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-09, STO-11; J6, J10): what a learner does with their own purchases. An order is found by the account that
// paid for it, or that learns from it, in whatever workspace it is, and what is written is written inside that
// workspace.

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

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
  return {
    state,
    message:
      state === 'started'
        ? 'Refund started. The money goes back to how you paid, in 5 to 7 working days.'
        : 'We have passed this request to our team. They reply within 48 hours.',
  };
});

// Rates what the order gave them to learn from, with a few words or none (J10). Written again, it replaces the first.
// Answers whether it shows at once or waits for a look.
export const postReview = action({ input: PostReview, can: 'account' }, async ({ ref, rating, text }, viewer) => {
  await limit('review', viewer.id, 10, HOUR);
  const order = await findOrderLearntBy(viewer.id, ref);
  if (!order) throw new AppError('FORBIDDEN', 'Only learners who bought the course can review it.');
  const saved = await withWorkspace(order.workspaceId, () =>
    saveReview(order, { id: viewer.id, name: viewer.name }, { rating, text }, new Date()),
  );
  refresh();
  return {
    ...saved,
    message:
      saved.status === 'held'
        ? 'Thanks. Your review will appear after a quick check.'
        : 'Thanks. Your review is posted.',
  };
});
