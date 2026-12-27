'use server';

import { publicAction } from '@/lib/action';
import { openPayLink } from '@/lib/auth/pay-link';
import { confirmCheckout } from '@/lib/data/orders';
import { AppError } from '@/lib/errors';
import { ConfirmPayment } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-05, J5): the payment page hands back what the gateway's window gave it. Nobody is signed in here: the
// sealed link names the one order this may touch, and what is answered is only how that order stands.
export const confirmPayment = publicAction(ConfirmPayment, async ({ seal, ...fields }) => {
  const link = await openPayLink(seal);
  if (!link) throw new AppError('CLOSED', 'This payment link has ended. Go back and press Pay again.');
  return {
    state: await withWorkspace(link.workspaceId, () => confirmCheckout(link.orderId, fields, new Date())),
  };
});
