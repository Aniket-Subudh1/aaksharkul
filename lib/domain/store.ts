import { istDateToDate, istDayKey, istWeekStart, parseIstLocal } from '@/lib/domain/time';
import type {
  Access,
  ComplaintKind,
  InvoiceKind,
  OrderStatus,
  PayoutStatus,
  PlatformSettings,
  Refunder,
  ReviewStatus,
  SaleItem,
  SaleSource,
  StateCode,
} from '@/lib/schemas/store';

// M21: the rules of selling that are not arithmetic on money (`lib/domain/money.ts`). Time is always an argument.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

// STO-07, D13: every sale happens on the workspace's own address, so it is the workspace's own unless the marketplace
// sent this browser there within the window and the person was not already a student there.
export function saleSource(sale: {
  couponUsed: boolean;
  broughtAt: Date | null;
  studentSince: Date | null;
  now: Date;
  days: number;
}): SaleSource {
  if (sale.couponUsed) return 'coupon';
  if (!sale.broughtAt || sale.now.getTime() - sale.broughtAt.getTime() > sale.days * DAY_MS) return 'link';
  return sale.studentSince && sale.studentSince < sale.broughtAt ? 'link' : 'marketplace';
}

// The fee of a sale in basis points, from the percentages the superadmin keeps.
export function feeBpsOf(source: SaleSource, fees: { ownPct: number; marketPct: number }): number {
  return Math.round((source === 'marketplace' ? fees.marketPct : fees.ownPct) * 100);
}

// STO-05: an order only moves forward. Each move is one conditional update from the statuses on its left, so a
// payment confirmed twice, or by the browser, the webhook and the sweep at once, changes the order once.
// `full` (no place left, or the course has ended) and `refundFailed` leave the status as it is and mark the order for a
// person.
export const ORDER_MOVES = {
  captured: { from: ['created', 'failed'], to: 'paid' },
  expired: { from: ['created'], to: 'failed' },
  fulfil: { from: ['paid'], to: 'fulfilled' },
  full: { from: ['paid'], to: 'paid' },
  refund: { from: ['paid', 'fulfilled'], to: 'refunding' },
  refunded: { from: ['refunding'], to: 'refunded' },
  refundFailed: { from: ['refunding'], to: 'refunding' },
} as const satisfies Record<string, { from: readonly OrderStatus[]; to: OrderStatus }>;
export type OrderEvent = keyof typeof ORDER_MOVES;

export function nextStatus(from: OrderStatus, event: OrderEvent): OrderStatus | null {
  const move: { from: readonly OrderStatus[]; to: OrderStatus } = ORDER_MOVES[event];
  return move.from.includes(from) ? move.to : null;
}

// An order of nothing to pay has no gateway to wait for.
export function placedAs(amount: number): OrderStatus {
  return amount > 0 ? 'created' : 'paid';
}

// STO-06: India's financial year, April to March, of the day in India: `26-27`.
export function financialYear(at: Date): string {
  const [year, month] = istDayKey(at).split('-').map(Number);
  const first = month >= 4 ? year : year - 1;
  return `${String(first % 100).padStart(2, '0')}-${String((first + 1) % 100).padStart(2, '0')}`;
}

// The first moment of the financial year a day in India falls in: 1 April there.
export function financialYearStart(at: Date): Date {
  const [year, month] = istDayKey(at).split('-').map(Number);
  return istDateToDate(`${month >= 4 ? year : year - 1}-04-01`);
}

const SERIES: Record<InvoiceKind, string> = { invoice: 'INV', credit_note: 'CRN' };

// CGST rule 46(b): at most 16 characters, consecutive, unique for a financial year.
export function documentNumber(kind: InvoiceKind, year: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999) {
    throw new RangeError(`No number ${seq} in a series of six digits.`);
  }
  return `${SERIES[kind]}/${year}/${String(seq).padStart(6, '0')}`;
}

// Within the seller's State the tax is halved between the Centre and the State, an odd paisa to the Centre; to
// another State it is all integrated tax.
export function taxSplit(
  gst: number,
  sellerState: StateCode,
  buyerState: StateCode,
): { cgst: number; sgst: number; igst: number } {
  if (sellerState !== buyerState) return { cgst: 0, sgst: 0, igst: gst };
  const cgst = Math.floor((gst + 1) / 2);
  return { cgst, sgst: gst - cgst, igst: 0 };
}

// What an invoice, or the credit note for its refund, says of a sale: the value before tax, the tax by its three
// heads, and their sum, which is what the buyer paid.
export function documentAmounts(
  sale: { amount: number; taxable: number; gst: number },
  sellerState: StateCode,
  buyerState: StateCode,
): { taxable: number; cgst: number; sgst: number; igst: number; total: number } {
  if (sale.taxable + sale.gst !== sale.amount) throw new RangeError('The value and its tax do not make the amount.');
  return { taxable: sale.taxable, ...taxSplit(sale.gst, sellerState, buyerState), total: sale.amount };
}

const SOLD_AS: Record<SaleItem, string> = {
  course: 'Online course',
  test: 'Online test',
  series: 'Online test series',
};

// The line of an invoice that says what was sold, and whose it is.
export function saleDescription(item: SaleItem, title: string, workspace: string): string {
  return `${SOLD_AS[item]}: ${title}, by ${workspace}`;
}

// Where what was bought opens for its learner, in the workspace it was bought from.
export function opensAt(bought: { item: SaleItem; itemId: string; offeringId: string | null }): string {
  if (bought.item === 'course') return `/courses/${bought.offeringId ?? ''}`;
  return bought.item === 'series' ? `/tests/series/${bought.itemId}` : `/tests/${bought.itemId}`;
}

// STO-10: why a workspace gets no payout in this run, or null when it gets one: nothing is due, it has given no bank
// account, or its account changed too lately. What is due may be below zero after a refund; it waits for later sales.
export type PayoutBlock = 'nothing' | 'no_account' | 'held';
export function payoutBlock(workspace: { due: number; holdUntil: Date | null; now: Date }): PayoutBlock | null {
  if (workspace.due <= 0) return 'nothing';
  if (!workspace.holdUntil) return 'no_account';
  return workspace.holdUntil.getTime() > workspace.now.getTime() ? 'held' : null;
}

// STO-10: the day in India of the next run of payouts: the weekday the superadmin keeps (0 is Sunday), today if
// today is that day.
export function nextPayoutDay(now: Date, weekday: number): string {
  const today = istDateToDate(istDayKey(now));
  // The weekday in India of a moment that is midnight there: the same day's noon in UTC is the same weekday.
  const here = new Date(today.getTime() + 12 * HOUR_MS).getUTCDay();
  return istDayKey(new Date(today.getTime() + ((weekday - here + 7) % 7) * DAY_MS + 12 * HOUR_MS));
}

export type ShareWeek = { week: string; own: number; market: number };
type Summed = { source: SaleSource; share: number };

// STO-14 (the Earnings chart): the workspace's share for each of the last `count` weeks, this one last. A week starts
// on Monday in India and is named by that day. `own` is what the workspace's own link and its coupons brought, `market`
// what the marketplace brought; a refund counts in the week it was made, so a week can stand below nothing. A week
// with no line stands at nothing; a sum of an older week is left out.
export function shareWeeks(sums: readonly (Summed & { week: string })[], now: Date, count = 12): ShareWeek[] {
  const last = istDateToDate(istWeekStart(istDayKey(now))).getTime() + 12 * HOUR_MS;
  return Array.from({ length: count }, (_, i) => {
    const week = istDayKey(new Date(last - (count - 1 - i) * 7 * DAY_MS));
    const of = (market: boolean) =>
      sums
        .filter((sum) => sum.week === week && (sum.source === 'marketplace') === market)
        .reduce((total, sum) => total + sum.share, 0);
    return { week, own: of(false), market: of(true) };
  });
}

const SOURCE_ORDER = ['link', 'coupon', 'marketplace'] as const;

// STO-14: where a period's sales came from, always in the same order and with nothing for a source that brought none.
export function shareSources(
  sums: readonly (Summed & { sales: number })[],
): { source: SaleSource; sales: number; share: number }[] {
  return SOURCE_ORDER.map((source) => {
    const found = sums.filter((sum) => sum.source === source);
    return {
      source,
      sales: found.reduce((total, sum) => total + sum.sales, 0),
      share: found.reduce((total, sum) => total + sum.share, 0),
    };
  });
}

// One day's paid orders from one source, as the database sums them: the day in India, how many, what buyers paid,
// the platform's fee in it, and the gateway's own charge.
export type SalesSum = {
  day: string;
  source: SaleSource;
  orders: number;
  amount: number;
  fee: number;
  gatewayFee: number;
};

// The console's figures of what was sold (M21 Q37), from sums of the orders that were paid for and still stand. The
// last `count` days in India, today last, a day with no order at nothing; today by itself; and this calendar month in
// India: where its sales came from, always in the same order, and the platform's margin, its fee less what the
// gateway charged. A sum of an older day is left out.
export function salesFigures(
  sums: readonly SalesSum[],
  now: Date,
  count = 30,
): {
  days: { day: string; orders: number; amount: number }[];
  today: { orders: number; amount: number };
  month: { sources: { source: SaleSource; orders: number; amount: number }[]; margin: number };
} {
  const noon = istDateToDate(istDayKey(now)).getTime() + 12 * HOUR_MS;
  const total = (found: readonly SalesSum[]) => ({
    orders: found.reduce((n, sum) => n + sum.orders, 0),
    amount: found.reduce((n, sum) => n + sum.amount, 0),
  });
  const days = Array.from({ length: count }, (_, i) => {
    const day = istDayKey(new Date(noon - (count - 1 - i) * DAY_MS));
    return { day, ...total(sums.filter((sum) => sum.day === day)) };
  });
  const today = istDayKey(now);
  const month = sums.filter((sum) => sum.day.slice(0, 7) === today.slice(0, 7) && sum.day <= today);
  return {
    days,
    today: total(sums.filter((sum) => sum.day === today)),
    month: {
      sources: SOURCE_ORDER.map((source) => ({ source, ...total(month.filter((sum) => sum.source === source)) })),
      margin: month.reduce((n, sum) => n + sum.fee - sum.gatewayFee, 0),
    },
  };
}

// What the platform keeps of one order: its fee less the gateway's own charge.
export function marginOf(order: { fee: number; gatewayFee: number }): number {
  return order.fee - order.gatewayFee;
}

// One run of payouts in sum, from the database's sums by status: how many payouts, what they hold, the tax held back
// and what is sent, and how many are marked paid or failed.
export function sumPayouts(
  sums: readonly { status: PayoutStatus; payouts: number; gross: number; tds: number; net: number }[],
): { payouts: number; gross: number; tds: number; net: number; paid: number; failed: number } {
  const add = (pick: (sum: (typeof sums)[number]) => number) => sums.reduce((n, sum) => n + pick(sum), 0);
  return {
    payouts: add((sum) => sum.payouts),
    gross: add((sum) => sum.gross),
    tds: add((sum) => sum.tds),
    net: add((sum) => sum.net),
    paid: add((sum) => (sum.status === 'paid' ? sum.payouts : 0)),
    failed: add((sum) => (sum.status === 'failed' ? sum.payouts : 0)),
  };
}

// How near a complaint's time is (§10.10): past it, within a day of it (told in hours and minutes), or further off.
export function actBy(resolveBy: Date, now: Date): { state: 'late' | 'soon' | 'later'; minutes: number } {
  const minutes = Math.floor((resolveBy.getTime() - now.getTime()) / 60_000);
  return { state: minutes < 0 ? 'late' : minutes < 24 * 60 ? 'soon' : 'later', minutes: Math.max(minutes, 0) };
}

// The rate of tax held back from payouts, in basis points, once the accountant has confirmed it; null until then,
// and then no payout is prepared.
export function payoutTaxBps(setting: { confirmed: boolean; ratePct: number | null }): number | null {
  return setting.confirmed && setting.ratePct !== null ? Math.round(setting.ratePct * 100) : null;
}

// What the bank's statement shows beside a payout, and we look it up by: `AKP-20261228-9F3A1C`.
export function payoutReference(batch: string, payoutId: string): string {
  return `AKP-${batch.replaceAll('-', '')}-${payoutId.slice(-6).toUpperCase()}`;
}

// STO-09: the learner's window. A sale's share is due to the workspace from the same moment.
export function refundableUntil(paidAt: Date, days: number): Date {
  return new Date(paidAt.getTime() + days * DAY_MS);
}

export function canRefund(now: Date, paidAt: Date, days: number): boolean {
  return now < refundableUntil(paidAt, days);
}

// The gateway refunds no payment over six months old; 180 days is inside the shortest six months.
const GATEWAY_REFUND_MS = 180 * DAY_MS;

export type RefundRefusal = 'window' | 'started' | 'paid_out' | 'old';

// STO-09, STO-18: why this person cannot give the money back now, or null when they can. The learner has the window,
// and for a test or a series only until one of its tests was started; the workspace has until a payout took the
// sale; the superadmin and the system have as long as the gateway refunds.
export function refundBy(
  who: Refunder,
  sale: { now: Date; paidAt: Date; days: number; item: SaleItem; started: boolean; inPayout: boolean },
): RefundRefusal | null {
  if (sale.now.getTime() - sale.paidAt.getTime() > GATEWAY_REFUND_MS) return 'old';
  if (who === 'buyer') {
    if (!canRefund(sale.now, sale.paidAt, sale.days)) return 'window';
    return sale.item !== 'course' && sale.started ? 'started' : null;
  }
  return who === 'workspace' && sale.inPayout ? 'paid_out' : null;
}

// A third refund in 90 days is not given by the machine: a person looks at it.
export function needsReview(refundsInLast90Days: number): boolean {
  return refundsInLast90Days >= 3;
}

type Amounts = { amount: number; gst: number; taxable: number; fee: number; share: number };

// The ledger is only added to: a refund is the sale's line again with every amount below zero.
export function refundLine(sale: Amounts): Amounts {
  return {
    amount: 0 - sale.amount,
    gst: 0 - sale.gst,
    taxable: 0 - sale.taxable,
    fee: 0 - sale.fee,
    share: 0 - sale.share,
  };
}

type Rated = { status: ReviewStatus; rating: number } | null;

// STO-11: what a change of one review does to its page's rating. Only a published review counts, so a review held
// for a look, hidden, or not yet written adds nothing. `before` and `after` are the review as it was and as it is.
export function ratingShift(before: Rated, after: Rated): { sum: number; count: number } {
  const part = (review: Rated) =>
    review?.status === 'published' ? { sum: review.rating, count: 1 } : { sum: 0, count: 0 };
  return { sum: part(after).sum - part(before).sum, count: part(after).count - part(before).count };
}

const WEB_ADDRESS = /https?:|www\.|\b[\w-]+\.(?:com|in|org|net|co|io|me|app|info|edu|xyz|link|ly|gg|tv)\b/i;
const EMAIL = /\S+@\S+\.\S+/;
const PHONE = /(?:\d[\s-]?){10,}/;

// STO-11: a review that carries a web address, an e-mail address or a phone number waits for a person.
export function needsCheck(text: string): boolean {
  return WEB_ADDRESS.test(text) || EMAIL.test(text) || PHONE.test(text);
}

// STO-21: the IT Rules' times for a report, by what it is about.
const REPORT_HOURS: Record<Exclude<ComplaintKind, 'sale'>, number> = {
  private: 2,
  order: 3,
  unlawful: 36,
  pretends: 36,
  copied: 7 * 24,
  other: 7 * 24,
};

// A complaint about a purchase is settled within a month (E-Commerce Rules, rule 4): the same day of the next month
// in India, or that month's last day, to the end of it.
export function resolveBy(kind: ComplaintKind, receivedAt: Date): Date {
  if (kind !== 'sale') return new Date(receivedAt.getTime() + REPORT_HOURS[kind] * HOUR_MS);
  const [year, month, day] = istDayKey(receivedAt).split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  const date = `${next.toISOString().slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`;
  return parseIstLocal(`${date}T23:59`);
}

// STO-13, D12: everything the store needs before it opens, in the superadmin's words and in the order of the
// settings page, each with the section that holds it and whether it is there. Nothing is ever filled in for the owner.
export type StoreNeed = {
  name: string;
  section: 'seller' | 'grievance' | 'tax' | 'policies' | 'gateway';
  given: boolean;
};

// What the store asks of the platform's settings: the rest of them (rules, fees, the add-on's price) never close it.
export type StoreSettings = Pick<PlatformSettings, 'seller' | 'grievance' | 'tax' | 'policies'>;

export function storeNeeds(settings: StoreSettings, paymentsConfigured: boolean): StoreNeed[] {
  const { seller, grievance, tax, policies } = settings;
  const needed: [string, StoreNeed['section'], boolean][] = [
    ['seller’s legal name', 'seller', seller.legalName !== ''],
    ['seller’s address', 'seller', seller.address !== ''],
    ['seller’s State', 'seller', seller.state !== ''],
    ['GSTIN', 'seller', seller.gstin !== ''],
    ['support e-mail', 'seller', seller.email !== ''],
    ['support phone', 'seller', seller.phone !== ''],
    ['grievance officer’s name', 'grievance', grievance.name !== ''],
    ['grievance officer’s designation', 'grievance', grievance.designation !== ''],
    ['grievance officer’s e-mail', 'grievance', grievance.email !== ''],
    ['grievance officer’s phone', 'grievance', grievance.phone !== ''],
    ['grievance officer’s address', 'grievance', grievance.address !== ''],
    ['service code', 'tax', tax.sac !== ''],
    ['accountant’s confirmation', 'tax', tax.confirmed],
    ['accountant’s confirmation date', 'tax', !tax.confirmed || tax.confirmedOn !== ''],
    ['terms of use', 'policies', policies.terms.doc !== null],
    ['teacher terms', 'policies', policies.teachers.doc !== null],
    ['refund policy', 'policies', policies.refunds.doc !== null],
    ['privacy notice', 'policies', policies.privacy.doc !== null],
    ['payment gateway', 'gateway', paymentsConfigured],
  ];
  return needed.map(([name, section, given]) => ({ name, section, given }));
}

// What is still missing. The store is open when the list is empty.
export function storeMissing(settings: StoreSettings, paymentsConfigured: boolean): string[] {
  return storeNeeds(settings, paymentsConfigured).flatMap((need) => (need.given ? [] : [need.name]));
}

// STO-19, D22: who of a workspace's people count toward what is free by hand. A person counts when they are an active
// student there (staff and someone a test's link let in are not), are in at least one running course, test or series
// that no sale gave them, and never bought anything there, a free thing included. Answers their ids.
export function handAdded(
  people: readonly { id: string; student: boolean; byHand: boolean; bought: boolean }[],
): string[] {
  return people.filter((person) => person.student && person.byHand && !person.bought).map((person) => person.id);
}

// The most students a workspace may hold by hand without paying: what the superadmin set, else 100, and for a
// University, whose price is not set yet (Q33), no limit (null).
export function handLimitOf(workspace: { kind: string; handLimit?: number | null }): number | null {
  if (workspace.handLimit !== undefined) return workspace.handLimit;
  return workspace.kind === 'university' ? null : 100;
}

// Whether `adding` more people who would count fit under the limit, asked when people are added and never when they
// sign in. Refused as a whole: at 98 of 100, three do not go in and two would. Nobody already there is taken out,
// so a workspace over its limit simply adds nobody new.
export function handRoom(limit: number | null, counted: number, adding: number): { fits: boolean; room: number } {
  if (limit === null || adding <= 0)
    return { fits: true, room: limit === null ? adding : Math.max(0, limit - counted) };
  const room = Math.max(0, limit - counted);
  return { fits: adding <= room, room };
}

// An access as it is stored, read back as one of its three kinds.
export function accessFrom(stored: { kind: string; days?: number | null; until?: string | null }): Access {
  if (stored.kind === 'days') return { kind: 'days', days: stored.days ?? 1 };
  if (stored.kind === 'until') return { kind: 'until', until: stored.until ?? '' };
  return { kind: 'always' };
}

// STO-16: the last moment what was bought is open, or null for always. A number of days runs to the end of that
// day in India, counted from the day of buying; `until` to the end of the day named.
export function accessUntil(access: Access, paidAt: Date): Date | null {
  if (access.kind === 'always') return null;
  const day =
    access.kind === 'until'
      ? istDateToDate(access.until).getTime()
      : istDateToDate(istDayKey(paidAt)).getTime() + access.days * DAY_MS;
  return new Date(day + DAY_MS - 1);
}

// STO-07: a coupon's last day runs to the end of that day in India.
export function couponEnd(day: string): Date {
  return new Date(istDateToDate(day).getTime() + DAY_MS - 1);
}

export type CouponState = 'running' | 'ended' | 'expired' | 'used_up';

// A coupon gives its discount while it runs: not ended by hand, not past its last moment, and with a use left.
export function couponState(
  coupon: { active: boolean; endsAt?: Date | null; uses: number; maxUses?: number | null },
  now: Date,
): CouponState {
  if (!coupon.active) return 'ended';
  if (coupon.endsAt && coupon.endsAt.getTime() < now.getTime()) return 'expired';
  if (typeof coupon.maxUses === 'number' && coupon.uses >= coupon.maxUses) return 'used_up';
  return 'running';
}
