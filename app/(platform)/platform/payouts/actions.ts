'use server';

import { notFound } from 'next/navigation';
import { platformAction } from '@/lib/action';
import { markFailed, markPaid } from '@/lib/data/payouts';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { findAnyPayout } from '@/lib/data/platform-store';
import { db } from '@/lib/db';
import { payoutPaidEmail } from '@/lib/domain/email-templates';
import { payoutTaxBps } from '@/lib/domain/store';
import { istDateToDate, istDayKey } from '@/lib/domain/time';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { formatDate, formatRupees } from '@/lib/format';
import { Payout } from '@/lib/models/payout';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { mailQueue, queuePayouts } from '@/lib/queue';
import { MarkPayoutFailed, MarkPayoutPaid, PreparePayouts } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';

// M21 (STO-10; J8): the weekly run of payouts, by the superadmin. The worker prepares each workspace's payout and
// the file for the bank; the money is sent from the company's bank by hand, and each payout is then marked.

const inIt = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace(workspaceId, work, { support: true });

async function payoutOf(payoutId: string): Promise<{ id: string; workspaceId: string }> {
  const payout = await findAnyPayout(payoutId);
  if (!payout) notFound();
  return payout;
}

// Starts today's run. Not before an accountant has confirmed the tax held back from payouts, and one run at a time.
export const preparePayouts = platformAction(PreparePayouts, async (_input, viewer) => {
  if (payoutTaxBps(await readPlatformSetting('payoutTax')) === null) {
    throw new AppError('CONFLICT', 'Confirm the tax on payouts in Selling settings first.');
  }
  const batch = istDayKey(new Date());
  if (!(await queuePayouts({ batch, actorId: viewer.id }))) {
    throw new AppError('CONFLICT', 'Payouts are already being prepared. Wait for them to finish.');
  }
  return { batch };
});

// The bank sent it: the payout is paid, and the workspace's owner is told with the bank's reference.
export const markPayoutPaid = platformAction(MarkPayoutPaid, async ({ payoutId, bankRef, paidOn }, viewer) => {
  if (paidOn > istDayKey(new Date())) {
    const message = 'Choose today or an earlier day.';
    throw new AppError('VALIDATION', message, { paidOn: [message] });
  }
  const payout = await payoutOf(payoutId);
  const on = istDateToDate(paidOn);
  const paid = await inIt(payout.workspaceId, () => markPaid(payout.id, { bankRef, paidOn: on }, viewer.id));
  await db();
  const [workspace, account] = await Promise.all([
    Workspace.findById(payout.workspaceId, { name: 1, slug: 1, ownerId: 1 }).lean(),
    inIt(payout.workspaceId, () => Payout.findById(payout.id).select('account.last4').lean()),
  ]);
  const owner = workspace && (await User.findById(workspace.ownerId, { name: 1, email: 1 }).lean());
  if (!workspace || !owner?.email) return;
  await mailQueue().add(
    'send',
    payoutPaidEmail({
      to: owner.email,
      name: owner.name,
      school: workspace.name,
      amount: formatRupees(paid.net, true),
      bankRef: paid.bankRef,
      on: formatDate(on),
      last4: account?.account.last4 ?? '',
      link: new URL(`/earnings/payouts?w=${workspace.slug}`, env().APP_URL).href,
    }),
    { jobId: `mail-payout-${payout.id}` },
  );
});

// The bank did not send it: its earnings go back into the next run.
export const markPayoutFailed = platformAction(MarkPayoutFailed, async ({ payoutId, failure }, viewer) => {
  const payout = await payoutOf(payoutId);
  await inIt(payout.workspaceId, () => markFailed(payout.id, failure, viewer.id));
});
