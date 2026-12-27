import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { getMyCourseExtras, getMyPurchase, listMyPurchases, PURCHASES_PAGE } from '@/lib/data/purchases';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { codeFromBytes } from '@/lib/domain/test-files';
import { Enrollment } from '@/lib/models/enrollment';
import { Invoice } from '@/lib/models/invoice';
import { Order } from '@/lib/models/order';
import { Review } from '@/lib/models/review';
import { Submission } from '@/lib/models/submission';
import { Workspace } from '@/lib/models/workspace';
import { withWorkspace } from '@/lib/tenancy';
import { makeUser, newId, TEST_WORKSPACE_ID } from '../factories';

// M21 T19 (STO-09, STO-11, STO-12; J6, J10, J11): what a learner reads of their own purchases, in every workspace, and
// what their own page of a course adds once it was bought or finished.

const DAY = 86_400_000;
const NOW = new Date('2026-12-27T06:00:00Z');
type Status = 'created' | 'paid' | 'fulfilled' | 'refunding' | 'refunded' | 'failed';

let slug = '';

// An order of `buyer`, in the tests' workspace unless another is named.
async function bought(
  buyer: { _id: Types.ObjectId; name: string },
  over: {
    status?: Status;
    paidAt?: Date;
    amount?: number;
    item?: 'course' | 'test';
    learner?: { _id: Types.ObjectId };
    workspaceId?: string;
    title?: string;
    listingId?: Types.ObjectId;
  } = {},
) {
  const amount = over.amount ?? 49_900;
  return withWorkspace(over.workspaceId ?? TEST_WORKSPACE_ID, () =>
    Order.create({
      ref: codeFromBytes(randomBytes(10)),
      listingId: over.listingId ?? newId(),
      item: over.item ?? 'course',
      itemId: newId(),
      ...((over.item ?? 'course') === 'course' && { offeringId: newId() }),
      access: { kind: 'always' },
      title: over.title ?? 'Physics Basics',
      buyerId: buyer._id,
      learnerId: (over.learner ?? buyer)._id,
      buyer: { name: buyer.name, email: 'riya@example.test', state: 'OD' },
      source: 'link',
      price: amount,
      discount: 0,
      amount,
      gstBps: 1_800,
      feeBps: 500,
      taxable: amount === 0 ? 0 : 42_288,
      gst: amount === 0 ? 0 : 7_612,
      fee: amount === 0 ? 0 : 2_114,
      share: amount === 0 ? 0 : 40_174,
      status: over.status ?? 'fulfilled',
      paidAt: over.paidAt ?? new Date(NOW.getTime() - DAY),
      ...(amount > 0 && { gateway: { orderId: `order_Of${randomBytes(6).toString('hex')}`, method: 'upi' } }),
      consent: { terms: 1, refunds: 1, privacy: 1, at: NOW },
    }),
  );
}

beforeAll(async () => {
  await db();
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
});

describe('a learner’s purchases, wherever they were made (J6 step 1)', () => {
  it('lists what they paid for in every workspace, newest first, ten a page, each with how it stands', async () => {
    const riya = await makeUser();
    const owner = await makeUser({ presets: ['owner'] });
    const far = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Far School');
    const made: Status[] = ['fulfilled', 'created', 'paid', 'refunding', 'refunded', 'failed'];
    for (const status of made) await bought(riya, { status, title: `A ${status} course` });
    await bought(riya, { workspaceId: far.id, title: 'Chemistry at Far School' });
    await bought(await makeUser(), { title: 'Somebody else’s' });
    const page = await listMyPurchases(String(riya._id), 1);
    // The try that was given up is not a purchase.
    expect(page.total).toBe(6);
    expect(page.rows.map((row) => [row.title, row.workspace, row.status])).toEqual([
      ['Chemistry at Far School', 'Far School', 'paid'],
      ['A refunded course', 'Test workspace', 'refunded'],
      ['A refunding course', 'Test workspace', 'refunding'],
      ['A paid course', 'Test workspace', 'confirming'],
      ['A created course', 'Test workspace', 'pending'],
      ['A fulfilled course', 'Test workspace', 'paid'],
    ]);
    expect(page.rows[0]).toMatchObject({ amount: 49_900, paidAt: new Date(NOW.getTime() - DAY) });
    // On one workspace's address: what was bought there, and nothing of another's by its number.
    const there = await listMyPurchases(String(riya._id), 1, far.id);
    expect([there.total, there.rows.map((row) => row.title)]).toEqual([1, ['Chemistry at Far School']]);
    expect((await listMyPurchases(String(riya._id), 1, TEST_WORKSPACE_ID)).total).toBe(5);
    const farRef = page.rows[0]?.ref ?? '';
    expect(await getMyPurchase(String(riya._id), farRef, NOW, far.id)).toMatchObject({ workspace: 'Far School' });
    expect(await getMyPurchase(String(riya._id), farRef, NOW, TEST_WORKSPACE_ID)).toBeNull();
    expect(page.rows[0]?.ref).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    for (let i = 0; i < 6; i++) await bought(riya, { title: `More ${i}` });
    expect(PURCHASES_PAGE).toBe(10);
    expect((await listMyPurchases(String(riya._id), 1)).rows).toHaveLength(10);
    expect((await listMyPurchases(String(riya._id), 2)).rows.map((row) => row.title)).toEqual([
      'A created course',
      'A fulfilled course',
    ]);
    expect(await listMyPurchases(String(newId()), 1)).toEqual({ rows: [], total: 0 });
  });
});

describe('one purchase, for its panel (J6)', () => {
  it('says what was paid and how, where it opens, and gives its invoice once drawn', async () => {
    const riya = await makeUser();
    const order = await bought(riya);
    const read = () => getMyPurchase(String(riya._id), order.ref, NOW);
    expect(await read()).toMatchObject({
      ref: order.ref,
      title: 'Physics Basics',
      workspace: 'Test workspace',
      amount: 49_900,
      gst: 7_612,
      status: 'paid',
      item: 'course',
      method: 'upi',
      invoice: null,
      creditNote: null,
      refundedAt: null,
      learns: true,
      review: null,
    });
    expect((await read())?.opens).toMatch(new RegExp(`^http://${slug}\\.[^/]+/courses/${String(order.offeringId)}$`));
    const document = {
      financialYear: '26-27',
      orderId: order._id,
      workspaceId: TEST_WORKSPACE_ID,
      buyerId: riya._id,
      issuedAt: NOW,
      seller: {
        legalName: 'Devsomeware Private Limited',
        address: 'Bhubaneswar',
        state: 'OD' as const,
        gstin: '21ABCDE1234F1Z5',
      },
      buyer: { name: riya.name, email: 'riya@example.test', state: 'OD' as const },
      sac: '999293',
      description: 'Online course: Physics Basics',
      placeOfSupply: 'OD' as const,
      taxable: 42_288,
      cgst: 3_806,
      sgst: 3_806,
      igst: 0,
      total: 49_900,
      rateBps: 1_800,
    };
    const number = `INV/26-27/${String(Math.floor(Math.random() * 900_000) + 100_000)}`;
    await Invoice.create({ ...document, kind: 'invoice', number });
    expect((await read())?.invoice).toEqual({ number, key: null });
    await Invoice.updateOne({ number }, { $set: { fileKey: 'a/key/of/the/invoice.pdf' } });
    expect((await read())?.invoice).toEqual({ number, key: 'a/key/of/the/invoice.pdf' });
    expect((await getMyPurchase(String(riya._id), (await bought(riya)).ref, NOW))?.invoice).toBeNull();
    // Not theirs: somebody else's order number, and their own number asked by somebody else.
    expect(await getMyPurchase(String(riya._id), 'AAAAA-AAAAA', NOW)).toBeNull();
    expect(await getMyPurchase(String((await makeUser())._id), order.ref, NOW)).toBeNull();
  });

  it('says until when a refund may be asked for, and why it may not', async () => {
    const riya = await makeUser();
    const paidAt = new Date('2026-12-21T05:00:00Z');
    const inside = await bought(riya, { paidAt });
    const read = (ref: string, now: Date) => getMyPurchase(String(riya._id), ref, now);
    // Seven days: until 28 Dec 2026, 05:00 UTC. A minute before it may; at that minute it may not.
    const until = new Date('2026-12-28T05:00:00Z');
    expect((await read(inside.ref, new Date(until.getTime() - 60_000)))?.refund).toEqual({
      until,
      days: 7,
      refusal: null,
      asked: false,
    });
    expect((await read(inside.ref, until))?.refund).toMatchObject({ until, refusal: 'window' });
    // A request that waits for a person shows as asked.
    await Order.updateOne({ _id: inside._id }, { $set: { refund: { requestedAt: NOW, by: 'buyer' } } });
    expect((await read(inside.ref, NOW))?.refund).toMatchObject({ refusal: null, asked: true });
    // A test once started is not returned here; a free thing has nothing to return; one on its way back is past asking.
    const test = await bought(riya, { item: 'test', paidAt });
    expect((await read(test.ref, NOW))?.refund).toMatchObject({ refusal: null });
    await Submission.create({
      assessmentId: test.itemId,
      studentId: riya._id,
      attemptNo: 1,
      startedAt: NOW,
      deadlineAt: new Date(NOW.getTime() + 3_600_000),
      status: 'in_progress',
    });
    expect((await read(test.ref, NOW))?.refund).toMatchObject({ refusal: 'started' });
    expect((await read((await bought(riya, { amount: 0 })).ref, NOW))?.refund).toBeNull();
    const back = await bought(riya, { status: 'refunded', paidAt });
    await Order.updateOne(
      { _id: back._id },
      { $set: { refund: { requestedAt: NOW, by: 'buyer', processedAt: new Date('2026-12-27T08:00:00Z') } } },
    );
    expect(await read(back.ref, NOW)).toMatchObject({
      status: 'refunded',
      refund: null,
      refundedAt: new Date('2026-12-27T08:00:00Z'),
    });
  });

  it('says whether the buyer is the one who learns, and shows their own review', async () => {
    const meera = await makeUser();
    const son = await makeUser();
    const gift = await bought(meera, { learner: son });
    expect(await getMyPurchase(String(meera._id), gift.ref, NOW)).toMatchObject({ learns: false, review: null });
    const own = await bought(meera);
    await Review.create({
      listingId: own.listingId,
      userId: son._id,
      orderId: newId(),
      name: son.name,
      rating: 1,
      postedAt: NOW,
    });
    expect((await getMyPurchase(String(meera._id), own.ref, NOW))?.review).toBeNull();
    await Review.create({
      listingId: own.listingId,
      userId: meera._id,
      orderId: own._id,
      name: meera.name,
      rating: 4,
      text: 'Mail me at a@b.co',
      status: 'held',
      postedAt: NOW,
    });
    expect(await getMyPurchase(String(meera._id), own.ref, NOW)).toMatchObject({
      learns: true,
      review: { rating: 4, text: 'Mail me at a@b.co', status: 'held' },
    });
    // Hidden by the superadmin, it is still theirs to see. Hidden with the refund of an earlier purchase, it is not:
    // what they bought again is rated afresh.
    await Review.updateOne({ orderId: own._id }, { $set: { status: 'hidden' } });
    expect((await getMyPurchase(String(meera._id), own.ref, NOW))?.review).toMatchObject({ status: 'hidden' });
    const again = await bought(meera, { listingId: own.listingId });
    expect((await getMyPurchase(String(meera._id), again.ref, NOW))?.review).toBeNull();
    await Review.updateOne({ orderId: own._id }, { $set: { status: 'published' } });
    expect((await getMyPurchase(String(meera._id), again.ref, NOW))?.review).toMatchObject({ rating: 4 });
  });
});

describe('what a learner’s own page of a course adds (J10, J11)', () => {
  it('gives the certificate of a finished course, and the order to rate through where one gave them the course', async () => {
    const riya = await makeUser();
    const read = (offeringId: Types.ObjectId) => getMyCourseExtras(String(riya._id), String(offeringId));
    // Nothing finished, no access that ended (T20b: store-access.test.ts).
    const none = { completedAt: null, certificate: null, ended: null, again: null };
    expect(await read(newId())).toEqual({ ...none, rating: null });
    // Added by hand, and finished: a certificate, nothing to rate through.
    const byHand = newId();
    await Enrollment.create({
      offeringId: byHand,
      studentId: riya._id,
      completedAt: NOW,
      certificate: { code: codeFromBytes(randomBytes(10)), issuedAt: NOW, fileKey: 'a/key/of/the/certificate.pdf' },
    });
    expect(await read(byHand)).toEqual({
      ...none,
      completedAt: NOW,
      certificate: 'a/key/of/the/certificate.pdf',
      rating: null,
    });
    expect(await getMyCourseExtras(String((await makeUser())._id), String(byHand))).toEqual({
      ...none,
      rating: null,
    });
    await Enrollment.updateOne({ offeringId: byHand, studentId: riya._id }, { $set: { status: 'dropped' } });
    expect(await read(byHand)).toEqual({ ...none, rating: null });
    // Bought: rated through its order, once and again.
    const order = await bought(riya);
    const run = order.offeringId ?? newId();
    await Enrollment.create({ offeringId: run, studentId: riya._id, orderId: order._id, source: 'checkout' });
    expect(await read(run)).toEqual({ ...none, rating: { ref: order.ref, review: null } });
    await Review.create({
      listingId: order.listingId,
      userId: riya._id,
      orderId: order._id,
      name: riya.name,
      rating: 5,
      postedAt: NOW,
    });
    expect((await read(run)).rating).toEqual({ ref: order.ref, review: { rating: 5, text: '', status: 'published' } });
    // Nobody else's, and not once the money went back or they were taken out.
    expect((await getMyCourseExtras(String((await makeUser())._id), String(run))).rating).toBeNull();
    await Order.updateOne({ _id: order._id }, { $set: { status: 'refunding' } });
    expect((await read(run)).rating).toBeNull();
    await Enrollment.updateOne({ offeringId: run, studentId: riya._id }, { $set: { status: 'dropped' } });
    expect(await read(run)).toEqual({ ...none, rating: null });
  });
});
