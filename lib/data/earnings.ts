import 'server-only';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/auth/modules';
import { requireViewer } from '@/lib/auth/session';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { db } from '@/lib/db';
import { financialYearStart, nextPayoutDay, shareSources, shareWeeks, type ShareWeek } from '@/lib/domain/store';
import { istDateToDate, istDayKey, istWeekStart } from '@/lib/domain/time';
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

// The first moment of the month in India that holds `at`.
const monthStart = (at: Date) => istDateToDate(`${istDayKey(at).slice(0, 7)}-01`);

const SALE_STATUSES = ['fulfilled', 'refunding', 'refunded'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export type EarningsSummary = {
  // What the next run would send: lines due and in no payout. Below zero after a refund of a sale already paid out.
  due: number;
  // Sales still inside their learners' refund window.
  inWindow: number;
  // What paid payouts sent since 1 April, and of that since the first of this month.
  paidThisYear: number;
  paidThisMonth: number;
  nextPayout: string;
  refundDays: number;
};

export async function getEarningsSummary(now = new Date()): Promise<EarningsSummary> {
  await seller();
  await db();
  const [rules, unpaid, paid] = await Promise.all([
    readPlatformSetting('rules'),
    Earning.aggregate<{ _id: boolean; share: number }>([
      { $match: { payoutId: null } },
      { $group: { _id: { $lte: ['$payableAt', now] }, share: { $sum: '$share' } } },
    ]),
    Payout.aggregate<{ _id: boolean; net: number }>([
      { $match: { status: 'paid', paidOn: { $gte: financialYearStart(now) } } },
      { $group: { _id: { $gte: ['$paidOn', monthStart(now)] }, net: { $sum: '$net' } } },
    ]),
  ]);
  const thisMonth = paid.find((sum) => sum._id)?.net ?? 0;
  return {
    due: unpaid.find((sum) => sum._id)?.share ?? 0,
    inWindow: unpaid.find((sum) => !sum._id)?.share ?? 0,
    paidThisYear: thisMonth + (paid.find((sum) => !sum._id)?.net ?? 0),
    paidThisMonth: thisMonth,
    nextPayout: nextPayoutDay(now, rules.payoutDay),
    refundDays: rules.refundDays,
  };
}

export type EarningsCharts = {
  // The workspace's share for each of the last 12 weeks, this one last.
  weeks: ShareWeek[];
  // This month in India: each source with how many sales it brought and the share they left.
  month: { source: SaleSource; sales: number; share: number }[];
};

const WEEKS = 12;
const WEEK_MS = 7 * 86_400_000;

// The two charts above the sales (the look approved on 27 Dec 2026): sums of the ledger's own lines, grouped by the
// database from the index on `at` into at most 36 and 3 rows. A sale counts when it was made and a refund when it
// was made; a line added by hand names no source and is in neither chart.
export async function getEarningsCharts(now = new Date()): Promise<EarningsCharts> {
  await seller();
  await db();
  const from = new Date(istDateToDate(istWeekStart(istDayKey(now))).getTime() - (WEEKS - 1) * WEEK_MS);
  const lines = { kind: { $in: ['sale', 'refund'] as const } };
  const [byWeek, byMonth] = await Promise.all([
    Earning.aggregate<{ _id: { week: string; source: SaleSource }; share: number }>([
      { $match: { ...lines, at: { $gte: from, $lte: now } } },
      {
        $group: {
          _id: {
            week: {
              $dateToString: {
                date: { $dateTrunc: { date: '$at', unit: 'week', startOfWeek: 'monday', timezone: 'Asia/Kolkata' } },
                format: '%Y-%m-%d',
                timezone: 'Asia/Kolkata',
              },
            },
            source: '$source',
          },
          share: { $sum: '$share' },
        },
      },
    ]),
    Earning.aggregate<{ _id: SaleSource; share: number; sales: number }>([
      { $match: { ...lines, at: { $gte: monthStart(now), $lte: now } } },
      {
        $group: {
          _id: '$source',
          share: { $sum: '$share' },
          sales: { $sum: { $cond: [{ $eq: ['$kind', 'sale'] }, 1, 0] } },
        },
      },
    ]),
  ]);
  return {
    weeks: shareWeeks(
      byWeek.map((sum) => ({ ...sum._id, share: sum.share })),
      now,
      WEEKS,
    ),
    month: shareSources(byMonth.map((sum) => ({ source: sum._id, share: sum.share, sales: sum.sales }))),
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
