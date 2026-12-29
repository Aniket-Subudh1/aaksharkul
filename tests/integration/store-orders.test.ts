import { createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeOrder } from '@/app/(public)/school/[workspace]/c/[slug]/buy/actions';
import { confirmPayment } from '@/app/(public)/(site)/pay/[ref]/actions';
import { POST as webhook } from '@/app/api/webhooks/payments/route';
import { sealPayLink } from '@/lib/auth/pay-link';
import { getViewer } from '@/lib/auth/session';
import { getCheckout, getPayPage } from '@/lib/data/checkout';
import { findOrderByGateway, markPaid } from '@/lib/data/orders';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { AppError } from '@/lib/errors';
import { createGatewayOrder, getPayment, listOrderPayments, type GatewayPayment } from '@/lib/integrations/payments';
import { AuditLog } from '@/lib/models/audit-log';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import { storeFulfil, storeSweep, storeSweepAll, SWEEP_MS } from '@/worker/jobs/store';
import {
  fillRun,
  form,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M21 T9 (STO-05; J5): a payment is confirmed by the buyer's return, by the gateway's webhook, or by the sweep, in
// any order and any number of times, and the order is paid once and given once. The gateway's calls are stand-ins;
// its signatures are checked for real, with the tests' own secrets.

vi.mock('@/lib/integrations/payments', async (original) => ({
  ...(await original<typeof import('@/lib/integrations/payments')>()),
  createGatewayOrder: vi.fn(),
  getPayment: vi.fn(),
  listOrderPayments: vi.fn(),
}));
const gateway = {
  order: vi.mocked(createGatewayOrder),
  payment: vi.mocked(getPayment),
  tries: vi.mocked(listOrderPayments),
};

const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NETWORK = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const written = (text: string) => ({
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
  version: 1,
  updatedAt: new Date(),
});

let slug = '';
let n = 0;

async function openStore() {
  const by = newId();
  const at = new Date();
  const person = { email: 'help@example.test', phone: '+91 674 123 4567', address: 'Bhubaneswar' };
  await PlatformSetting.create([
    {
      _id: 'seller',
      value: { ...person, legalName: 'A Company', state: 'OD', gstin: '21ABCDE1234F1Z5' },
      updatedBy: by,
      updatedAt: at,
    },
    { _id: 'grievance', value: { ...person, name: 'A Person', designation: 'Officer' }, updatedBy: by, updatedAt: at },
    { _id: 'tax', value: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' }, updatedBy: by, updatedAt: at },
    {
      _id: 'policies',
      value: { terms: written('a'), teachers: written('b'), refunds: written('c'), privacy: written('d') },
      updatedBy: by,
      updatedAt: at,
    },
  ]);
}

// A course on sale at Rs 499, and someone who has pressed Pay for it: their order waits, with the gateway's order.
async function waiting() {
  const i = ++n;
  const made = await makeCourse({ title: `Chemistry ${i}` });
  const run = await makeOffering({ courseId: made._id, title: made.title, status: 'active' });
  const page = await Listing.create({
    item: 'course',
    itemId: made._id,
    courseId: made._id,
    offeringId: run._id,
    slug: `chemistry-${i}`,
    title: made.title,
    pricing: 'paid',
    price: 49_900,
    status: 'published',
    publishedAt: new Date(),
  });
  const person = await makeUser();
  await User.updateOne({ _id: person._id }, { $set: { phone: '919876543210', state: 'OD' } });
  await signInAtAddress(person, slug);
  browser.ip = `${NETWORK}.${i % 250}`;
  const placed = await placeOrder(form({ slug: page.slug, consent: 'true', adult: 'true' }));
  if (!placed.ok) throw new Error(`no order: ${placed.message}`);
  const order = await Order.findOne({ buyerId: person._id, listingId: page._id }).lean();
  if (!order?.gateway?.orderId) throw new Error('the order has no gateway order');
  return {
    id: String(order._id),
    _id: order._id,
    gatewayOrderId: order.gateway.orderId,
    seal: decodeURIComponent(new URL(placed.data.next).pathname.replace('/pay/', '')),
    person,
    offeringId: run._id,
  };
}
type Waiting = Awaited<ReturnType<typeof waiting>>;

const payment = (order: Waiting, over: Partial<GatewayPayment> = {}): GatewayPayment => ({
  id: `pay_Of${order.id.slice(-12)}`,
  orderId: order.gatewayOrderId,
  amount: 49_900,
  currency: 'INR',
  status: 'captured',
  method: 'upi',
  fee: 1_178,
  tax: 180,
  error: null,
  ...over,
});

// What the gateway's window hands the browser: the signature is the gateway's own, over the order and the payment.
const returned = (order: Waiting, paid: GatewayPayment, secret = 'a-secret-for-the-gateway') => ({
  seal: order.seal,
  gatewayOrderId: order.gatewayOrderId,
  paymentId: paid.id,
  signature: createHmac('sha256', secret).update(`${order.gatewayOrderId}|${paid.id}`).digest('hex'),
});

// A webhook in the gateway's envelope, with the fields we read, signed over the raw body with the webhook's secret.
function delivery(event: string, paid: GatewayPayment, secret = 'a-secret-for-its-webhooks') {
  const entity = {
    id: paid.id,
    entity: 'payment',
    amount: paid.amount,
    currency: paid.currency,
    status: paid.status,
    order_id: paid.orderId,
    method: paid.method,
    fee: paid.fee,
    tax: paid.tax,
    error_description: paid.error,
  };
  const body = JSON.stringify({
    entity: 'event',
    event,
    payload: { payment: { entity }, order: { entity: { id: paid.orderId, status: 'paid' } } },
  });
  return new Request('http://localhost:3000/api/webhooks/payments', {
    method: 'POST',
    body,
    headers: { 'x-razorpay-signature': createHmac('sha256', secret).update(body).digest('hex') },
  });
}

const orderNow = (order: Waiting) => Order.findById(order._id).lean();
const enrolled = (order: Waiting) =>
  Enrollment.exists({ offeringId: order.offeringId, studentId: order.person._id, status: 'active' });
const audits = async (entityId: Types.ObjectId) =>
  (await AuditLog.find({ entityId }).sort({ at: 1, _id: 1 }).lean()).map((entry) => entry.action);
const fulfilJob = (order: Waiting) => computeQueue().getJob(`fulfil-${TEST_WORKSPACE_ID}-${order.id}`);

beforeAll(async () => {
  await db();
  await Promise.all([Listing, Order, Earning, AuditLog].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  await openStore();
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

beforeEach(() => {
  for (const call of Object.values(gateway)) call.mockReset();
  gateway.order.mockImplementation(async ({ ref }) => ({ id: `order_For${ref.replace('-', '')}` }));
  gateway.tries.mockResolvedValue([]);
});

describe('the buyer’s browser comes back first (J5)', () => {
  it('checks the signature, asks the gateway for the payment, pays the order and gives the course at once', async () => {
    const order = await waiting();
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    // Nobody is signed in on the payment page: the sealed link is all it has.
    switchBrowser(new Map());
    const before = Date.now();
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'fulfilled' } });
    expect(gateway.payment).toHaveBeenCalledWith(paid.id);
    const now = await orderNow(order);
    expect(now).toMatchObject({
      status: 'fulfilled',
      gateway: { orderId: order.gatewayOrderId, paymentId: paid.id, method: 'upi', fee: 1_178, tax: 180 },
    });
    expect(now?.problem).toBeUndefined();
    expect(now?.paidAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(await enrolled(order)).not.toBeNull();
    // Rs 499 by the workspace's own link: its share is 40,174 (M21 §10.1).
    expect(await Earning.find({ orderId: order._id }).lean()).toMatchObject([
      { kind: 'sale', amount: 49_900, share: 40_174 },
    ]);
    expect(await audits(order._id)).toEqual(['order.created', 'order.paid', 'order.fulfilled']);
    // The page opened no session.
    expect(await getViewer()).toBeNull();
  });

  it('says it is still being confirmed while the payment is only authorised, and the webhook then finishes it', async () => {
    const order = await waiting();
    const held = payment(order, { status: 'authorized', fee: null, tax: null });
    gateway.payment.mockResolvedValue(held);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, held))).toEqual({ ok: true, data: { state: 'confirming' } });
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
    expect(await enrolled(order)).toBeNull();

    expect((await webhook(delivery('order.paid', payment(order)))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({ status: 'paid' });
    // Given by a job, so the gateway has its answer in time.
    expect(await enrolled(order)).toBeNull();
    expect((await fulfilJob(order))?.data).toEqual({ orderId: order.id, workspaceId: TEST_WORKSPACE_ID });
    await storeFulfil({ orderId: order.id }, new Date());
    expect(await orderNow(order)).toMatchObject({ status: 'fulfilled' });
    expect(await enrolled(order)).not.toBeNull();
  });

  it('refuses a signature that is not the gateway’s, and one for another order', async () => {
    const [order, other] = [await waiting(), await waiting()];
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    const refused = { ok: false, code: 'FORBIDDEN', message: 'We could not confirm this payment.' };
    // Signed with something else.
    expect(await confirmPayment(returned(order, paid, 'a-secret-for-its-webhooks'))).toMatchObject(refused);
    // A true signature of another order's payment, sent with this order's link.
    const theirs = returned(other, payment(other));
    expect(await confirmPayment({ ...theirs, seal: order.seal })).toMatchObject(refused);
    // This order's link with another order's gateway id, signed for that id.
    expect(await confirmPayment({ ...returned(other, paid), seal: order.seal })).toMatchObject(refused);
    expect(gateway.payment).not.toHaveBeenCalled();
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
    expect(await orderNow(other)).toMatchObject({ status: 'created' });
  });

  it('pays nothing with a payment the gateway says belongs to another order, or was not captured', async () => {
    const [order, other] = [await waiting(), await waiting()];
    const paid = payment(order);
    switchBrowser(new Map());
    for (const answer of [
      payment(other, { id: paid.id }),
      payment(order, { status: 'failed', error: 'declined' }),
      payment(order, { status: 'created' }),
      payment(order, { status: 'refunded' }),
    ]) {
      gateway.payment.mockResolvedValue(answer);
      expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'confirming' } });
      expect(await orderNow(order)).toMatchObject({ status: 'created' });
    }
    expect(await enrolled(order)).toBeNull();
  });

  it('refuses a link that is altered, another kind of seal, and one whose half hour is over', async () => {
    const order = await waiting();
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    const ended = { ok: false, code: 'CLOSED', message: 'This payment link has ended. Go back and press Pay again.' };
    const altered = `${order.seal.slice(0, 120)}${order.seal[120] === 'A' ? 'B' : 'A'}${order.seal.slice(121)}`;
    expect(await confirmPayment({ ...returned(order, paid), seal: altered })).toMatchObject(ended);
    vi.useFakeTimers({ now: Date.now() + 31 * MINUTE, toFake: ['Date'] });
    try {
      // A minute of slack is allowed past the half hour, and no more.
      vi.setSystemTime(Date.now() + MINUTE);
      expect(await confirmPayment(returned(order, paid))).toMatchObject(ended);
    } finally {
      vi.useRealTimers();
    }
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
    // A link for an order that does not exist names nothing.
    const nothing = await sealPayLink(String(newId()), TEST_WORKSPACE_ID);
    expect(await confirmPayment({ ...returned(order, paid), seal: nothing })).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('changes nothing when the link is used again after the order is theirs', async () => {
    const order = await waiting();
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    await confirmPayment(returned(order, paid));
    const first = await orderNow(order);
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'fulfilled' } });
    expect(await orderNow(order)).toEqual(first);
    expect(await Earning.countDocuments({ orderId: order._id })).toBe(1);
    expect(await audits(order._id)).toEqual(['order.created', 'order.paid', 'order.fulfilled']);
  });
});

describe('the gateway’s webhook (J5)', () => {
  it('comes first: the order is paid, a job gives it, and the browser later finds it done', async () => {
    const order = await waiting();
    const paid = payment(order);
    expect((await webhook(delivery('order.paid', paid))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({ status: 'paid', gateway: { paymentId: paid.id, fee: 1_178 } });
    await storeFulfil({ orderId: order.id }, new Date());
    const given = await orderNow(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'fulfilled' } });
    expect(await orderNow(order)).toEqual(given);
    expect(await audits(order._id)).toEqual(['order.created', 'order.paid', 'order.fulfilled']);
  });

  it('is delivered twice, and replayed days later: the order is paid once', async () => {
    const order = await waiting();
    const paid = payment(order);
    expect((await webhook(delivery('order.paid', paid))).status).toBe(200);
    const first = await orderNow(order);
    expect((await webhook(delivery('order.paid', paid))).status).toBe(200);
    await storeFulfil({ orderId: order.id }, new Date());
    await storeFulfil({ orderId: order.id }, new Date());
    expect((await webhook(delivery('order.paid', paid))).status).toBe(200);
    expect((await orderNow(order))?.paidAt).toEqual(first?.paidAt);
    expect(await Earning.countDocuments({ orderId: order._id })).toBe(1);
    expect(await audits(order._id)).toEqual(['order.created', 'order.paid', 'order.fulfilled']);
  });

  it('refuses a body that is not signed by the gateway, and changes nothing', async () => {
    const order = await waiting();
    const paid = payment(order);
    expect((await webhook(delivery('order.paid', paid, 'a-secret-for-the-gateway'))).status).toBe(401);
    const unsigned = new Request('http://localhost:3000/api/webhooks/payments', { method: 'POST', body: '{}' });
    expect((await webhook(unsigned)).status).toBe(401);
    const real = delivery('order.paid', paid);
    const changed = new Request(real.url, {
      method: 'POST',
      body: (await real.clone().text()).replace('49900', '100'),
      headers: real.headers,
    });
    expect((await webhook(changed)).status).toBe(401);
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
  });

  it('acknowledges what it does not act on: an order it does not know, an event of no interest', async () => {
    const order = await waiting();
    const stranger = payment(order, { orderId: 'order_NobodysOrder01' });
    expect((await webhook(delivery('order.paid', stranger))).status).toBe(200);
    expect((await webhook(delivery('payment.authorized', payment(order)))).status).toBe(200);
    expect((await webhook(delivery('payment.captured', payment(order)))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
  });

  it('only notes a try that failed; the retry that goes through pays the order', async () => {
    const order = await waiting();
    const declined = payment(order, {
      id: 'pay_DeclinedTry001',
      status: 'failed',
      error: 'Declined by the bank. '.repeat(30),
    });
    expect((await webhook(delivery('payment.failed', declined))).status).toBe(200);
    const noted = await orderNow(order);
    expect(noted).toMatchObject({ status: 'created' });
    expect(noted?.gateway?.lastError?.startsWith('Declined by the bank.')).toBe(true);
    expect(noted?.gateway?.lastError).toHaveLength(300);
    expect(await audits(order._id)).toEqual(['order.created']);

    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'fulfilled' } });
    const done = await orderNow(order);
    expect(done).toMatchObject({ status: 'fulfilled', gateway: { paymentId: paid.id } });
    expect(done?.gateway?.lastError).toBeUndefined();
  });

  it('answers 404 where the gateway is not set up', async () => {
    const { env } = await import('@/lib/env');
    const settings = env();
    const secret = settings.PAYMENTS_WEBHOOK_SECRET;
    settings.PAYMENTS_WEBHOOK_SECRET = undefined;
    try {
      const any = new Request('http://localhost:3000/api/webhooks/payments', { method: 'POST', body: '{}' });
      expect((await webhook(any)).status).toBe(404);
    } finally {
      settings.PAYMENTS_WEBHOOK_SECRET = secret;
    }
  });
});

describe('what is wrong with a payment is kept for a person (J5)', () => {
  it('an amount that differs pays the order with a mark, gives nothing, and says so', async () => {
    const order = await waiting();
    const short = payment(order, { amount: 44_900 });
    gateway.payment.mockResolvedValue(short);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, short))).toEqual({ ok: true, data: { state: 'amount' } });
    expect(await orderNow(order)).toMatchObject({
      status: 'paid',
      problem: 'amount',
      gateway: { paymentId: short.id },
    });
    expect(await enrolled(order)).toBeNull();
    expect(await Earning.countDocuments({ orderId: order._id })).toBe(0);
    const [, paidEntry] = await AuditLog.find({ entityId: order._id }).sort({ at: 1, _id: 1 }).lean();
    expect(paidEntry).toMatchObject({
      action: 'order.paid',
      after: { paid: 44_900, expected: 49_900, problem: 'amount' },
    });
    // Neither a job nor the sweep gives it.
    await storeFulfil({ orderId: order.id }, new Date());
    await storeSweep(new Date(Date.now() + 10 * MINUTE));
    expect(await orderNow(order)).toMatchObject({ status: 'paid', problem: 'amount' });
    expect(await enrolled(order)).toBeNull();
  });

  it('another currency is an amount that differs', async () => {
    const order = await waiting();
    expect((await webhook(delivery('order.paid', payment(order, { currency: 'USD' })))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({ status: 'paid', problem: 'amount' });
    expect(await fulfilJob(order)).toBeUndefined();
  });

  it('a course that filled up meanwhile is not given, and the buyer is told', async () => {
    const order = await waiting();
    await fillRun(order.offeringId, MAX_ENROLLMENTS);
    // Live classes hold a run at a thousand students (M23).
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES, 'live'] } });
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'full' } });
    // The money starts back at once, and the buyer hears the same when they look again.
    expect(await orderNow(order)).toMatchObject({ status: 'refunding', problem: 'full', refund: { by: 'system' } });
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'full' } });
    expect(await enrolled(order)).toBeNull();
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  });

  it('a course whose last day passed meanwhile is not given either, and the buyer is told (M23)', async () => {
    const order = await waiting();
    await Offering.updateOne({ _id: order.offeringId }, { $set: { endsOn: new Date(Date.now() - 2 * 86_400_000) } });
    const paid = payment(order);
    gateway.payment.mockResolvedValue(paid);
    switchBrowser(new Map());
    expect(await confirmPayment(returned(order, paid))).toEqual({ ok: true, data: { state: 'ended' } });
    expect(await orderNow(order)).toMatchObject({ status: 'refunding', problem: 'ended', refund: { by: 'system' } });
    expect(await enrolled(order)).toBeNull();
  });
});

describe('the sweep, when no confirmation arrived (J5)', () => {
  // An order `age` old is one the sweep meets `age` from now: its clock is an argument.
  const after = (age: number) => new Date(Date.now() + age);

  it('asks the gateway about a waiting order at a quarter hour, and pays and gives one that was captured', async () => {
    const order = await waiting();
    await storeSweep(after(5 * MINUTE));
    expect(gateway.tries).not.toHaveBeenCalled();
    gateway.tries.mockResolvedValue([
      payment(order, { id: 'pay_AbandonedTry01', status: 'created', fee: null, tax: null }),
      payment(order),
    ]);
    await storeSweep(after(20 * MINUTE));
    expect(gateway.tries).toHaveBeenCalledWith(order.gatewayOrderId);
    expect(await orderNow(order)).toMatchObject({ status: 'fulfilled', gateway: { paymentId: payment(order).id } });
    expect(await enrolled(order)).not.toBeNull();
    expect(await audits(order._id)).toEqual(['order.created', 'order.paid', 'order.fulfilled']);
  });

  it('asks about one order six times in three days, not every quarter hour', async () => {
    const order = await waiting();
    const asked = async (age: number) => {
      gateway.tries.mockClear();
      await storeSweep(after(age));
      return gateway.tries.mock.calls.filter(([id]) => id === order.gatewayOrderId).length;
    };
    // Each age is met by the one run in whose quarter hour it falls.
    for (const age of [
      20 * MINUTE,
      HOUR + 5 * MINUTE,
      6 * HOUR + 10 * MINUTE,
      24 * HOUR + MINUTE,
      48 * HOUR + 14 * MINUTE,
    ]) {
      expect(await asked(age), `at ${age / MINUTE} min`).toBe(1);
    }
    for (const age of [10 * MINUTE, 35 * MINUTE, 2 * HOUR, 12 * HOUR, 30 * HOUR, 60 * HOUR, 71 * HOUR]) {
      expect(await asked(age), `at ${age / MINUTE} min`).toBe(0);
    }
    expect(await orderNow(order)).toMatchObject({ status: 'created' });
    // Three days on it is asked a last time, and given up.
    expect(await asked(72 * HOUR + MINUTE)).toBe(1);
    const failed = await orderNow(order);
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed?.failedAt).toBeInstanceOf(Date);
    expect(await asked(73 * HOUR)).toBe(0);
  });

  it('pays an order found captured at the last asking instead of giving it up, and a late payment after giving up too', async () => {
    const last = await waiting();
    gateway.tries.mockImplementation(async (id) => (id === last.gatewayOrderId ? [payment(last)] : []));
    await storeSweep(after(72 * HOUR + MINUTE));
    expect(await orderNow(last)).toMatchObject({ status: 'fulfilled' });

    const late = await waiting();
    gateway.tries.mockResolvedValue([]);
    await storeSweep(after(72 * HOUR + MINUTE));
    expect(await orderNow(late)).toMatchObject({ status: 'failed' });
    expect((await webhook(delivery('order.paid', payment(late)))).status).toBe(200);
    await storeFulfil({ orderId: late.id }, new Date());
    expect(await orderNow(late)).toMatchObject({ status: 'fulfilled' });
    expect(await enrolled(late)).not.toBeNull();
  });

  it('gives an order that was paid and, two minutes on, still not given', async () => {
    const order = await waiting();
    await markPaid(order.id, payment(order), new Date());
    await storeSweep(after(MINUTE));
    expect(await orderNow(order)).toMatchObject({ status: 'paid' });
    await storeSweep(after(3 * MINUTE));
    expect(await orderNow(order)).toMatchObject({ status: 'fulfilled' });
    expect(await enrolled(order)).not.toBeNull();
  });

  it('settles the others when the gateway does not answer for one, and fails so the run is tried again', async () => {
    // One before and one after the order the gateway is silent about, in whatever order the run meets them.
    const [first, stuck, last] = [await waiting(), await waiting(), await waiting()];
    gateway.tries.mockImplementation(async (id) => {
      if (id === stuck.gatewayOrderId)
        throw new AppError('INTEGRATION', 'Payments are unavailable. Try again in a minute.');
      const paid = [first, last].find((order) => order.gatewayOrderId === id);
      return paid ? [payment(paid)] : [];
    });
    await expect(storeSweep(after(20 * MINUTE))).rejects.toThrow('Payments are unavailable');
    expect(await orderNow(first)).toMatchObject({ status: 'fulfilled' });
    expect(await orderNow(last)).toMatchObject({ status: 'fulfilled' });
    expect(await orderNow(stuck)).toMatchObject({ status: 'created' });
  });

  it('is queued once a quarter hour for each workspace with an order waiting or a sale of today, and for no other', async () => {
    const owner = await makeUser({ presets: ['owner'] });
    const shop = (name: string) =>
      createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, name);
    const [empty, done, marked, busy] = [
      await shop('Empty'),
      await shop('Done'),
      await shop('Marked'),
      await shop('Busy'),
    ];
    const sold = await shop('Sold today');
    const order = await waiting();
    const copy = await Order.findById(order._id).lean();
    let k = 0;
    const orderIn = (workspaceId: string, over: Record<string, unknown>) =>
      withWorkspace(workspaceId, () =>
        Order.create({
          ...copy,
          _id: newId(),
          ref: `SWEEP-${String(Date.now()).slice(-4)}${++k}`,
          gateway: undefined,
          workspaceId: undefined,
          ...over,
        }),
      );
    await orderIn(busy.id, { status: 'created' });
    // A sale given today may still lack its invoice: the sweep looks.
    await orderIn(sold.id, { status: 'fulfilled', paidAt: new Date(), fulfilledAt: new Date() });
    // Everything settled over a day ago, and an order kept for a person: neither is the sweep's to visit.
    const longAgo = new Date(Date.now() - 26 * HOUR);
    await orderIn(done.id, { status: 'fulfilled', paidAt: longAgo, fulfilledAt: longAgo });
    await orderIn(done.id, { status: 'failed', failedAt: new Date() });
    await orderIn(marked.id, { status: 'paid', paidAt: new Date(), problem: 'amount' });
    const now = new Date();
    await storeSweepAll(now);
    await storeSweepAll(new Date(now.getTime() + 1));
    const slot = Math.floor(now.getTime() / SWEEP_MS);
    const job = (workspaceId: string) => computeQueue().getJob(`storeSweep-${workspaceId}-${slot}`);
    expect((await job(TEST_WORKSPACE_ID))?.data).toEqual({ workspaceId: TEST_WORKSPACE_ID });
    expect((await job(busy.id))?.data).toEqual({ workspaceId: busy.id });
    expect((await job(sold.id))?.data).toEqual({ workspaceId: sold.id });
    for (const quiet of [empty, done, marked]) expect(await job(quiet.id), quiet.slug).toBeUndefined();
  });
});

// M21 T16 (J2 steps 6 and 7): what the payment page and the return from it read.
describe('the payment page reads its one order from the sealed link', () => {
  it('says what is bought, from whom and for how much, with what the gateway’s window needs', async () => {
    const order = await waiting();
    const title = (await Order.findById(order._id, { title: 1 }).lean())?.title;
    // Nobody is signed in there.
    switchBrowser(new Map());
    const page = await getPayPage(order.seal);
    expect(page).toMatchObject({
      state: 'pay',
      listing: { title, cover: false },
      school: 'Test workspace',
      amount: 49_900,
      gst: 7_612,
      options: {
        order_id: order.gatewayOrderId,
        amount: 49_900,
        currency: 'INR',
        description: title,
        prefill: { name: order.person.name, email: order.person.email, contact: '+919876543210' },
      },
    });
    expect(page.state === 'pay' && page.back).toMatch(
      new RegExp(`^http://${slug}\\.[^/]+/c/chemistry-\\d+/buy\\?paid=1$`),
    );
    expect(JSON.stringify(page)).not.toContain(order.id);
  });

  it('shows nothing to pay once the order is paid, and nothing at all for a link that is altered or of another kind', async () => {
    const order = await waiting();
    const middle = Math.floor(order.seal.length / 2);
    const altered = `${order.seal.slice(0, middle)}${order.seal[middle] === 'a' ? 'b' : 'a'}${order.seal.slice(middle + 1)}`;
    expect(await getPayPage(altered)).toEqual({ state: 'ended' });
    expect(await getPayPage('not-a-seal')).toEqual({ state: 'ended' });
    await Order.updateOne({ _id: order._id }, { $set: { status: 'paid' } });
    const paid = await getPayPage(order.seal);
    expect(paid).toMatchObject({ state: 'done' });
    expect(Object.keys(paid).sort()).toEqual(['back', 'state']);
    // An order without a gateway order (nothing was to be paid) has no window to open.
    const other = await waiting();
    await Order.updateOne({ _id: other._id }, { $unset: { 'gateway.orderId': '' } });
    expect(await getPayPage(other.seal)).toEqual({ state: 'ended' });
  });

  it('lets the checkout tell the buyer how their newest order of the page stands, and nobody else', async () => {
    const order = await waiting();
    const listing = await Listing.findById((await Order.findById(order._id).lean())?.listingId).lean();
    const read = () => withWorkspace(TEST_WORKSPACE_ID, () => getCheckout(slug, listing?.slug ?? ''));
    expect((await read()).order).toMatchObject({ status: 'created', problem: null });
    expect((await read()).order?.ref).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'paid', problem: 'amount' } });
    expect((await read()).order).toMatchObject({ status: 'paid', problem: 'amount' });
    // A later try of theirs is the one that counts.
    const first = await Order.findById(order._id).lean();
    if (!first) throw new Error('the order is gone');
    await Order.create({
      ...first,
      _id: new Types.ObjectId(),
      gateway: undefined,
      ref: 'ZZZZZ-22222',
      status: 'failed',
      problem: undefined,
    });
    expect((await read()).order).toMatchObject({ ref: 'ZZZZZ-22222', status: 'failed' });
    await signInAtAddress(await makeUser(), slug);
    expect((await read()).order).toBeNull();
  });
});

describe('finding an order by the gateway’s id', () => {
  it('names the order and its workspace, across workspaces, and nothing for an id nobody holds', async () => {
    const order = await waiting();
    expect(await findOrderByGateway(order.gatewayOrderId)).toEqual({ id: order.id, workspaceId: TEST_WORKSPACE_ID });
    expect(await findOrderByGateway('order_NobodysOrder01')).toBeNull();
  });
});
