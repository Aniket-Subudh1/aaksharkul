'use server';

import { notFound } from 'next/navigation';
import { platformAction } from '@/lib/action';
import { addLedgerLine, declineRefundRequest, refundOrder, resendRefund } from '@/lib/data/orders';
import { findAnyOrder } from '@/lib/data/platform-store';
import { db } from '@/lib/db';
import { refundDeclinedEmail } from '@/lib/domain/email-templates';
import { toPaise } from '@/lib/domain/money';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue } from '@/lib/queue';
import { AddAdjustment, OrderReason, OrderRef, STORE_LIMITS } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-09, STO-10): what the superadmin does with an order of any workspace. Each is written to that workspace's
// activity log as the platform's support, with the reason given.

const inIt = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace(workspaceId, work, { support: true });

async function orderOf(ref: string): Promise<{ id: string; workspaceId: string }> {
  const order = await findAnyOrder(ref);
  if (!order) notFound();
  return order;
}

// A refund at any time the gateway still gives one, whatever the learner's window says.
export const refundAnyOrder = platformAction(OrderReason, async ({ ref, reason }, viewer) => {
  const order = await orderOf(ref);
  await inIt(order.workspaceId, () =>
    refundOrder(order.id, { by: 'superadmin', actorId: viewer.id, reason }, new Date()),
  );
});

// A refund that did not go out, asked for again: the reason it was given for stands.
export const resendAnyRefund = platformAction(OrderRef, async ({ ref }, viewer) => {
  const order = await orderOf(ref);
  await inIt(order.workspaceId, () => resendRefund(order.id, viewer.id));
});

// A learner's request that waited for a person, not granted: they are told why by e-mail.
export const declineRefund = platformAction(OrderReason, async ({ ref, reason }, viewer) => {
  const order = await orderOf(ref);
  await db();
  const [declined, workspace] = await Promise.all([
    inIt(order.workspaceId, () => declineRefundRequest(order.id, { actorId: viewer.id, reason })),
    Workspace.findById(order.workspaceId, { name: 1 }).lean(),
  ]);
  await mailQueue().add(
    'send',
    refundDeclinedEmail({
      to: declined.buyer.email,
      name: declined.buyer.name,
      title: declined.title,
      school: workspace?.name ?? '',
      ref: declined.ref,
      reason,
      link: new URL('/legal/contact', env().APP_URL).href,
    }),
    { jobId: `mail-refund-declined-${order.id}-${Date.now()}` },
  );
});

// A line added to a workspace's ledger by hand: to pay it more, or to take back what it was overpaid.
export const addAdjustment = platformAction(
  AddAdjustment,
  async ({ workspaceId, direction, amount, reason }, viewer) => {
    const paise = toPaise(amount);
    if (paise === null || paise < 1 || paise > STORE_LIMITS.priceMax) {
      const message = 'Enter an amount from ₹0.01 to ₹50,000, like 250.';
      throw new AppError('VALIDATION', message, { amount: [message] });
    }
    await db();
    if (!(await Workspace.exists({ _id: workspaceId }))) notFound();
    await inIt(workspaceId, () =>
      addLedgerLine({ actorId: viewer.id, note: reason }, direction === 'more' ? paise : 0 - paise, new Date()),
    );
  },
);
