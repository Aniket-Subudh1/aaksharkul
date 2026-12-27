import 'server-only';
import { sealData, unsealData } from 'iron-session';
import mongoose from 'mongoose';
import { z } from 'zod';
import { writeAudit } from '@/lib/audit';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { db } from '@/lib/db';
import { payoutTds } from '@/lib/domain/money';
import { payoutBlock, type PayoutBlock } from '@/lib/domain/store';
import { env } from '@/lib/env';
import { AppError } from '@/lib/errors';
import { Earning } from '@/lib/models/earning';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { acrossWorkspaces } from '@/lib/tenancy';

// M21 (STO-10, STO-14): the bank account a workspace is paid to, and its payouts. A payout takes the ledger's lines
// that are due, each once. The account's number and the PAN are kept sealed under a password of their own; screens,
// e-mails, logs and the audit log hold the last four characters. Every function here runs inside one workspace but
// `workspacesDue`.

const HOUR_MS = 3_600_000;
const Details = z.object({ number: z.string().regex(/^\d{9,18}$/), pan: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/) });
export type BankDetails = z.infer<typeof Details>;

function password(): string {
  const { PAYOUT_DETAILS_PASSWORD } = env();
  if (!PAYOUT_DETAILS_PASSWORD)
    throw new AppError('INTEGRATION', 'Bank accounts cannot be saved here yet. Write to us.');
  return PAYOUT_DETAILS_PASSWORD;
}

// Never expires: a payout is made from it months after it was given.
const seal = (details: BankDetails) => sealData(details, { password: password(), ttl: 0 });

// The account number and the PAN in full. Only the payouts job opens them, for the bank's file.
export async function openPayoutAccount(sealed: string): Promise<BankDetails> {
  return Details.parse(await unsealData(sealed, { password: password(), ttl: 0 }));
}

// Saves the account payouts go to, sealed. Payouts to a changed account wait out the hold (72 hours unless the
// superadmin set another), so a stolen sign-in cannot redirect the next run.
export async function savePayoutAccount(
  details: { holder: string; ifsc: string } & BankDetails,
  actorId: string,
  now: Date,
): Promise<{ holdUntil: Date }> {
  await db();
  const [{ holdHours }, sealed, before] = await Promise.all([
    readPlatformSetting('rules'),
    seal({ number: details.number, pan: details.pan }),
    PayoutAccount.findOne({}, { last4: 1, ifsc: 1 }).lean(),
  ]);
  const holdUntil = new Date(now.getTime() + holdHours * HOUR_MS);
  const shown = {
    holder: details.holder,
    ifsc: details.ifsc,
    last4: details.number.slice(-4),
    panLast4: details.pan.slice(-4),
  };
  await mongoose.connection.transaction(async (session) => {
    const saved = await PayoutAccount.findOneAndUpdate(
      {},
      { $set: { ...shown, sealed, changedAt: now, changedBy: actorId, holdUntil } },
      { upsert: true, returnDocument: 'after', session, projection: { _id: 1 } },
    ).lean();
    await writeAudit(
      {
        actorId,
        action: 'payout_account.changed',
        entity: 'payoutAccount',
        entityId: String(saved?._id),
        before: before ? { last4: before.last4, ifsc: before.ifsc } : null,
        after: { last4: shown.last4, ifsc: shown.ifsc, panLast4: shown.panLast4 },
      },
      session,
    );
  });
  return { holdUntil };
}

// The workspaces that have a line due in the ledger and in no payout: the ids alone, read across workspaces by the
// payouts job, which then works inside each.
export async function workspacesDue(now: Date): Promise<string[]> {
  await db();
  const ids = await acrossWorkspaces(() =>
    Earning.distinct('workspaceId', { payoutId: null, payableAt: { $lte: now } }),
  );
  return ids.map(String);
}

// What is due to the workspace in scope now, and whether a run would pay it.
export async function payoutStanding(now: Date): Promise<{ due: number; block: PayoutBlock | null }> {
  await db();
  const [sum, account] = await Promise.all([
    Earning.aggregate<{ due: number }>([
      { $match: { payoutId: null, payableAt: { $lte: now } } },
      { $group: { _id: null, due: { $sum: '$share' } } },
    ]),
    PayoutAccount.findOne({}, { holdUntil: 1 }).lean(),
  ]);
  const due = sum[0]?.due ?? 0;
  return { due, block: payoutBlock({ due, holdUntil: account?.holdUntil ?? null, now }) };
}

export type Prepared = { id: string; gross: number; tds: number; net: number };

// Prepares the workspace's payout of one run, in one transaction: the lines due and in no payout are claimed, and
// the payout's gross is the sum of exactly the lines it took, so a line written a moment later is neither lost nor
// counted twice. A run's second pass finds the workspace already has its payout. Null when nothing is paid, with why.
export async function preparePayoutBatch(
  batch: string,
  tdsBps: number,
  actorId: string,
  now: Date,
): Promise<Prepared | PayoutBlock | 'done'> {
  await db();
  if (await Payout.exists({ batch })) return 'done';
  const [{ block }, account] = await Promise.all([
    payoutStanding(now),
    PayoutAccount.findOne({}, { holder: 1, last4: 1, ifsc: 1, sealed: 1 }).lean(),
  ]);
  if (block) return block;
  if (!account) return 'no_account';
  const _id = new mongoose.Types.ObjectId();
  const prepared = await mongoose.connection.transaction(async (session): Promise<Prepared | null> => {
    await Earning.updateMany({ payoutId: null, payableAt: { $lte: now } }, { $set: { payoutId: _id } }, { session });
    const [taken] = await Earning.aggregate<{ gross: number }>([
      { $match: { payoutId: _id } },
      { $group: { _id: null, gross: { $sum: '$share' } } },
    ]).session(session);
    const gross = taken?.gross ?? 0;
    // A refund written since the look above left nothing to pay: the claim is undone with the transaction.
    if (gross <= 0) {
      await session.abortTransaction();
      return null;
    }
    const tds = payoutTds(gross, tdsBps);
    await Payout.create(
      [
        {
          _id,
          batch,
          gross,
          tdsBps,
          tds,
          net: gross - tds,
          account: { holder: account.holder, last4: account.last4, ifsc: account.ifsc, sealed: account.sealed },
        },
      ],
      { session },
    );
    await writeAudit(
      {
        actorId,
        action: 'payout.prepared',
        entity: 'payout',
        entityId: String(_id),
        after: { batch, gross, tds, net: gross - tds, last4: account.last4 },
      },
      session,
    );
    return { id: String(_id), gross, tds, net: gross - tds };
  });
  return prepared ?? 'nothing';
}

// The bank sent it: the payout is paid, with the bank's reference and the day.
export async function markPaid(
  payoutId: string,
  paid: { bankRef: string; paidOn: Date },
  actorId: string,
): Promise<{ net: number; bankRef: string }> {
  await db();
  const done = await mongoose.connection.transaction(async (session) => {
    const payout = await Payout.findOneAndUpdate(
      { _id: payoutId, status: 'prepared' },
      { $set: { status: 'paid', bankRef: paid.bankRef, paidOn: paid.paidOn } },
      { session, projection: { net: 1, batch: 1 } },
    ).lean();
    if (!payout) return null;
    await writeAudit(
      {
        actorId,
        action: 'payout.paid',
        entity: 'payout',
        entityId: payoutId,
        after: { batch: payout.batch, net: payout.net, bankRef: paid.bankRef },
      },
      session,
    );
    return { net: payout.net };
  });
  if (!done) throw new AppError('CONFLICT', 'This payout is not waiting to be paid.');
  return { net: done.net, bankRef: paid.bankRef };
}

// The bank did not send it: the payout fails and lets go of its lines, which the next run takes again.
export async function markFailed(payoutId: string, failure: string, actorId: string): Promise<void> {
  await db();
  const failed = await mongoose.connection.transaction(async (session) => {
    const payout = await Payout.findOneAndUpdate(
      { _id: payoutId, status: 'prepared' },
      { $set: { status: 'failed', failure } },
      { session, projection: { net: 1, batch: 1 } },
    ).lean();
    if (!payout) return false;
    await Earning.updateMany({ payoutId: payout._id }, { $set: { payoutId: null } }, { session });
    await writeAudit(
      {
        actorId,
        action: 'payout.failed',
        entity: 'payout',
        entityId: payoutId,
        reason: failure,
        after: { batch: payout.batch, net: payout.net },
      },
      session,
    );
    return true;
  });
  if (!failed) throw new AppError('CONFLICT', 'This payout is not waiting to be paid.');
}

export type ToPay = { id: string; holder: string; ifsc: string; net: number; email: string } & BankDetails;

// A run's payouts still to be paid, with the account numbers in full and each owner's e-mail: what the bank's file is
// written from, by the payouts job alone. At most 2,000 a file.
export async function payoutsToPay(batch: string): Promise<ToPay[]> {
  await db();
  const payouts = await acrossWorkspaces(() =>
    Payout.find({ batch, status: 'prepared' }, { workspaceId: 1, net: 1, account: 1 })
      .sort({ _id: 1 })
      .limit(2_000)
      .lean(),
  );
  const workspaces = await Workspace.find({ _id: { $in: payouts.map((p) => p.workspaceId) } }, { ownerId: 1 }).lean();
  const owners = await User.find({ _id: { $in: workspaces.map((w) => w.ownerId) } }, { email: 1 }).lean();
  const emailOf = new Map(owners.map((owner) => [String(owner._id), owner.email ?? '']));
  const ownerOf = new Map(workspaces.map((w) => [String(w._id), emailOf.get(String(w.ownerId)) ?? '']));
  return Promise.all(
    payouts.map(async (payout) => ({
      id: String(payout._id),
      holder: payout.account.holder,
      ifsc: payout.account.ifsc,
      net: payout.net,
      email: ownerOf.get(String(payout.workspaceId)) ?? '',
      ...(await openPayoutAccount(payout.account.sealed)),
    })),
  );
}

// Notes a run's file on each payout it lists, and answers the files those payouts named before, to be deleted.
export async function keepBankFile(batch: string, payoutIds: string[], key: string): Promise<string[]> {
  await db();
  return acrossWorkspaces(async () => {
    const before = await Payout.distinct('fileKey', { batch, _id: { $in: payoutIds }, fileKey: { $gt: '' } });
    await Payout.updateMany({ batch, _id: { $in: payoutIds } }, { $set: { fileKey: key } });
    return before.filter((old) => old !== key);
  });
}
