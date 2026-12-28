import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { replyToComplaint } from '@/app/(platform)/platform/complaints/actions';
import { getPlatformSettings } from '@/lib/data/platform-settings';
import {
  batchTotals,
  COMPLAINTS_PAGE,
  getAnyOrder,
  getAnyPayout,
  getComplaint,
  getComplaintFigures,
  getOrderFigures,
  listAllOrders,
  listComplaints,
  listReviewsToModerate,
  ORDERS_PAGE,
} from '@/lib/data/platform-store';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { payoutReference } from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { Complaint } from '@/lib/models/complaint';
import { Earning } from '@/lib/models/earning';
import { Invoice } from '@/lib/models/invoice';
import { Order } from '@/lib/models/order';
import { Payout } from '@/lib/models/payout';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Review } from '@/lib/models/review';
import { User } from '@/lib/models/user';
import { computeQueue, mailQueue } from '@/lib/queue';
import { ORDER_PROBLEMS, STORE_LIMITS } from '@/lib/schemas/store';
import { withWorkspace } from '@/lib/tenancy';
import { form, makeUser, newId, signInAs, TEST_WORKSPACE_ID } from '../factories';

// M21 T20 (STO-09, STO-10, STO-11, STO-13; J8, J9, J12; Q37): what the superadmin's console reads of selling, in
// every workspace, and the answer to a complaint. Each read is the superadmin's alone.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// 27 Dec 2026, 11:30 in India.
const NOW = new Date('2026-12-27T06:00:00Z');

let superadmin: Awaited<ReturnType<typeof makeUser>>;
let stranger: Awaited<ReturnType<typeof makeUser>>;
let far = { id: '' };

type Made = {
  workspaceId?: string;
  buyer?: { _id: Types.ObjectId; name: string; email: string };
  learner?: { _id: Types.ObjectId };
  status?: 'created' | 'paid' | 'fulfilled' | 'refunding' | 'refunded' | 'failed';
  problem?: 'amount' | 'full' | 'refund';
  asked?: Date;
  paidAt?: Date | null;
  source?: 'link' | 'coupon' | 'marketplace';
  amount?: number;
  fee?: number;
  gatewayFee?: number;
};

// An order as the checkout and the webhook leave it: ₹499 by the workspace's own link unless said otherwise.
async function order(over: Made = {}) {
  const buyer = over.buyer ?? (await makeUser());
  const amount = over.amount ?? 49_900;
  const status = over.status ?? 'fulfilled';
  const paidAt = over.paidAt === undefined ? (status === 'created' || status === 'failed' ? null : NOW) : over.paidAt;
  return withWorkspace(over.workspaceId ?? TEST_WORKSPACE_ID, () =>
    Order.create({
      ref: codeFromBytes(randomBytes(10)),
      listingId: newId(),
      item: 'course',
      itemId: newId(),
      offeringId: newId(),
      access: { kind: 'always' },
      title: 'Physics Basics',
      buyerId: buyer._id,
      learnerId: (over.learner ?? buyer)._id,
      buyer: { name: buyer.name, email: buyer.email, state: 'OD' },
      source: over.source ?? 'link',
      price: amount,
      discount: 0,
      amount,
      gstBps: 1_800,
      feeBps: 500,
      taxable: 42_288,
      gst: 7_612,
      fee: over.fee ?? 2_114,
      share: 40_174,
      status,
      ...(over.problem && { problem: over.problem }),
      ...(paidAt && { paidAt }),
      ...(over.asked && { refund: { requestedAt: over.asked, by: 'buyer' } }),
      ...(amount > 0 && {
        gateway: {
          orderId: `order_Co${randomBytes(6).toString('hex')}`,
          paymentId: `pay_Co${randomBytes(6).toString('hex')}`,
          method: 'upi',
          fee: over.gatewayFee ?? 1_178,
        },
      }),
      consent: { terms: 1, refunds: 1, privacy: 1, at: NOW },
    }),
  );
}

// A complaint or a report as it is kept: received an hour ago, open, to be settled in twenty days unless said.
const complained = (over: Record<string, unknown> = {}) =>
  Complaint.create({
    number: `CMP-${codeFromBytes(randomBytes(10))}`,
    kind: 'sale',
    name: 'Riya Das',
    email: 'riya@example.test',
    text: 'The video does not play.',
    receivedAt: new Date(NOW.getTime() - HOUR),
    resolveBy: new Date(NOW.getTime() + 20 * DAY),
    ...over,
  });

beforeAll(async () => {
  await db();
  await Promise.all([Order, Complaint, Payout, Review].map((model) => model.createIndexes()));
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
  stranger = await makeUser({ presets: ['owner'] });
  const owner = await makeUser({ presets: ['owner'] });
  far = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Far School');
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

beforeEach(async () => {
  // Every workspace's, through the collections themselves: each test starts from none.
  await Promise.all(
    [Order, Payout, Earning, Review, Complaint, Invoice].map((model) => model.collection.deleteMany({})),
  );
});

describe('the settings of selling, read live (J9)', () => {
  it('gives every section as stored, the day each was changed, and what the store still needs', async () => {
    const changed = new Date('2026-12-20T05:00:00Z');
    await PlatformSetting.updateOne(
      { _id: 'seller' },
      { $set: { value: { legalName: 'Devsomeware Private Limited' }, updatedBy: newId(), updatedAt: changed } },
      { upsert: true },
    );
    await signInAs(superadmin);
    const { values, changedAt, needs } = await getPlatformSettings();
    expect(values.seller).toMatchObject({ legalName: 'Devsomeware Private Limited', gstin: '' });
    // Nothing is filled in for the owner; the rules and the fees start at the numbers he chose.
    expect(values.rules).toEqual({ refundDays: 7, linkDays: 7, payoutDay: 1, holdHours: 72 });
    expect(values.fees).toEqual({ ownPct: 5, marketPct: 20 });
    expect(changedAt.seller).toEqual(changed);
    expect(changedAt.grievance).toBeUndefined();
    expect(needs).toHaveLength(19);
    expect(needs.find((need) => need.name === 'seller’s legal name')).toMatchObject({ section: 'seller', given: true });
    expect(needs.find((need) => need.name === 'GSTIN')).toMatchObject({ given: false });
    await signInAs(stranger);
    await expect(getPlatformSettings()).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('the orders of every workspace (J8, STO-09)', () => {
  it('lists what needs a person, the refunds that wait, or everything; and finds an order or a buyer', async () => {
    const riya = await makeUser();
    const plain = await order({ buyer: riya });
    const askedFirst = await order({ asked: new Date(NOW.getTime() - 6 * HOUR) });
    const differs = await order({ buyer: riya, status: 'paid', problem: 'amount' });
    const refused = await order({ status: 'refunding', problem: 'refund', asked: new Date(NOW.getTime() - DAY) });
    const askedLater = await order({ asked: new Date(NOW.getTime() - HOUR) });
    const givenUp = await order({ status: 'failed' });
    const elsewhere = await order({ workspaceId: far.id });
    await signInAs(superadmin);
    const refs = (rows: { ref: string }[]) => rows.map((row) => row.ref);

    // What needs a person, the newest first.
    const attention = await listAllOrders({ show: 'attention', page: 1 });
    expect([attention.total, refs(attention.rows)]).toEqual([2, [refused.ref, differs.ref]]);
    expect(attention.rows[1]).toMatchObject({ status: 'paid', problem: 'amount', asked: false, amount: 49_900 });
    expect(attention.rows[0]).toMatchObject({ status: 'refunding', problem: 'refund', asked: false });
    // The refunds learners asked for that wait, the longest wait first, whichever order was placed first. One the
    // gateway is already at is not waiting.
    const requests = await listAllOrders({ show: 'requests', page: 1 });
    expect([requests.total, refs(requests.rows)]).toEqual([2, [askedFirst.ref, askedLater.ref]]);
    expect(requests.rows[0]).toMatchObject({ asked: true, problem: null });
    // Everything, the newest first, each with whose it is.
    const all = await listAllOrders({ show: 'all', page: 1 });
    expect(refs(all.rows)).toEqual(refs([elsewhere, givenUp, askedLater, refused, differs, askedFirst, plain]));
    expect(all.total).toBe(7);
    expect(all.rows[0]?.workspace).toEqual({ id: far.id, name: 'Far School' });
    expect(all.rows[6]).toMatchObject({
      buyer: { name: riya.name, email: riya.email },
      workspace: { name: 'Test workspace' },
      status: 'fulfilled',
    });

    // An order number, however it is typed, whatever is shown; then the e-mail of an account, exact.
    expect(
      refs((await listAllOrders({ q: ` ${givenUp.ref.toLowerCase()} `, show: 'attention', page: 1 })).rows),
    ).toEqual([givenUp.ref]);
    const hers = await listAllOrders({ q: riya.email.toUpperCase(), show: 'requests', page: 1 });
    expect([hers.total, refs(hers.rows)]).toEqual([2, [differs.ref, plain.ref]]);
    expect(await listAllOrders({ q: 'nobody@example.test', show: 'all', page: 1 })).toEqual({ rows: [], total: 0 });
    expect(await listAllOrders({ q: riya.email.slice(0, 5), show: 'all', page: 1 })).toEqual({ rows: [], total: 0 });

    // Ten a page.
    expect(ORDERS_PAGE).toBe(10);
    for (let i = 0; i < 6; i++) await order({ problem: 'full', status: 'paid' });
    for (let i = 0; i < 4; i++) await order({ problem: 'refund', status: 'refunding' });
    const first = await listAllOrders({ show: 'attention', page: 1 });
    const second = await listAllOrders({ show: 'attention', page: 2 });
    expect([first.total, first.rows.length, refs(second.rows)]).toEqual([12, 10, [refused.ref, differs.ref]]);

    await signInAs(stranger);
    await expect(listAllOrders({ show: 'all', page: 1 })).rejects.toMatchObject(NOT_FOUND);
    await expect(getAnyOrder(plain.ref)).rejects.toMatchObject(NOT_FOUND);
    await expect(getOrderFigures(NOW)).rejects.toMatchObject(NOT_FOUND);
  });

  it('gives every fact of one order, with what the platform keeps of it', async () => {
    const meera = await makeUser();
    const son = await makeUser();
    const gift = await order({ workspaceId: far.id, buyer: meera, learner: son });
    await Invoice.create({
      kind: 'invoice',
      number: `INV/26-27/${String(Math.floor(Math.random() * 900_000) + 100_000)}`,
      financialYear: '26-27',
      orderId: gift._id,
      workspaceId: far.id,
      buyerId: meera._id,
      issuedAt: NOW,
      seller: {
        legalName: 'Devsomeware Private Limited',
        address: 'Bhubaneswar',
        state: 'OD',
        gstin: '21ABCDE1234F1Z5',
      },
      buyer: { name: meera.name, email: meera.email, state: 'OD' },
      sac: '999293',
      description: 'Online course: Physics Basics',
      placeOfSupply: 'OD',
      taxable: 42_288,
      cgst: 3_806,
      sgst: 3_806,
      igst: 0,
      total: 49_900,
      rateBps: 1_800,
    });
    const waiting = await order({ status: 'created' });
    await signInAs(superadmin);
    const read = await getAnyOrder(gift.ref);
    expect(read).toMatchObject({
      ref: gift.ref,
      title: 'Physics Basics',
      item: 'course',
      workspace: { id: far.id, name: 'Far School' },
      buyer: { name: meera.name, email: meera.email },
      state: 'OD',
      gift: true,
      source: 'link',
      coupon: null,
      price: 49_900,
      amount: 49_900,
      gst: 7_612,
      feeBps: 500,
      fee: 2_114,
      share: 40_174,
      status: 'fulfilled',
      problem: null,
      asked: false,
      // The fee of 2,114 less the gateway's 1,178.
      margin: 936,
      paidAt: NOW,
      refund: null,
      creditNote: null,
    });
    expect(read?.gateway).toMatchObject({ method: 'upi', fee: 1_178 });
    expect(read?.invoice).toMatch(/^INV\/26-27\/\d{6}$/);
    // Not yet paid for: nothing is kept, nobody else's invoice is its own.
    expect(await getAnyOrder(waiting.ref)).toMatchObject({ gift: false, margin: null, paidAt: null, invoice: null });
    expect(await getAnyOrder('AAAAA-AAAAA')).toBeNull();
  });

  it('sums what was sold by India’s days, this month by where it came from, and what waits', async () => {
    const paid = (iso: string, over: Made = {}) => order({ paidAt: new Date(iso), ...over });
    // Today, 27 Dec in India: ₹499 by own link, ₹499 the marketplace brought (paid, still being given), and ₹100
    // paid in the first second of the day there.
    await paid('2026-12-27T05:00:00Z');
    await paid('2026-12-27T03:00:00Z', { status: 'paid', source: 'marketplace', fee: 8_458 });
    await paid('2026-12-26T18:30:00Z', { amount: 10_000, fee: 424, gatewayFee: 236 });
    // Yesterday there: ₹399.20 with a coupon, in the last second of the day.
    await paid('2026-12-26T18:29:59Z', { source: 'coupon', amount: 39_920, fee: 1_691, gatewayFee: 942 });
    // The first of the month, and the last day of the one before: in the thirty days, not in December.
    await paid('2026-11-30T18:30:00Z');
    await paid('2026-11-30T18:29:59Z', { workspaceId: far.id, source: 'marketplace', fee: 8_458 });
    // Counted nowhere: refunded, on its way back, free, never paid, older than thirty days, paid after "now".
    await paid('2026-12-27T04:00:00Z', { status: 'refunded' });
    await paid('2026-12-27T04:00:00Z', { status: 'refunding', problem: 'refund' });
    await paid('2026-12-27T04:00:00Z', { amount: 0 });
    await order({ status: 'created' });
    await paid('2026-11-27T10:00:00Z');
    await paid('2026-12-27T06:00:01Z');
    await order({ status: 'paid', problem: 'amount', paidAt: new Date('2026-12-20T06:00:00Z') });
    await order({ asked: new Date('2026-12-27T01:00:00Z'), paidAt: new Date('2026-12-10T06:00:00Z') });
    await order({ asked: new Date('2026-12-26T09:00:00Z'), paidAt: new Date('2026-12-10T06:00:00Z') });
    await signInAs(superadmin);
    const figures = await getOrderFigures(NOW);
    // 49,900 + 49,900 + 10,000 = 109,800 from three orders.
    expect(figures.today).toEqual({ orders: 3, amount: 109_800 });
    expect(figures.days).toHaveLength(30);
    expect(figures.days[0]).toEqual({ day: '2026-11-28', orders: 0, amount: 0 });
    expect(figures.days[2]).toEqual({ day: '2026-11-30', orders: 1, amount: 49_900 });
    expect(figures.days[3]).toEqual({ day: '2026-12-01', orders: 1, amount: 49_900 });
    expect(figures.days[28]).toEqual({ day: '2026-12-26', orders: 1, amount: 39_920 });
    expect(figures.days[29]).toEqual({ day: '2026-12-27', orders: 3, amount: 109_800 });
    // December by own link: today's 49,900 and 10,000, the 1st's 49,900, and three of 49,900 paid on the 10th and the
    // 20th: 259,500 from six.
    expect(figures.month.sources).toEqual([
      { source: 'link', orders: 6, amount: 259_500 },
      { source: 'coupon', orders: 1, amount: 39_920 },
      { source: 'marketplace', orders: 1, amount: 49_900 },
    ]);
    // Fees: own link 5 × 2,114 + 424 = 10,994; coupon 1,691; marketplace 8,458: 21,143. The gateway: 5 × 1,178 + 236
    // = 6,126; 942; 1,178: 8,246. Kept: 12,897.
    expect(figures.month.margin).toBe(12_897);
    expect(figures.attention).toEqual({ amount: 1, full: 0, ended: 0, refund: 1 });
    expect(figures.requests).toEqual({ total: 2, oldest: new Date('2026-12-26T09:00:00Z') });
  });
});

describe('the indexes the console reads orders by (law 5)', () => {
  it('finds what needs a person, the refunds that wait and the paid orders of a month through their own indexes', async () => {
    for (let i = 0; i < 30; i++) await order({ paidAt: new Date(NOW.getTime() - i * DAY) });
    await order({ status: 'paid', problem: 'amount' });
    await order({ asked: NOW });
    // The plan the database chose, wherever the answer keeps it; the plans it turned down are left out.
    const chosen = (value: unknown): unknown[] =>
      typeof value !== 'object' || value === null
        ? []
        : Object.entries(value).flatMap(([key, inner]) => (key === 'winningPlan' ? [inner] : chosen(inner)));
    const planOf = async (explained: unknown) => JSON.stringify(chosen(await explained));
    const attention = await planOf(
      Order.collection
        .find({ problem: { $in: [...ORDER_PROBLEMS] } })
        .sort({ _id: -1 })
        .explain('queryPlanner'),
    );
    expect(attention).toContain('"indexName":"problem_1__id_-1_any"');
    expect(attention).not.toContain('"stage":"COLLSCAN"');
    // The values of `problem` merged in the index's own order: nothing is sorted in memory.
    expect(attention).not.toContain('"stage":"SORT"');
    const waiting = await planOf(
      Order.collection
        .find({ status: 'fulfilled', 'refund.requestedAt': { $exists: true } })
        .sort({ 'refund.requestedAt': 1 })
        .explain('queryPlanner'),
    );
    expect(waiting).toContain('"indexName":"refund.requestedAt_1_waiting"');
    expect(waiting).not.toContain('"stage":"SORT"');
    const sums = await planOf(
      Order.collection
        .aggregate([
          {
            $match: {
              paidAt: { $gte: new Date(NOW.getTime() - 31 * DAY), $lte: NOW },
              status: { $in: ['paid', 'fulfilled'] },
              amount: { $gt: 0 },
            },
          },
          {
            $group: {
              _id: { day: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d' } }, source: '$source' },
              amount: { $sum: '$amount' },
              fee: { $sum: '$fee' },
              gatewayFee: { $sum: { $ifNull: ['$gateway.fee', 0] } },
            },
          },
        ])
        .explain('queryPlanner'),
    );
    expect(sums).toContain('"indexName":"paidAt_1_sums"');
    // Read from the index alone: no order is fetched.
    expect(sums).not.toContain('"stage":"FETCH"');
    expect(sums).not.toContain('"stage":"COLLSCAN"');
  });
});

describe('a run of payouts and one payout (J8)', () => {
  const sent = (workspaceId: string, batch: string, gross: number, over: Record<string, unknown> = {}) =>
    withWorkspace(workspaceId, () =>
      Payout.create({
        batch,
        gross,
        tdsBps: 100,
        tds: Math.round(gross / 100),
        net: gross - Math.round(gross / 100),
        account: { holder: 'Asha Verma', last4: '0123', ifsc: 'HDFC0001234', sealed: 'sealed-account-number' },
        ...over,
      }),
    );

  it('sums one run by how each payout stands, with its file and whether it is still being prepared', async () => {
    await sent(TEST_WORKSPACE_ID, '2026-12-21', 50_000, { fileKey: 'payouts/2026-12-21/file.csv' });
    await sent(far.id, '2026-12-21', 70_000, { status: 'paid', bankRef: 'SBIN1', paidOn: NOW });
    await sent(far.id, '2026-12-28', 9_000, { status: 'failed', failure: 'Account closed.' });
    await signInAs(superadmin);
    // 50,000 + 70,000 = 120,000; 500 + 700 held back; 118,800 to send.
    expect(await batchTotals('2026-12-21')).toEqual({
      payouts: 2,
      gross: 120_000,
      tds: 1_200,
      net: 118_800,
      paid: 1,
      failed: 0,
      fileKey: 'payouts/2026-12-21/file.csv',
      run: null,
    });
    expect(await batchTotals('2026-12-28')).toMatchObject({ payouts: 1, net: 8_910, failed: 1, fileKey: null });
    expect(await batchTotals('2026-12-14')).toMatchObject({ payouts: 0, gross: 0, run: null });
    // A run the worker has not finished.
    const job = await computeQueue().add(
      'storePayouts',
      { batch: '2026-12-14', actorId: String(superadmin._id) },
      { jobId: 'payouts-2026-12-14' },
    );
    expect((await batchTotals('2026-12-14')).run).toBe('running');
    await job.remove();
    await signInAs(stranger);
    await expect(batchTotals('2026-12-21')).rejects.toMatchObject(NOT_FOUND);
  });

  it('gives one payout with whose it is, the account it goes to and what it is made of, never the account’s number', async () => {
    const payout = await sent(far.id, '2026-12-21', 70_000);
    const line = { amount: 0, gst: 0, taxable: 0, fee: 0, payableAt: NOW, at: NOW, payoutId: payout._id };
    await withWorkspace(far.id, () =>
      Earning.create([
        { ...line, kind: 'sale', orderId: newId(), source: 'link', share: 40_000 },
        { ...line, kind: 'sale', orderId: newId(), source: 'link', share: 40_000 },
        { ...line, kind: 'refund', orderId: newId(), source: 'link', share: -10_000 },
        { ...line, kind: 'sale', orderId: newId(), source: 'link', share: 5_000, payoutId: newId() },
      ]),
    );
    await signInAs(superadmin);
    const read = await getAnyPayout(String(payout._id));
    expect(read).toEqual({
      id: String(payout._id),
      workspace: { id: far.id, name: 'Far School' },
      batch: '2026-12-21',
      gross: 70_000,
      tds: 700,
      net: 69_300,
      last4: '0123',
      holder: 'Asha Verma',
      ifsc: 'HDFC0001234',
      status: 'prepared',
      bankRef: null,
      fileKey: null,
      reference: payoutReference('2026-12-21', String(payout._id)),
      sales: 2,
      paidOn: null,
      failure: null,
    });
    expect(JSON.stringify(read)).not.toMatch(/sealed/);
    expect(await getAnyPayout(String(newId()))).toBeNull();
    await signInAs(stranger);
    await expect(getAnyPayout(String(payout._id))).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('complaints and reports, by their deadlines (J12, Q37)', () => {
  it('lists the open ones with the nearest time first, the settled ones newest first, and counts them', async () => {
    const month = await complained();
    const soon = await complained({
      kind: 'private',
      number: 'RPT-AAAAA-22222',
      page: '/c/physics-basics',
      workspaceId: far.id,
      resolveBy: new Date(NOW.getTime() + 80 * MIN),
    });
    const late = await complained({ kind: 'order', resolveBy: new Date(NOW.getTime() - 5 * MIN) });
    const edge = await complained({ orderRef: 'AAAAA-BBBBB', resolveBy: new Date(NOW.getTime() + DAY) });
    const inTime = await complained({ status: 'resolved', resolvedAt: new Date(NOW.getTime() - DAY) });
    const today = await complained({ status: 'resolved', resolvedAt: new Date(NOW.getTime() - 3 * HOUR) });
    const overdue = await complained({
      kind: 'copied',
      status: 'resolved',
      resolveBy: new Date(NOW.getTime() - 3 * DAY),
      resolvedAt: new Date(NOW.getTime() - 2 * DAY),
    });
    // Settled on the last second of November in India: not this month's.
    const before = await complained({ status: 'resolved', resolvedAt: new Date('2026-11-30T18:29:59Z') });
    await signInAs(superadmin);
    const numbers = (rows: { number: string }[]) => rows.map((row) => row.number);

    const open = await listComplaints({ show: 'open', page: 1 });
    expect([open.total, numbers(open.rows)]).toEqual([4, numbers([late, soon, edge, month])]);
    expect(open.rows[1]).toMatchObject({
      kind: 'private',
      page: '/c/physics-basics',
      workspace: 'Far School',
      name: 'Riya Das',
      email: 'riya@example.test',
      status: 'open',
    });
    expect(open.rows[2]).toMatchObject({ orderRef: 'AAAAA-BBBBB', workspace: null, page: null });
    expect(numbers((await listComplaints({ show: 'open', kind: 'sale', page: 1 })).rows)).toEqual(
      numbers([edge, month]),
    );
    const settled = await listComplaints({ show: 'resolved', page: 1 });
    expect([settled.total, numbers(settled.rows)]).toEqual([4, numbers([today, inTime, overdue, before])]);

    // Four open, two of them reports; one within the day (a day to the minute is not); one late; three settled this
    // month, two of them in their time.
    expect(await getComplaintFigures(NOW)).toEqual({
      open: 4,
      reports: 2,
      soon: 1,
      nearest: soon.resolveBy,
      late: 1,
      settled: 3,
      inTime: 2,
    });

    expect(COMPLAINTS_PAGE).toBe(10);
    for (let i = 0; i < 9; i++) await complained({ resolveBy: new Date(NOW.getTime() + 2 * DAY + i * MIN) });
    expect((await listComplaints({ show: 'open', page: 1 })).rows).toHaveLength(10);
    expect(numbers((await listComplaints({ show: 'open', page: 2 })).rows).at(-1)).toBe(month.number);

    expect(await getComplaint(soon.number)).toMatchObject({
      id: String(soon._id),
      text: 'The video does not play.',
      workspace: 'Far School',
      replies: [],
      done: null,
      resolvedAt: null,
    });
    expect(await getComplaint('CMP-AAAAA-AAAAA')).toBeNull();
    await signInAs(stranger);
    await expect(listComplaints({ show: 'open', page: 1 })).rejects.toMatchObject(NOT_FOUND);
    await expect(getComplaint(soon.number)).rejects.toMatchObject(NOT_FOUND);
    await expect(getComplaintFigures(NOW)).rejects.toMatchObject(NOT_FOUND);
  });

  it('keeps each reply with the complaint, e-mails it, and settles at the first answer that did', async () => {
    const complaint = await complained();
    const id = String(complaint._id);
    const reply = (text: string, status: string) => replyToComplaint(form({ complaintId: id, text, status }));
    const kept = () => Complaint.findById(id).lean();
    await signInAs(stranger);
    expect(await reply('Hello.', 'resolved')).toMatchObject({ ok: false });
    expect((await kept())?.replies).toEqual([]);

    await signInAs(superadmin);
    expect(await reply(' ', 'resolved')).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { text: ['Write a reply.'] },
    });
    expect(await reply('We are looking at the video.', 'open')).toEqual({ ok: true, data: undefined });
    expect(await kept()).toMatchObject({
      status: 'open',
      replies: [{ text: 'We are looking at the video.', by: superadmin._id }],
    });
    expect((await kept())?.resolvedAt).toBeUndefined();
    const first = await mailQueue().getJob(`mail-complaint-reply-${id}-1`);
    expect(first?.data).toMatchObject({ to: 'riya@example.test', subject: `About your complaint ${complaint.number}` });
    expect(first?.data).toMatchObject({ text: expect.stringContaining('We are still working on it.') });

    await reply('The video was replaced. It plays now.', 'resolved');
    const settledAt = (await kept())?.resolvedAt;
    expect(await kept()).toMatchObject({
      status: 'resolved',
      replies: [{}, { text: 'The video was replaced. It plays now.' }],
    });
    expect(settledAt).toBeInstanceOf(Date);
    expect((await mailQueue().getJob(`mail-complaint-reply-${id}-2`))?.data).toMatchObject({
      text: expect.stringContaining('closed it'),
    });
    // A later answer leaves the day it was settled; one that opens it again takes it away.
    await reply('A coupon for your trouble is on its way.', 'resolved');
    expect((await kept())?.resolvedAt).toEqual(settledAt);
    await reply('We are looking again.', 'open');
    expect(await kept()).toMatchObject({ status: 'open' });
    expect((await kept())?.resolvedAt).toBeUndefined();
    expect((await kept())?.replies).toHaveLength(4);

    // Twenty replies, no more; and a complaint that is none is not found.
    const text = { text: 'More.', at: NOW, by: superadmin._id };
    await Complaint.updateOne(
      { _id: id },
      { $set: { replies: Array.from({ length: STORE_LIMITS.replies }, () => text) } },
    );
    expect(await reply('One more.', 'resolved')).toMatchObject({
      code: 'CONFLICT',
      message: 'A complaint holds 20 replies. Write to them by e-mail.',
    });
    expect((await kept())?.replies).toHaveLength(20);
    await expect(
      replyToComplaint(form({ complaintId: String(newId()), text: 'Hello.', status: 'open' })),
    ).rejects.toMatchObject(NOT_FOUND);
  });
});

describe('reviews out of sight (STO-11)', () => {
  it('lists the hidden ones apart from those that wait, each with why', async () => {
    const review = (status: 'held' | 'hidden' | 'published', over: Record<string, unknown> = {}) =>
      Review.create({
        listingId: newId(),
        userId: newId(),
        orderId: newId(),
        name: 'Imran S',
        rating: 2,
        text: 'Not for me.',
        status,
        postedAt: NOW,
        ...over,
      });
    const held = await review('held');
    const hidden = await review('hidden', { hidden: { reason: 'Abusive.', at: NOW, by: superadmin._id } });
    await review('published');
    await signInAs(superadmin);
    const waiting = await listReviewsToModerate(1);
    expect([waiting.total, waiting.rows.map((row) => row.id)]).toEqual([1, [String(held._id)]]);
    expect(waiting.rows[0]?.hidden).toBeNull();
    const out = await listReviewsToModerate(1, true);
    expect([out.total, out.rows.map((row) => row.id)]).toEqual([1, [String(hidden._id)]]);
    expect(out.rows[0]).toMatchObject({ status: 'hidden', hidden: { reason: 'Abusive.', at: NOW } });
  });
});
