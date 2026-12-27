import 'server-only';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { db } from '@/lib/db';
import { financialYearStart, nextPayoutDay } from '@/lib/domain/store';
import { Earning } from '@/lib/models/earning';
import { Invoice } from '@/lib/models/invoice';
import { Order } from '@/lib/models/order';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import type { PayoutStatus, SaleSource } from '@/lib/schemas/store';

// M21 (STO-14; J7): what a workspace sees of its own sales, earnings and payouts. Live. Whoever holds `store.sales`
// reads them; a learner's phone, State and other purchases are never among them.

export const SALES_PAGE = 10;
export const PAYOUTS_PAGE = 10;

async function seller(): Promise<void> {
  await requireViewer('member');
  await requireModule('store');
  await requireViewer('store.sales');
}

const SALE_STATUSES = ['fulfilled', 'refunding', 'refunded'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export type EarningsSummary = {
  // What the next run would send: lines due and in no payout. Below zero after a refund of a sale already paid out.
  due: number;
  // Sales still inside their learners' refund window.
  inWindow: number;
  // What paid payouts sent since 1 April.
  paidThisYear: number;
  nextPayout: string;
  refundDays: number;
};

export async function getEarningsSummary(): Promise<EarningsSummary> {
  await seller();
  await db();
  const now = new Date();
  const [rules, unpaid, paid] = await Promise.all([
    readPlatformSetting('rules'),
    Earning.aggregate<{ _id: boolean; share: number }>([
      { $match: { payoutId: null } },
      { $group: { _id: { $lte: ['$payableAt', now] }, share: { $sum: '$share' } } },
    ]),
    Payout.aggregate<{ net: number }>([
      { $match: { status: 'paid', paidOn: { $gte: financialYearStart(now) } } },
      { $group: { _id: null, net: { $sum: '$net' } } },
    ]),
  ]);
  return {
    due: unpaid.find((sum) => sum._id)?.share ?? 0,
    inWindow: unpaid.find((sum) => !sum._id)?.share ?? 0,
    paidThisYear: paid[0]?.net ?? 0,
    nextPayout: nextPayoutDay(now, rules.payoutDay),
    refundDays: rules.refundDays,
  };
}

export type SaleRow = {
  ref: string;
  paidAt: Date | null;
  learner: string;
  title: string;
  source: SaleSource;
  share: number;
  status: SaleStatus;
};

// The Sales tab: what was paid for, the newest first, ten a page.
export async function listSales(ask: {
  page: number;
  status?: SaleStatus;
  source?: SaleSource;
}): Promise<{ rows: SaleRow[]; total: number }> {
  await seller();
  await db();
  const filter = {
    status: ask.status ?? { $in: SALE_STATUSES },
    ...(ask.source && { source: ask.source }),
    amount: { $gt: 0 },
  };
  const [orders, total] = await Promise.all([
    // Of the buyer, the name alone is read: never the e-mail or the State.
    Order.find(filter)
      .select('ref paidAt buyer.name title source share status')
      .sort({ _id: -1 })
      .skip((Math.max(ask.page, 1) - 1) * SALES_PAGE)
      .limit(SALES_PAGE)
      .lean(),
    Order.countDocuments(filter),
  ]);
  return {
    total,
    rows: orders.map((order) => ({
      ref: order.ref,
      paidAt: order.paidAt ?? null,
      learner: order.buyer.name,
      title: order.title,
      source: order.source,
      share: order.share,
      status: SALE_STATUSES.find((status) => status === order.status) ?? 'fulfilled',
    })),
  };
}

export type Sale = SaleRow & {
  price: number;
  discount: number;
  coupon: string | null;
  amount: number;
  gst: number;
  fee: number;
  feeBps: number;
  // When its share is due, and whether a payout has taken it.
  payableAt: Date | null;
  paidOut: boolean;
  invoice: string | null;
  refund: { requestedAt: Date; processedAt: Date | null } | null;
};

// One sale, by its number: how its price was split. Not found for another workspace's number.
export async function getSale(ref: string): Promise<Sale> {
  await seller();
  await db();
  const order = await Order.findOne({ ref, status: { $in: SALE_STATUSES }, amount: { $gt: 0 } })
    .select('ref paidAt buyer.name title source share status price discount coupon amount gst fee feeBps refund')
    .lean();
  if (!order) notFound();
  const [line, invoice] = await Promise.all([
    Earning.findOne({ orderId: order._id, kind: 'sale' }, { payableAt: 1, payoutId: 1 }).lean(),
    Invoice.findOne({ orderId: order._id, kind: 'invoice' }, { number: 1 }).lean(),
  ]);
  return {
    ref: order.ref,
    paidAt: order.paidAt ?? null,
    learner: order.buyer.name,
    title: order.title,
    source: order.source,
    share: order.share,
    status: SALE_STATUSES.find((status) => status === order.status) ?? 'fulfilled',
    price: order.price,
    discount: order.discount,
    coupon: order.coupon?.code ?? null,
    amount: order.amount,
    gst: order.gst,
    fee: order.fee,
    feeBps: order.feeBps,
    payableAt: line?.payableAt ?? null,
    paidOut: Boolean(line?.payoutId),
    invoice: invoice?.number ?? null,
    refund: order.refund
      ? { requestedAt: order.refund.requestedAt, processedAt: order.refund.processedAt ?? null }
      : null,
  };
}

export type ShownAccount = {
  holder: string;
  last4: string;
  ifsc: string;
  panLast4: string;
  changedAt: Date;
  // Payouts to it start then.
  holdUntil: Date;
};

// The bank account payouts go to, as it may be shown: never the number or the PAN in full.
export async function getPayoutAccount(): Promise<ShownAccount | null> {
  await seller();
  await db();
  const account = await PayoutAccount.findOne(
    {},
    { holder: 1, last4: 1, ifsc: 1, panLast4: 1, changedAt: 1, holdUntil: 1 },
  ).lean();
  return (
    account && {
      holder: account.holder,
      last4: account.last4,
      ifsc: account.ifsc,
      panLast4: account.panLast4,
      changedAt: account.changedAt,
      holdUntil: account.holdUntil,
    }
  );
}

export type PayoutRow = {
  id: string;
  batch: string;
  gross: number;
  tds: number;
  net: number;
  status: PayoutStatus;
  bankRef: string | null;
  paidOn: Date | null;
  last4: string;
};

// The Payouts tab: the newest first, ten a page.
export async function listPayouts(page: number): Promise<{ rows: PayoutRow[]; total: number }> {
  await seller();
  await db();
  const [payouts, total] = await Promise.all([
    // Of the account, the last four digits alone are read: the sealed details stay where they are.
    Payout.find({})
      .select('batch gross tds net status bankRef paidOn account.last4')
      .sort({ _id: -1 })
      .skip((Math.max(page, 1) - 1) * PAYOUTS_PAGE)
      .limit(PAYOUTS_PAGE)
      .lean(),
    Payout.countDocuments({}),
  ]);
  return {
    total,
    rows: payouts.map((payout) => ({
      id: String(payout._id),
      batch: payout.batch,
      gross: payout.gross,
      tds: payout.tds,
      net: payout.net,
      status: payout.status,
      bankRef: payout.bankRef ?? null,
      paidOn: payout.paidOn ?? null,
      last4: payout.account.last4,
    })),
  };
}
