import { createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { refundSale } from '@/app/(app)/earnings/actions';
import { requestRefund } from '@/app/(app)/purchases/actions';
import { placeOrder } from '@/app/(public)/school/[workspace]/c/[slug]/buy/actions';
import {
  addAdjustment,
  declineRefund,
  refundAnyOrder,
  resendAnyRefund,
} from '@/app/(platform)/platform/orders/actions';
import { POST as webhook } from '@/app/api/webhooks/payments/route';
import { fulfilOrder, markPaid, refundOrder, settleRefund } from '@/lib/data/orders';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { env } from '@/lib/env';
import { formatDate } from '@/lib/format';
import { AppError } from '@/lib/errors';
import {
  createGatewayOrder,
  createRefund,
  getPayment,
  getRefund,
  listOrderPayments,
  type GatewayPayment,
} from '@/lib/integrations/payments';
import { AuditLog } from '@/lib/models/audit-log';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Listing } from '@/lib/models/listing';
import { Order } from '@/lib/models/order';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { RoomPeople } from '@/lib/schemas/sitting';
import { MAX_ENROLLMENTS } from '@/lib/schemas/structure';
import { withWorkspace } from '@/lib/tenancy';
import { storeRefund, storeSweep } from '@/worker/jobs/store';
import {
  fillRun,
  form,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M21 T11 (STO-09; J6): a refund takes back what was given and what was earned, once, and the gateway sends the
// money. The gateway's calls are stand-ins.

vi.mock('@/lib/integrations/payments', async (original) => ({
  ...(await original<typeof import('@/lib/integrations/payments')>()),
  createGatewayOrder: vi.fn(),
  getPayment: vi.fn(),
  listOrderPayments: vi.fn(),
  createRefund: vi.fn(),
  getRefund: vi.fn(),
}));
const gateway = {
  order: vi.mocked(createGatewayOrder),
  payment: vi.mocked(getPayment),
  tries: vi.mocked(listOrderPayments),
  refund: vi.mocked(createRefund),
  asked: vi.mocked(getRefund),
};

// The service that runs tests at the edge, set up by the one test that asks for it.
const EDGE = {
  EDGE_URL: 'https://edge.test',
  EDGE_TICKET_KEY: 'a-key-both-sides-hold-for-these-tests',
  EDGE_PAPER_KEY: 'a-key-only-our-server-holds-in-tests',
  EDGE_QUEUE_ID: 'queue-1',
  CLOUDFLARE_ACCOUNT_ID: 'account-1',
  CLOUDFLARE_API_TOKEN: 'token-1',
};
const NO_EDGE = Object.fromEntries(Object.keys(EDGE).map((name) => [name, undefined]));

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const written = (text: string) => ({
  doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
  version: 1,
  updatedAt: new Date(),
});

let slug = '';
let superadmin: Awaited<ReturnType<typeof makeUser>>;
let n = 0;

// Someone who bought a course (or a test, or a series) for Rs 499 `ago` milliseconds back, and has it.
async function bought(over: { ago?: number; item?: 'course' | 'test' | 'series'; itemId?: Types.ObjectId } = {}) {
  const i = ++n;
  const item = over.item ?? 'course';
  const made = await makeCourse({ title: `Biology ${i}` });
  const run = await makeOffering({ courseId: made._id, title: made.title, status: 'active' });
  const page = await Listing.create({
    item,
    itemId: over.itemId ?? (item === 'course' ? made._id : newId()),
    ...(item === 'course' && { courseId: made._id, offeringId: run._id }),
    slug: `biology-${i}`,
    title: made.title,
    pricing: 'paid',
    price: 49_900,
    status: 'published',
    publishedAt: new Date(),
  });
  const person = await makeUser();
  await User.updateOne({ _id: person._id }, { $set: { phone: '919876543210', state: 'OD' } });
  await signInAtAddress(person, slug);
  browser.ip = `10.9.${Math.floor(i / 250)}.${i % 250}`;
  const placed = await placeOrder(form({ slug: page.slug, consent: 'true', adult: 'true' }));
  if (!placed.ok) throw new Error(`no order: ${placed.message}`);
  const order = await Order.findOne({ buyerId: person._id, listingId: page._id }).lean();
  if (!order?.gateway?.orderId) throw new Error('the order has no gateway order');
  const paid: GatewayPayment = {
    id: `pay_Of${String(order._id).slice(-12)}`,
    orderId: order.gateway.orderId,
    amount: 49_900,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
    fee: 1_178,
    tax: 180,
    error: null,
  };
  const at = new Date(Date.now() - (over.ago ?? 0));
  await markPaid(String(order._id), paid, at);
  await fulfilOrder(String(order._id), at);
  return {
    id: String(order._id),
    _id: order._id,
    ref: order.ref,
    person,
    paid,
    paidAt: at,
    offeringId: run._id,
    itemId: page.itemId,
    title: made.title,
  };
}
type Bought = Awaited<ReturnType<typeof bought>>;

// The gateway's no, as the adapter tells of it: with what it said.
const refused = () => {
  const error = new AppError('INTEGRATION', 'Payments are unavailable. Try again in a minute.');
  error.cause = 'invalid request sent';
  return error;
};
const orderNow = (order: { _id: Types.ObjectId }) => Order.findById(order._id).lean();
const lines = (order: { _id: Types.ObjectId }) => Earning.find({ orderId: order._id }).sort({ at: 1, _id: 1 }).lean();
const audits = async (entityId: Types.ObjectId) =>
  (await AuditLog.find({ entityId }).sort({ at: 1, _id: 1 }).lean()).map((entry) => entry.action);
const job = (kind: 'refund' | 'credit', order: { id: string }) =>
  computeQueue().getJob(`${kind}-${TEST_WORKSPACE_ID}-${order.id}`);
const ask = async (order: Bought) => {
  await signInAtAddress(order.person, slug);
  return requestRefund(form({ ref: order.ref }));
};

// A webhook as the gateway sends it, signed over its raw body with the webhook's secret.
function refundEvent(event: 'refund.processed' | 'refund.failed', order: Bought, refundId: string) {
  const body = JSON.stringify({
    entity: 'event',
    event,
    payload: { refund: { entity: { id: refundId, payment_id: order.paid.id, status: event.split('.')[1] } } },
  });
  return new Request('http://localhost:3000/api/webhooks/payments', {
    method: 'POST',
    body,
    headers: {
      'x-razorpay-signature': createHmac('sha256', 'a-secret-for-its-webhooks').update(body).digest('hex'),
    },
  });
}

beforeAll(async () => {
  await db();
  await Promise.all([Listing, Order, Earning, AuditLog].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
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
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

beforeEach(() => {
  Object.assign(env(), NO_EDGE);
  for (const call of Object.values(gateway)) call.mockReset();
  gateway.order.mockImplementation(async ({ ref }) => ({ id: `order_For${ref.replace('-', '')}` }));
  gateway.tries.mockResolvedValue([]);
  gateway.refund.mockImplementation(async ({ key }) => ({ id: `rfnd_For${key.replace('-', '')}`, status: 'pending' }));
});

describe('a learner asks for their money back (J6)', () => {
  it('starts the refund at once inside the window: out of the course, the sale reversed to the paisa', async () => {
    const order = await bought({ ago: 3 * DAY });
    expect(await ask(order)).toEqual({
      ok: true,
      data: {
        state: 'started',
        message: 'Refund started. The money goes back to how you paid, in 5 to 7 working days.',
      },
    });
    const now = await orderNow(order);
    expect(now).toMatchObject({ status: 'refunding', refund: { by: 'buyer' } });
    expect(now?.refund?.requestedAt).toBeInstanceOf(Date);
    expect(
      await Enrollment.findOne({ offeringId: order.offeringId, studentId: order.person._id }).lean(),
    ).toMatchObject({ status: 'dropped' });
    // The Rs 499 own-link sale and its refund (M21 §10.6): every amount again, below zero, payable at once.
    const [sale, refund, ...more] = await lines(order);
    expect(more).toEqual([]);
    expect(sale).toMatchObject({
      kind: 'sale',
      amount: 49_900,
      gst: 7_612,
      taxable: 42_288,
      fee: 2_114,
      share: 40_174,
    });
    expect(refund).toMatchObject({
      kind: 'refund',
      amount: -49_900,
      gst: -7_612,
      taxable: -42_288,
      fee: -2_114,
      share: -40_174,
      source: 'link',
      payoutId: null,
    });
    expect(refund?.payableAt).toEqual(refund?.at);
    for (const part of ['amount', 'gst', 'taxable', 'fee', 'share'] as const) {
      expect((sale?.[part] ?? 0) + (refund?.[part] ?? 1), part).toBe(0);
    }
    expect((await audits(order._id)).at(-1)).toBe('order.refund_requested');
    expect((await job('refund', order))?.data).toEqual({ orderId: order.id, workspaceId: TEST_WORKSPACE_ID });
    // Asked again, it has already started.
    expect(await ask(order)).toMatchObject({
      code: 'CONFLICT',
      message: 'A refund of this order has already started.',
    });
    expect(await lines(order)).toHaveLength(2);
  });

  it('asks the gateway once for the payment’s own amount under the order’s number, then waits for it', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    await storeRefund({ orderId: order.id }, new Date(), false);
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(gateway.refund).toHaveBeenCalledTimes(1);
    expect(gateway.refund).toHaveBeenCalledWith({ paymentId: order.paid.id, amount: 49_900, key: order.ref });
    const sent = await orderNow(order);
    expect(sent).toMatchObject({
      status: 'refunding',
      refund: { gatewayId: `rfnd_For${order.ref.replace('-', '')}`, status: 'pending' },
    });
    expect(await job('credit', order)).toBeUndefined();

    // The gateway confirms: refunded, and the credit note is asked for.
    const before = Date.now();
    expect((await webhook(refundEvent('refund.processed', order, sent?.refund?.gatewayId ?? ''))).status).toBe(200);
    const done = await orderNow(order);
    expect(done).toMatchObject({ status: 'refunded', refund: { status: 'processed' } });
    expect(done?.refund?.processedAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect((await job('credit', order))?.data).toMatchObject({ orderId: order.id, kind: 'credit_note' });
    expect((await audits(order._id)).slice(-2)).toEqual(['order.refund_requested', 'order.refunded']);
    // Delivered again, nothing more happens.
    expect((await webhook(refundEvent('refund.processed', order, sent?.refund?.gatewayId ?? ''))).status).toBe(200);
    expect((await audits(order._id)).filter((action) => action === 'order.refunded')).toHaveLength(1);
  });

  it('is refunded at once when the gateway answers that it is already sent', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    gateway.refund.mockResolvedValue({ id: 'rfnd_SentAtOnce0001', status: 'processed' });
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(await orderNow(order)).toMatchObject({ status: 'refunded', refund: { gatewayId: 'rfnd_SentAtOnce0001' } });
    expect(await job('credit', order)).toBeDefined();
  });

  it('is refused once the 7 days are over, with the day they ended, and nothing changes', async () => {
    const order = await bought({ ago: 7 * DAY + MINUTE });
    const ended = formatDate(new Date(order.paidAt.getTime() + 7 * DAY));
    expect(await ask(order)).toEqual({
      ok: false,
      code: 'CLOSED',
      message: `The 7-day refund window ended on ${ended}. For a problem with it, raise a complaint.`,
      fieldErrors: undefined,
    });
    expect(await orderNow(order)).toMatchObject({ status: 'fulfilled' });
    expect((await orderNow(order))?.refund).toBeUndefined();
    expect(await lines(order)).toHaveLength(1);
    // A minute before the end it still goes through.
    const inTime = await bought({ ago: 7 * DAY - MINUTE });
    expect(await ask(inTime)).toMatchObject({ ok: true });
  });

  it('gives a test back until one was started, and a series until any of its tests was', async () => {
    Object.assign(env(), EDGE);
    const test = await bought({ item: 'test' });
    expect(await TestGrant.exists({ userId: test.person._id, assessmentId: test.itemId })).not.toBeNull();
    const started = await bought({ item: 'test' });
    await Submission.collection.insertOne({
      workspaceId: new Types.ObjectId(TEST_WORKSPACE_ID),
      assessmentId: started.itemId,
      studentId: started.person._id,
      attemptNo: 1,
      status: 'in_progress',
    });
    expect(await ask(started)).toMatchObject({
      code: 'CLOSED',
      message: 'You have started a test of this, so it can no longer be returned here.',
    });
    expect(await TestGrant.exists({ userId: started.person._id })).not.toBeNull();
    expect(await ask(test)).toMatchObject({ ok: true });
    // The grant is gone; nothing else of theirs is.
    expect(await TestGrant.exists({ userId: test.person._id })).toBeNull();
    // M23: they may hold a ticket that starts it, so the test's room is told; nobody else was taken out of anything.
    const jobs = await computeQueue().getJobs(['waiting', 'delayed', 'prioritized']);
    expect(jobs.flatMap(({ name, data }) => (name === 'takenOut' ? [data] : []))).toMatchObject([
      { userIds: [String(test.person._id)] },
    ]);

    const paper = newId();
    const series = await TestSeries.create({ title: `A series ${n}`, testIds: [newId(), paper], createdBy: newId() });
    const whole = await bought({ item: 'series', itemId: series._id });
    await Submission.collection.insertOne({
      workspaceId: new Types.ObjectId(TEST_WORKSPACE_ID),
      assessmentId: paper,
      studentId: whole.person._id,
      attemptNo: 1,
      status: 'submitted',
    });
    expect(await ask(whole)).toMatchObject({ code: 'CLOSED' });
    // The superadmin still may.
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: whole.ref, reason: 'The series was withdrawn.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await TestGrant.exists({ userId: whole.person._id })).toBeNull();
  });

  it('sells and gives back a test where no courses are run at all (STO-15)', async () => {
    // A workspace made for tests alone: nothing of courses is switched on.
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: ['core', 'tests', 'store'] } });
    try {
      const taken = await bought({ item: 'test' });
      expect(await orderNow(taken)).toMatchObject({ item: 'test', status: 'fulfilled', offeringId: null });
      expect(await TestGrant.exists({ userId: taken.person._id, assessmentId: taken.itemId })).not.toBeNull();
      await Submission.collection.insertOne({
        workspaceId: new Types.ObjectId(TEST_WORKSPACE_ID),
        assessmentId: taken.itemId,
        studentId: taken.person._id,
        attemptNo: 1,
        status: 'submitted',
      });
      // Once taken it is not theirs to return, but the workspace may still give the money back,
      expect(await ask(taken)).toMatchObject({ code: 'CLOSED' });
      const owner = await makeUser({ presets: ['owner'] });
      await signInAs(owner);
      const refund = (ref: string) => refundSale(form({ ref, reason: 'The paper had a wrong key.' }));
      // until the sale has gone out in a payout.
      const paidOut = await bought({ item: 'test' });
      await Earning.updateOne({ orderId: paidOut._id, kind: 'sale' }, { $set: { payoutId: newId() } });
      await signInAs(owner);
      expect(await refund(paidOut.ref)).toMatchObject({ code: 'CONFLICT' });
      expect(await refund(taken.ref)).toMatchObject({ ok: true });
      expect(await orderNow(taken)).toMatchObject({ status: 'refunding', refund: { by: 'workspace' } });
      expect(await TestGrant.exists({ userId: taken.person._id })).toBeNull();
      expect(await TestGrant.exists({ userId: paidOut.person._id })).not.toBeNull();
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
    }
  });

  it('passes a fourth refund in 90 days to a person, who grants it or says why not', async () => {
    const person = await bought();
    const earlier = await Promise.all([0, 1, 2].map(() => bought()));
    // The same account was refunded three times lately, here and elsewhere.
    await Order.updateMany(
      { _id: { $in: earlier.map((order) => order._id) } },
      {
        $set: {
          buyerId: person.person._id,
          status: 'refunded',
          refund: { requestedAt: new Date(Date.now() - 30 * DAY), by: 'buyer' },
        },
      },
      { strict: false, overwriteImmutable: true },
    );
    expect(await ask(person)).toEqual({
      ok: true,
      data: { state: 'review', message: 'We have passed this request to our team. They reply within 48 hours.' },
    });
    const waiting = await orderNow(person);
    expect(waiting).toMatchObject({ status: 'fulfilled', refund: { by: 'buyer' } });
    expect(await Enrollment.exists({ studentId: person.person._id, status: 'active' })).not.toBeNull();
    expect(await lines(person)).toHaveLength(1);
    expect(await job('refund', person)).toBeUndefined();
    expect((await audits(person._id)).at(-1)).toBe('order.refund_requested');

    // Not granted: the request is taken off, and the learner is told why.
    await signInAs(superadmin);
    expect(await declineRefund(form({ ref: person.ref, reason: 'Every lesson was watched.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect((await orderNow(person))?.refund).toBeUndefined();
    expect((await audits(person._id)).at(-1)).toBe('order.refund_declined');
    const mails = await mailQueue().getJobs(['waiting', 'prioritized']);
    const told = mails.find((mail) => mail.id?.startsWith(`mail-refund-declined-${person.id}-`));
    expect(told?.data).toMatchObject({
      to: person.person.email,
      subject: `About your refund request for ${person.title}`,
    });
    expect(told && 'text' in told.data ? told.data.text : '').toContain('Why: Every lesson was watched.');
    expect(await declineRefund(form({ ref: person.ref, reason: 'Again.' }))).toMatchObject({ code: 'CONFLICT' });

    // Asked again and granted: the refund starts, dated from the request.
    expect(await ask(person)).toEqual({
      ok: true,
      data: { state: 'review', message: 'We have passed this request to our team. They reply within 48 hours.' },
    });
    const asked = (await orderNow(person))?.refund?.requestedAt;
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: person.ref, reason: 'Granted after a call.' }))).toMatchObject({
      ok: true,
    });
    expect(await orderNow(person)).toMatchObject({
      status: 'refunding',
      refund: { by: 'superadmin', reason: 'Granted after a call.', requestedAt: asked },
    });
  });

  it('does not count refunds of over 90 days ago, nor those someone else gave', async () => {
    const person = await bought();
    const earlier = await Promise.all([0, 1, 2, 3, 4, 5].map(() => bought()));
    const refunded = (ids: unknown[], ago: number, by: string) =>
      Order.updateMany(
        { _id: { $in: ids } },
        {
          $set: {
            buyerId: person.person._id,
            status: 'refunded',
            refund: { requestedAt: new Date(Date.now() - ago), by },
          },
        },
        { strict: false, overwriteImmutable: true },
      );
    // Three of 91 days ago, and three the superadmin gave last week: none is the learner's own of the last 90 days.
    await refunded(
      earlier.slice(0, 3).map((order) => order._id),
      91 * DAY,
      'buyer',
    );
    await refunded(
      earlier.slice(3).map((order) => order._id),
      7 * DAY,
      'superadmin',
    );
    expect(await ask(person)).toEqual({
      ok: true,
      data: {
        state: 'started',
        message: 'Refund started. The money goes back to how you paid, in 5 to 7 working days.',
      },
    });
  });

  it('starts once when two requests arrive at the same moment', async () => {
    const order = await bought();
    const by = { by: 'superadmin' as const, actorId: String(superadmin._id), reason: 'Twice at once.' };
    const answers = await Promise.allSettled([
      refundOrder(order.id, by, new Date()),
      refundOrder(order.id, by, new Date()),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected']);
    const refused = answers.find((answer) => answer.status === 'rejected');
    expect(refused?.status === 'rejected' && refused.reason).toMatchObject({
      code: 'CONFLICT',
      message: 'A refund of this order has already started.',
    });
    expect(await lines(order)).toHaveLength(2);
    expect((await audits(order._id)).filter((action) => action === 'order.refunded_by_platform')).toHaveLength(1);
  });

  it('is for whoever paid: another’s order number finds nothing, and five requests a day are the most', async () => {
    const [mine, theirs] = [await bought(), await bought()];
    await signInAtAddress(mine.person, slug);
    await expect(requestRefund(form({ ref: theirs.ref }))).rejects.toMatchObject(NOT_FOUND);
    await expect(requestRefund(form({ ref: 'AAAAA-AAAAA' }))).rejects.toMatchObject(NOT_FOUND);
    expect(await requestRefund(form({ ref: 'not a number' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await orderNow(theirs)).toMatchObject({ status: 'fulfilled' });
    switchBrowser(new Map());
    expect(await requestRefund(form({ ref: mine.ref }))).toMatchObject({ code: 'UNAUTHENTICATED' });
    await signInAtAddress(mine.person, slug);
    // Two went above; three more reach the limit.
    for (let i = 0; i < 3; i++) await requestRefund(form({ ref: mine.ref })).catch(() => null);
    expect(await requestRefund(form({ ref: mine.ref }))).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

// M21 Q39: until its hand-in our database does not know that a test at the edge was begun. The edge is stood in for: what
// each test's room answers when it is asked who had begun, and when it is told to take them out.
describe('a learner who may be in the middle of a test at the edge asks for their money back', () => {
  const STARTED = 'You have started a test of this, so it can no longer be returned here.';
  type Room = { test: string; at: number; studentIds: string[] };
  let asked: Room[] = [];
  let begun: (room: Room) => boolean;

  beforeEach(() => {
    Object.assign(env(), EDGE);
    asked = [];
    begun = () => false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const [, test = ''] = /^https:\/\/edge\.test\/sit\/room\/([a-f\d]{24})$/.exec(String(url)) ?? [];
      const { at, studentIds } = RoomPeople.parse(JSON.parse(String(init?.body)));
      const room = { test, at, studentIds };
      asked.push(room);
      return Response.json({ begun: begun(room) ? studentIds : [] });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const atEdge = (settledAt: Date | null = null) =>
    makeAssessment({ pack: { sha256: 'a'.repeat(64), bytes: 9, packedAt: new Date(), settledAt } });
  const boughtTest = async (over: { ago?: number } = {}) =>
    bought({ ...over, item: 'test', itemId: (await atEdge())._id });
  const untouched = async (order: Bought) => {
    expect((await orderNow(order))?.status).toBe('fulfilled');
    expect((await orderNow(order))?.refund).toBeUndefined();
    expect(await TestGrant.exists({ userId: order.person._id, orderId: order._id })).not.toBeNull();
    expect(await lines(order)).toHaveLength(1);
    expect(await job('refund', order)).toBeUndefined();
  };

  it('is refused once they have begun it, and is taken out of nothing', async () => {
    const order = await boughtTest();
    begun = () => true;
    expect(await ask(order)).toMatchObject({ code: 'CLOSED', message: STARTED });
    await untouched(order);
    expect(asked).toEqual([{ test: String(order.itemId), at: 0, studentIds: [String(order.person._id)] }]);
  });

  it('is taken out of the test before the money moves, when they have not begun it', async () => {
    const order = await boughtTest();
    const states: (string | undefined)[] = [];
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      asked.push({ test: '', ...RoomPeople.parse(JSON.parse(String(init?.body))) });
      states.push((await orderNow(order))?.status);
      return Response.json({ begun: [] });
    });
    const before = Date.now();
    expect(await ask(order)).toMatchObject({ ok: true, data: { state: 'started' } });
    expect(asked.map(({ at }) => at)).toEqual([0, expect.any(Number)]);
    expect(asked[1].at).toBeGreaterThanOrEqual(before);
    expect(states).toEqual(['fulfilled', 'fulfilled']);
    expect((await orderNow(order))?.status).toBe('refunding');
    expect(await TestGrant.exists({ userId: order.person._id })).toBeNull();
  });

  it('is refused when they begin it in the moment between', async () => {
    const order = await boughtTest();
    begun = ({ at }) => at > 0;
    expect(await ask(order)).toMatchObject({ code: 'CLOSED', message: STARTED });
    expect(asked).toHaveLength(2);
    await untouched(order);
  });

  it('is refused while the service does not answer; the superadmin is not kept waiting by it', async () => {
    const order = await boughtTest();
    vi.mocked(fetch).mockRejectedValue(new Error('no route'));
    expect(await ask(order)).toMatchObject({
      code: 'INTEGRATION',
      message: 'The test service is not answering. Try again in a minute.',
    });
    await untouched(order);
    await signInAs(superadmin);
    const reason = 'The test was withdrawn.';
    expect(await refundAnyOrder(form({ ref: order.ref, reason }))).toMatchObject({ ok: true });
    expect((await orderNow(order))?.status).toBe('refunding');
  });

  it('is asked of every test of a series but those whose sheets are all in, and of none once the 7 days are over', async () => {
    const [first, second, settled, ours] = [await atEdge(), await atEdge(), await atEdge(new Date()), newId()];
    const testIds = [first._id, second._id, settled._id, ours];
    const boughtSeries = async (ago = 0) => {
      const { _id: itemId } = await TestSeries.create({ title: `At the edge ${n}`, testIds, createdBy: newId() });
      return bought({ item: 'series', itemId, ago });
    };
    const late = await boughtSeries(8 * DAY);
    expect(await ask(late)).toMatchObject({ code: 'CLOSED', message: expect.stringContaining('7-day refund window') });
    expect(asked).toEqual([]);
    const order = await boughtSeries();
    begun = ({ test }) => test === String(second._id);
    expect(await ask(order)).toMatchObject({ code: 'CLOSED', message: STARTED });
    expect(new Set(asked.map(({ test }) => test))).toEqual(new Set([String(first._id), String(second._id)]));
    await untouched(order);
  });

  it('is asked before a request that waits for a person as well, and stays in the test while it waits', async () => {
    const order = await boughtTest();
    const earlier = await Promise.all([0, 1, 2].map(() => bought()));
    const refund = { requestedAt: new Date(Date.now() - 30 * DAY), by: 'buyer' };
    await Order.updateMany(
      { _id: { $in: earlier.map(({ _id }) => _id) } },
      { $set: { buyerId: order.person._id, status: 'refunded', refund } },
      { strict: false, overwriteImmutable: true },
    );
    begun = () => true;
    expect(await ask(order)).toMatchObject({ code: 'CLOSED', message: STARTED });
    await untouched(order);
    begun = () => false;
    expect(await ask(order)).toMatchObject({ ok: true, data: { state: 'review' } });
    expect(asked.map(({ at }) => at)).toEqual([0, 0]);
    expect(await TestGrant.exists({ userId: order.person._id })).not.toBeNull();
  });
});

describe('the superadmin refunds (STO-09)', () => {
  it('after the learner’s window, with a reason, written as the platform’s support', async () => {
    const order = await bought({ ago: 60 * DAY });
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: order.ref, reason: 'The course was never finished.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await orderNow(order)).toMatchObject({
      status: 'refunding',
      refund: { by: 'superadmin', reason: 'The course was never finished.' },
    });
    const entry = await AuditLog.findOne({ entityId: order._id, action: 'order.refunded_by_platform' }).lean();
    expect(entry).toMatchObject({ support: true, reason: 'The course was never finished.' });
    expect(String(entry?.actorId)).toBe(String(superadmin._id));
    expect(await lines(order)).toHaveLength(2);
  });

  it('not after six months, counted as 180 days, when the gateway would refuse', async () => {
    const old = await bought({ ago: 180 * DAY + HOUR });
    const inTime = await bought({ ago: 180 * DAY - HOUR });
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: old.ref, reason: 'Late.' }))).toMatchObject({
      code: 'CLOSED',
      message: 'This payment is over 6 months old. Refund it from the bank and add an adjustment.',
    });
    expect(await orderNow(old)).toMatchObject({ status: 'fulfilled' });
    expect(await refundAnyOrder(form({ ref: inTime.ref, reason: 'Just in time.' }))).toMatchObject({ ok: true });
  });

  it('needs a reason, an order that exists, and to be the superadmin', async () => {
    const order = await bought();
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: order.ref, reason: ' ' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { reason: ['Give a reason.'] },
    });
    await expect(refundAnyOrder(form({ ref: 'AAAAA-AAAAA', reason: 'None such.' }))).rejects.toMatchObject(NOT_FOUND);
    for (const other of [await makeUser({ presets: ['owner'] }), order.person]) {
      await signInAs(other);
      expect(await refundAnyOrder(form({ ref: order.ref, reason: 'Mine to give?' }))).toMatchObject({
        code: 'FORBIDDEN',
      });
      expect(await declineRefund(form({ ref: order.ref, reason: 'No.' }))).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(await orderNow(order)).toMatchObject({ status: 'fulfilled' });
  });

  it('gives back what was really paid when the amount differed, though nothing had been given', async () => {
    const order = await bought();
    // As T9 leaves an order whose payment was short: paid, marked, never given.
    await Enrollment.deleteMany({ studentId: order.person._id });
    await Earning.deleteMany({ orderId: order._id });
    await Order.updateOne(
      { _id: order._id },
      { $set: { status: 'paid', problem: 'amount' }, $unset: { fulfilledAt: '' } },
    );
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: order.ref, reason: 'The amount paid differs.' }))).toMatchObject({
      ok: true,
    });
    expect(await orderNow(order)).toMatchObject({ status: 'refunding', problem: 'amount' });
    expect(await lines(order)).toEqual([]);
    gateway.payment.mockResolvedValue({ ...order.paid, amount: 44_900 });
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(gateway.refund).toHaveBeenCalledWith({ paymentId: order.paid.id, amount: 44_900, key: order.ref });
  });

  it('may refund a sale already paid out; the workspace may not', async () => {
    const [paidOut, other] = [await bought({ ago: 10 * DAY }), await bought({ ago: 10 * DAY })];
    await Earning.updateMany({ orderId: { $in: [paidOut._id, other._id] } }, { $set: { payoutId: newId() } });
    await expect(
      refundOrder(other.id, { by: 'workspace', actorId: String(newId()), reason: 'Asked.' }, new Date()),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'This sale has already been paid out to you. Write to us to refund it.',
    });
    expect(await orderNow(other)).toMatchObject({ status: 'fulfilled' });
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: paidOut.ref, reason: 'After the payout.' }))).toMatchObject({ ok: true });
    // The refund's line is in no payout: the next payout takes it off what is due.
    const [, refund] = await lines(paidOut);
    expect(refund).toMatchObject({ kind: 'refund', share: -40_174, payoutId: null });
  });

  it('refuses an order nothing was paid for', async () => {
    const order = await bought();
    await Order.updateOne(
      { _id: order._id },
      { $set: { amount: 0, price: 0 } },
      { strict: false, overwriteImmutable: true },
    );
    await signInAs(superadmin);
    expect(await refundAnyOrder(form({ ref: order.ref, reason: 'It was free.' }))).toMatchObject({
      code: 'CONFLICT',
      message: 'Nothing was paid for this order, so there is nothing to give back.',
    });
  });
});

describe('a course that filled up after the payment (J5)', () => {
  it('is not given, and the money starts back by itself', async () => {
    const order = await bought();
    // As the payment found it: paid, not yet given, and the run full meanwhile.
    await Enrollment.deleteMany({ studentId: order.person._id });
    await Earning.deleteMany({ orderId: order._id });
    await Order.updateOne({ _id: order._id }, { $set: { status: 'paid' }, $unset: { fulfilledAt: '' } });
    await fillRun(order.offeringId, MAX_ENROLLMENTS);
    // Live classes hold a run at a thousand students (M23).
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: [...MODULES, 'live'] } });
    try {
      expect(await fulfilOrder(order.id, new Date())).toBe('full');
    } finally {
      await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
    }
    expect(await orderNow(order)).toMatchObject({
      status: 'refunding',
      problem: 'full',
      refund: { by: 'system', reason: 'The course is full.' },
    });
    expect(await Enrollment.exists({ offeringId: order.offeringId, studentId: order.person._id })).toBeNull();
    expect(await job('refund', order)).toBeDefined();
    expect((await audits(order._id)).at(-1)).toBe('order.refunded_by_platform');
  });
});

describe('when the gateway does not send the refund', () => {
  it('keeps the order for a person after the job’s last try, with what the gateway said', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    gateway.refund.mockRejectedValue(refused());
    await expect(storeRefund({ orderId: order.id }, new Date(), false)).rejects.toThrow('Payments are unavailable');
    expect((await orderNow(order))?.problem).toBeUndefined();
    await expect(storeRefund({ orderId: order.id }, new Date(), true)).rejects.toThrow('Payments are unavailable');
    expect(await orderNow(order)).toMatchObject({
      status: 'refunding',
      problem: 'refund',
      refund: { error: 'invalid request sent' },
    });
    // Tried again later, it goes through, and nothing is left for a person.
    gateway.refund.mockResolvedValue({ id: 'rfnd_SecondTime0001', status: 'processed' });
    await storeRefund({ orderId: order.id }, new Date(), false);
    const done = await orderNow(order);
    expect(done).toMatchObject({ status: 'refunded', refund: { gatewayId: 'rfnd_SecondTime0001' } });
    expect(done?.refund?.error).toBeUndefined();
    expect(done?.problem).toBeUndefined();
  });

  it('is sent again by the superadmin, under the same key when it was refused and a new one when it was lost', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    const resend = () => resendAnyRefund(form({ ref: order.ref }));
    await signInAs(superadmin);
    // On its way still: there is nothing to send again.
    expect(await resend()).toMatchObject({ code: 'CONFLICT', message: 'This refund is on its way already.' });
    gateway.refund.mockRejectedValueOnce(refused());
    await expect(storeRefund({ orderId: order.id }, new Date(), true)).rejects.toThrow();
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(await resend()).toMatchObject({ code: 'FORBIDDEN' });

    await signInAs(superadmin);
    await (await job('refund', order))?.remove();
    expect(await resend()).toEqual({ ok: true, data: undefined });
    expect(await job('refund', order)).toBeDefined();
    expect(await orderNow(order)).toMatchObject({ status: 'refunding' });
    expect((await orderNow(order))?.problem).toBeUndefined();
    expect(await audits(order._id)).toContain('order.refund_resent');
    await storeRefund({ orderId: order.id }, new Date(), false);
    // The gateway has it now, and is not asked again while it is on its way.
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(gateway.refund.mock.calls.map(([sent]) => sent.key)).toEqual([order.ref, order.ref]);

    // The gateway took it and then could not send it: its key would only answer with the lost one.
    const lost = (await orderNow(order))?.refund?.gatewayId ?? '';
    expect((await webhook(refundEvent('refund.failed', order, lost))).status).toBe(200);
    expect(await resend()).toMatchObject({ ok: true });
    gateway.refund.mockResolvedValueOnce({ id: 'rfnd_SentAnew0001', status: 'processed' });
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(gateway.refund.mock.calls.at(-1)?.[0].key).toBe(`${order.ref}-${lost.slice(-6)}`);
    expect(await orderNow(order)).toMatchObject({ status: 'refunded', refund: { gatewayId: 'rfnd_SentAnew0001' } });
    // Done: nothing is asked for a third time.
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect(gateway.refund).toHaveBeenCalledTimes(3);
    expect(await resend()).toMatchObject({ code: 'CONFLICT' });
  });

  it('is tried again by the sweep at an hour and six and not between, once the gateway has refused it', async () => {
    const [hour, between, lost] = [await bought(), await bought(), await bought()];
    for (const order of [hour, between, lost]) {
      await ask(order);
      await (await job('refund', order))?.remove();
      await Order.updateOne({ _id: order._id }, { $set: { problem: 'refund', 'refund.error': 'no' } });
    }
    const since = (ms: number) => ({ $set: { 'refund.requestedAt': new Date(Date.now() - ms) } });
    await Order.updateOne({ _id: hour._id }, since(HOUR + 5 * MINUTE));
    await Order.updateOne({ _id: between._id }, since(3 * HOUR));
    await Order.updateOne({ _id: lost._id }, since(HOUR + 5 * MINUTE));
    await Order.updateOne(
      { _id: lost._id },
      { $set: { 'refund.gatewayId': 'rfnd_Lost0001', 'refund.status': 'failed' } },
    );
    await storeSweep(new Date());
    expect(await job('refund', hour)).toBeDefined();
    expect(await job('refund', between)).toBeUndefined();
    // One the gateway took and lost waits for a person: a new one may only be asked for by them.
    expect(await job('refund', lost)).toBeUndefined();
  });

  it('keeps the order for a person when the gateway says the refund failed', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    await storeRefund({ orderId: order.id }, new Date(), false);
    const id = (await orderNow(order))?.refund?.gatewayId ?? '';
    expect((await webhook(refundEvent('refund.failed', order, id))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({
      status: 'refunding',
      problem: 'refund',
      refund: { status: 'failed' },
    });
    expect(await job('credit', order)).toBeUndefined();
  });

  it('ignores word of a refund the order does not hold', async () => {
    const order = await bought();
    await ask(order);
    gateway.payment.mockResolvedValue(order.paid);
    await storeRefund({ orderId: order.id }, new Date(), false);
    expect((await webhook(refundEvent('refund.processed', order, 'rfnd_SomeoneElses01'))).status).toBe(200);
    expect(await orderNow(order)).toMatchObject({ status: 'refunding' });
  });

  it('is asked about by the sweep an hour on, and sent again if it never was', async () => {
    const [slow, lost, fresh, marked] = [await bought(), await bought(), await bought(), await bought()];
    gateway.payment.mockImplementation(async (id) => {
      const order = [slow, lost, fresh, marked].find((o) => o.paid.id === id);
      if (!order) throw new Error('no such payment');
      return order.paid;
    });
    for (const order of [slow, fresh, marked]) {
      await ask(order);
      await storeRefund({ orderId: order.id }, new Date(), false);
    }
    await ask(lost);
    await (await job('refund', lost))?.remove();
    await Order.updateOne({ _id: marked._id }, { $set: { problem: 'refund' } });
    const old = new Date(Date.now() - 2 * HOUR);
    await Order.updateMany({ _id: { $in: [slow._id, lost._id, marked._id] } }, { $set: { 'refund.requestedAt': old } });
    gateway.asked.mockResolvedValue({ status: 'processed' });
    await storeSweep(new Date());
    expect(gateway.asked).toHaveBeenCalledTimes(1);
    expect(gateway.asked).toHaveBeenCalledWith(slow.paid.id, `rfnd_For${slow.ref.replace('-', '')}`);
    expect(await orderNow(slow)).toMatchObject({ status: 'refunded' });
    expect(await job('refund', lost)).toBeDefined();
    expect(await orderNow(fresh)).toMatchObject({ status: 'refunding' });
    expect(await orderNow(marked)).toMatchObject({ status: 'refunding', problem: 'refund' });
  });

  it('settles a refund once, however often it is told', async () => {
    const order = await bought();
    await ask(order);
    await settleRefund(order.id, 'processed', new Date());
    const first = await orderNow(order);
    await settleRefund(order.id, 'processed', new Date(Date.now() + HOUR));
    await settleRefund(order.id, 'failed', new Date());
    expect(await orderNow(order)).toEqual(first);
    expect((await audits(order._id)).filter((action) => action === 'order.refunded')).toHaveLength(1);
  });
});

describe('a line added to a workspace’s ledger by hand (STO-10)', () => {
  it('pays it more or takes from it, with the reason, as the platform’s support', async () => {
    await signInAs(superadmin);
    const owner = await makeUser({ presets: ['owner'] });
    const shop = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Adjusted');
    expect(
      await addAdjustment(
        form({ workspaceId: shop.id, direction: 'more', amount: '250', reason: 'A refund we owed.' }),
      ),
    ).toEqual({ ok: true, data: undefined });
    expect(
      await addAdjustment(form({ workspaceId: shop.id, direction: 'less', amount: '99.50', reason: 'Paid twice.' })),
    ).toEqual({ ok: true, data: undefined });
    const added = await withWorkspace(shop.id, () => Earning.find({}).sort({ at: 1, _id: 1 }).lean());
    expect(added).toMatchObject([
      {
        kind: 'adjustment',
        share: 25_000,
        amount: 0,
        gst: 0,
        taxable: 0,
        fee: 0,
        note: 'A refund we owed.',
        orderId: null,
      },
      { kind: 'adjustment', share: -9_950, note: 'Paid twice.' },
    ]);
    expect(added[0]?.payableAt).toEqual(added[0]?.at);
    const entry = await withWorkspace(shop.id, () => AuditLog.findOne({ action: 'earning.adjusted' }).lean());
    expect(entry).toMatchObject({ support: true, reason: 'A refund we owed.', after: { share: 25_000 } });
  });

  it('refuses an amount that is none, a workspace that is none, and anyone but the superadmin', async () => {
    await signInAs(superadmin);
    for (const amount of ['0', '-5', 'abc', '50000.01', '1.005']) {
      expect(
        await addAdjustment(form({ workspaceId: TEST_WORKSPACE_ID, direction: 'more', amount, reason: 'Why.' })),
        amount,
      ).toMatchObject({ code: 'VALIDATION' });
    }
    await expect(
      addAdjustment(form({ workspaceId: String(newId()), direction: 'more', amount: '10', reason: 'Why.' })),
    ).rejects.toMatchObject(NOT_FOUND);
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(
      await addAdjustment(form({ workspaceId: TEST_WORKSPACE_ID, direction: 'more', amount: '10', reason: 'Why.' })),
    ).toMatchObject({ code: 'FORBIDDEN' });
    expect(await Earning.countDocuments({ kind: 'adjustment' })).toBe(0);
  });
});
