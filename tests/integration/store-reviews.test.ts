import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postReview } from '@/app/(app)/purchases/actions';
import { moreReviews, reportReview } from '@/app/(public)/school/[workspace]/c/[slug]/actions';
import { hideReview, publishReview, restoreReview } from '@/app/(platform)/platform/complaints/actions';
import { refundOrder } from '@/lib/data/orders';
import { listReviewsToModerate, MODERATION_PAGE } from '@/lib/data/platform-store';
import { getMyReview, listReviewsForSelling, SELLING_REVIEWS_PAGE } from '@/lib/data/reviews';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { codeFromBytes } from '@/lib/domain/test-files';
import { AuditLog } from '@/lib/models/audit-log';
import { Listing } from '@/lib/models/listing';
import { Membership } from '@/lib/models/membership';
import { Order } from '@/lib/models/order';
import { Review } from '@/lib/models/review';
import { Role } from '@/lib/models/role';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { withWorkspace } from '@/lib/tenancy';
import {
  form,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  signInAs,
  signInAtAddress,
  TEST_WORKSPACE_ID,
} from '../factories';
import { switchBrowser } from '../next-request';

// M21 T13 (STO-11; J10): a learner's rating and review of what was bought, one a person a page; held when it carries
// a way to be reached; reported, hidden and put back; and the page's rating, which is the sum and the count of its
// published reviews.

const NOT_FOUND = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
const MODULES = ['core', 'courses', 'assessments', 'tests', 'store'];

let slug = '';
let superadmin: Awaited<ReturnType<typeof makeUser>>;
let n = 0;

// A course on sale.
async function page(over: { teacher?: Types.ObjectId } = {}) {
  const i = ++n;
  const made = await makeCourse({ title: `Maths ${i}` });
  const run = await makeOffering({
    courseId: made._id,
    title: made.title,
    status: 'active',
    ...(over.teacher && { facultyIds: [over.teacher] }),
  });
  const listing = await Listing.create({
    item: 'course',
    itemId: made._id,
    courseId: made._id,
    offeringId: run._id,
    slug: `maths-${i}`,
    title: made.title,
    pricing: 'paid',
    price: 49_900,
    status: 'published',
    publishedAt: new Date(),
  });
  return { id: String(listing._id), _id: listing._id, offeringId: run._id, title: made.title };
}
type Page = Awaited<ReturnType<typeof page>>;

type Person = Awaited<ReturnType<typeof makeUser>>;

// Someone who bought it and has it. `learner` is whoever it was bought for, when that is someone else.
async function buyerOf(
  listing: Page,
  over: { status?: 'created' | 'fulfilled' | 'refunded'; person?: Person; learner?: Person } = {},
) {
  const person = over.person ?? (await makeUser());
  const order = await Order.create({
    ref: codeFromBytes(randomBytes(10)),
    listingId: listing._id,
    item: 'course',
    itemId: newId(),
    offeringId: listing.offeringId,
    access: { kind: 'always' },
    title: listing.title,
    buyerId: person._id,
    learnerId: (over.learner ?? person)._id,
    buyer: { name: person.name, email: person.email, state: 'OD' },
    source: 'link',
    price: 49_900,
    discount: 0,
    amount: 49_900,
    gstBps: 1_800,
    feeBps: 500,
    taxable: 42_288,
    gst: 7_612,
    fee: 2_114,
    share: 40_174,
    status: over.status ?? 'fulfilled',
    paidAt: new Date(),
    consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
  });
  return Object.assign(person, { orderId: String(order._id), ref: order.ref });
}

// Signed in at the workspace's address, as a student is, a person rates what the order of this number gave them.
async function rate(person: Person, ref: string, rating: number, text = '') {
  await signInAtAddress(person, slug);
  return postReview(form({ ref, rating: String(rating), text }));
}
const ratingOf = async (listing: Page) => {
  const now = await Listing.findById(listing._id, { ratingSum: 1, ratingCount: 1, ratingAvg: 1 }).lean();
  return [now?.ratingSum, now?.ratingCount, now?.ratingAvg];
};
const reviewOf = (listing: Page, person: { _id: Types.ObjectId }) =>
  Review.findOne({ listingId: listing._id, userId: person._id }).lean();
const audits = async (entityId: Types.ObjectId | undefined) =>
  (await AuditLog.find({ entityId }).sort({ at: 1, _id: 1 }).lean()).map((entry) => [entry.action, entry.support]);

beforeAll(async () => {
  await db();
  await Promise.all([Listing, Order, Review, AuditLog].map((model) => model.createIndexes()));
  await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  slug = (await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1 }).lean())?.slug ?? '';
  superadmin = await makeUser({ presets: ['owner'] });
  await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

describe('a buyer rates what they bought (J10)', () => {
  it('follows the rating through the milestone’s own five steps', async () => {
    const listing = await page();
    const [riya, imran] = [await buyerOf(listing), await buyerOf(listing)];
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
    // M21 §10.9: 5; then 3; the 3 changed to 4; the 4 hidden; the 5 hidden.
    expect(await rate(riya, riya.ref, 5, ' The friction lesson finally made sense. ')).toEqual({
      ok: true,
      data: { status: 'published' },
    });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
    await rate(imran, imran.ref, 3);
    expect(await ratingOf(listing)).toEqual([8, 2, 4]);
    await rate(imran, imran.ref, 4, 'Better on a second look.');
    expect(await ratingOf(listing)).toEqual([9, 2, 4.5]);

    await signInAs(superadmin);
    const second = await reviewOf(listing, imran);
    expect(await hideReview(form({ reviewId: String(second?._id), reason: 'Not about this course.' }))).toEqual({
      ok: true,
      data: undefined,
    });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
    const first = await reviewOf(listing, riya);
    await hideReview(form({ reviewId: String(first?._id), reason: 'Asked to by its writer.' }));
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
  });

  it('keeps one review a person a page: the name at the time, when it was written and when it was changed', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 4, 'Good.');
    const first = await reviewOf(listing, riya);
    expect(first).toMatchObject({ name: riya.name, rating: 4, text: 'Good.', status: 'published', reports: 0 });
    expect(String(first?.orderId)).toBe(riya.orderId);
    expect(first?.editedAt).toBeUndefined();
    await User.updateOne({ _id: riya._id }, { $set: { name: 'Riya Das, later' } });
    await rate(riya, riya.ref, 2, 'On reflection, no.');
    const again = await reviewOf(listing, riya);
    expect(again).toMatchObject({ name: riya.name, rating: 2, text: 'On reflection, no.', postedAt: first?.postedAt });
    expect(again?.editedAt).toBeInstanceOf(Date);
    expect(await Review.countDocuments({ listingId: listing._id })).toBe(1);
    expect(await ratingOf(listing)).toEqual([2, 1, 2]);
    // The rating alone is enough.
    expect(await rate(riya, riya.ref, 5)).toMatchObject({ data: { status: 'published' } });
    expect((await reviewOf(listing, riya))?.text).toBe('');
  });

  it('holds a review that carries a web address, an e-mail or a phone number, and counts it only once published', async () => {
    const listing = await page();
    const held = [
      'See www.example.com for my notes',
      'Write to me at notes@example.com',
      'Call 98765 43210 for doubts',
    ];
    const writers: Awaited<ReturnType<typeof buyerOf>>[] = [];
    for (const text of held) {
      const writer = await buyerOf(listing);
      writers.push(writer);
      expect(await rate(writer, writer.ref, 5, text), text).toEqual({ ok: true, data: { status: 'held' } });
    }
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
    // A number that is not a phone is not a reason.
    const plain = await buyerOf(listing);
    expect(await rate(plain, plain.ref, 4, 'Chapter 10 of 12 was the best.')).toMatchObject({
      data: { status: 'published' },
    });
    expect(await ratingOf(listing)).toEqual([4, 1, 4]);

    await signInAs(superadmin);
    const [first] = writers;
    const waiting = first && (await reviewOf(listing, first));
    expect(await publishReview(form({ reviewId: String(waiting?._id) }))).toEqual({ ok: true, data: undefined });
    expect(first && (await reviewOf(listing, first))).toMatchObject({ status: 'published' });
    expect(await ratingOf(listing)).toEqual([9, 2, 4.5]);
    expect(await audits(waiting?._id)).toEqual([['review.published', true]]);
    // Published once: a second word finds it changed.
    expect(await publishReview(form({ reviewId: String(waiting?._id) }))).toMatchObject({ code: 'CONFLICT' });
  });

  it('takes a published review out of the rating when its writer adds a way to be reached', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 5, 'Excellent.');
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
    expect(await rate(riya, riya.ref, 5, 'Excellent. Join t.me/mygroup')).toMatchObject({ data: { status: 'held' } });
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
    expect(await rate(riya, riya.ref, 5, 'Excellent.')).toMatchObject({ data: { status: 'published' } });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
  });

  it('is for whoever has it by an order: not a stranger, not before paying, not after a refund', async () => {
    const listing = await page();
    const refused = { ok: false, code: 'FORBIDDEN', message: 'Only learners who bought the course can review it.' };
    const riya = await buyerOf(listing);
    // Someone else's order number.
    expect(await rate(await makeUser(), riya.ref, 5)).toMatchObject(refused);
    const unpaid = await buyerOf(listing, { status: 'created' });
    expect(await rate(unpaid, unpaid.ref, 5)).toMatchObject(refused);
    const refunded = await buyerOf(listing, { status: 'refunded' });
    expect(await rate(refunded, refunded.ref, 5)).toMatchObject(refused);
    expect(await rate(riya, 'AAAAA-AAAAA', 5)).toMatchObject(refused);
    expect(await Review.countDocuments({ listingId: listing._id })).toBe(0);
    switchBrowser(new Map());
    expect(await postReview(form({ ref: riya.ref, rating: '5' }))).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('is the learner’s when one person pays and another learns (STO-22)', async () => {
    const listing = await page();
    const son = await makeUser();
    const meera = await buyerOf(listing, { learner: son });
    expect(await rate(meera, meera.ref, 5, 'He liked it.')).toMatchObject({ code: 'FORBIDDEN' });
    expect(await rate(son, meera.ref, 4, 'I liked it.')).toEqual({ ok: true, data: { status: 'published' } });
    expect(await reviewOf(listing, son)).toMatchObject({ name: son.name, rating: 4 });
    expect(await Review.countDocuments({ listingId: listing._id })).toBe(1);
    expect(await ratingOf(listing)).toEqual([4, 1, 4]);
  });

  it('goes with a student moved to another account, who changes it there; the old account writes no second', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 3, 'Fine.');
    // M19 WSP-17 moves what the person learns and wrote, and leaves who paid (`lib/models/person-fields.ts`).
    const moved = await makeUser();
    await Order.updateOne({ _id: riya.orderId }, { $set: { learnerId: moved._id } });
    await Review.updateOne({ listingId: listing._id, userId: riya._id }, { $set: { userId: moved._id } });
    expect(await rate(riya, riya.ref, 1, 'Mine still?')).toMatchObject({ code: 'FORBIDDEN' });
    expect(await rate(moved, riya.ref, 5, 'Better now.')).toEqual({ ok: true, data: { status: 'published' } });
    expect(await Review.countDocuments({ listingId: listing._id })).toBe(1);
    const review = await reviewOf(listing, moved);
    expect(review).toMatchObject({ rating: 5, text: 'Better now.', name: riya.name });
    expect(review?.editedAt).toBeInstanceOf(Date);
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
  });

  it('is not for whoever sells it, though they bought it: its teacher, and whoever may manage selling', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const listing = await page({ teacher: teacher._id });
    const refused = { code: 'FORBIDDEN', message: 'Only learners who bought the course can review it.' };
    // By the students' door, where a teacher is a learner like any other.
    const taught = await buyerOf(listing, { person: teacher });
    expect(await rate(taught, taught.ref, 5)).toMatchObject(refused);
    const owner = await buyerOf(listing, { person: await makeUser({ presets: ['owner'] }) });
    expect(await rate(owner, owner.ref, 5)).toMatchObject(refused);
    // A teacher of another course here is a buyer like any other.
    const colleague = await buyerOf(listing, { person: await makeUser({ presets: ['teacher'] }) });
    expect(await rate(colleague, colleague.ref, 4)).toMatchObject({ ok: true });
    expect(await ratingOf(listing)).toEqual([4, 1, 4]);
  });

  it('asks for a rating from 1 to 5, at most 1,000 characters, ten times an hour', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await signInAtAddress(riya, slug);
    for (const bad of [
      { rating: '0', text: '' },
      { rating: '6', text: '' },
      { rating: '4.5', text: '' },
      { rating: '', text: '' },
      { rating: '5', text: 'x'.repeat(1_001) },
    ]) {
      expect(await postReview(form({ ref: riya.ref, ...bad }))).toMatchObject({ code: 'VALIDATION' });
    }
    expect(await postReview(form({ ref: riya.ref, rating: '5', text: 'x'.repeat(1_000) }))).toMatchObject({ ok: true });
    for (let i = 0; i < 9; i++) await postReview(form({ ref: riya.ref, rating: '5' }));
    expect(await postReview(form({ ref: riya.ref, rating: '5' }))).toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('a review is reported, hidden and put back', () => {
  it('counts each report and keeps the last five reasons with what was added; the review stays in sight', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 1, 'This is about another course.');
    const review = await reviewOf(listing, riya);
    const id = String(review?._id);
    await signInAtAddress(await makeUser(), slug);
    for (const reason of ['spam', 'off_topic', 'off_topic', 'offensive', 'spam']) {
      expect(await reportReview(form({ reviewId: id, reason }))).toEqual({ ok: true, data: undefined });
    }
    await reportReview(form({ reviewId: id, reason: 'other', details: ' It names a student of mine. ' }));
    const reported = await reviewOf(listing, riya);
    expect(reported).toMatchObject({ status: 'published', reports: 6 });
    expect(reported?.reportReasons).toEqual([
      { reason: 'off_topic', details: '' },
      { reason: 'off_topic', details: '' },
      { reason: 'offensive', details: '' },
      { reason: 'spam', details: '' },
      { reason: 'other', details: 'It names a student of mine.' },
    ]);
    expect(await ratingOf(listing)).toEqual([1, 1, 1]);
    expect(await reportReview(form({ reviewId: id, reason: 'because' }))).toMatchObject({ code: 'VALIDATION' });
    expect(await reportReview(form({ reviewId: id, reason: 'spam', details: 'x'.repeat(301) }))).toMatchObject({
      code: 'VALIDATION',
    });
    for (let i = 0; i < 4; i++) await reportReview(form({ reviewId: id, reason: 'spam' }));
    expect(await reportReview(form({ reviewId: id, reason: 'spam' }))).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('reports only what is in sight, in the workspace the reporter is signed in at', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 5, 'Mail me: riya@example.com');
    const held = await reviewOf(listing, riya);
    await signInAtAddress(await makeUser(), slug);
    expect(await reportReview(form({ reviewId: String(held?._id), reason: 'spam' }))).toMatchObject({
      code: 'NOT_FOUND',
    });
    // A review of another workspace's page.
    const owner = await makeUser({ presets: ['owner'] });
    const elsewhere = await createWorkspaceFor({ id: String(owner._id), name: owner.name, email: owner.email }, 'Far');
    const theirs = await withWorkspace(elsewhere.id, () =>
      Review.create({
        listingId: newId(),
        userId: newId(),
        orderId: newId(),
        name: 'Someone',
        rating: 5,
        postedAt: new Date(),
      }),
    );
    expect(await reportReview(form({ reviewId: String(theirs._id), reason: 'spam' }))).toMatchObject({
      code: 'NOT_FOUND',
    });
    expect((await withWorkspace(elsewhere.id, () => Review.findById(theirs._id).lean()))?.reports).toBe(0);
    switchBrowser(new Map());
    expect(await reportReview(form({ reviewId: String(theirs._id), reason: 'spam' }))).toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('is hidden by the superadmin with a reason, put back, and each is written as the platform’s support', async () => {
    const listing = await page();
    const [riya, imran] = [await buyerOf(listing), await buyerOf(listing)];
    await rate(riya, riya.ref, 5);
    await rate(imran, imran.ref, 2, 'Rude words here.');
    const review = await reviewOf(listing, imran);
    const id = String(review?._id);
    await signInAs(superadmin);
    expect(await hideReview(form({ reviewId: id, reason: ' ' }))).toMatchObject({
      code: 'VALIDATION',
      fieldErrors: { reason: ['Give a reason.'] },
    });
    expect(await hideReview(form({ reviewId: id, reason: 'Abusive.' }))).toEqual({ ok: true, data: undefined });
    const hidden = await reviewOf(listing, imran);
    expect(hidden).toMatchObject({ status: 'hidden', hidden: { reason: 'Abusive.', by: superadmin._id } });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
    expect(await hideReview(form({ reviewId: id, reason: 'Again.' }))).toMatchObject({ code: 'CONFLICT' });
    // Its writer cannot write it back into sight.
    expect(await rate(imran, imran.ref, 5, 'All good now.')).toMatchObject({
      code: 'CONFLICT',
      message: 'This review was hidden. Write to us if that is not right.',
    });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);

    await signInAs(superadmin);
    expect(await restoreReview(form({ reviewId: id }))).toEqual({ ok: true, data: undefined });
    const back = await reviewOf(listing, imran);
    expect(back).toMatchObject({ status: 'published', rating: 2 });
    expect(back?.hidden).toBeUndefined();
    expect(await ratingOf(listing)).toEqual([7, 2, 3.5]);
    expect(await audits(review?._id)).toEqual([
      ['review.hidden', true],
      ['review.restored', true],
    ]);
    const entry = await AuditLog.findOne({ entityId: review?._id, action: 'review.hidden' }).lean();
    expect(entry).toMatchObject({ reason: 'Abusive.', before: { status: 'published' }, after: { status: 'hidden' } });
  });

  it('never leaves a rating below nothing, whatever the page’s sums had come to', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 5);
    await Listing.updateOne({ _id: listing._id }, { $set: { ratingSum: 3, ratingCount: 0, ratingAvg: 3 } });
    await signInAs(superadmin);
    await hideReview(form({ reviewId: String((await reviewOf(listing, riya))?._id), reason: 'Spam.' }));
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
  });

  it('is the superadmin’s alone, and a review that is none is not found', async () => {
    const listing = await page();
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 5);
    const id = String((await reviewOf(listing, riya))?._id);
    for (const other of [await makeUser({ presets: ['owner'] }), riya]) {
      await signInAs(other);
      expect(await hideReview(form({ reviewId: id, reason: 'Mine to hide?' }))).toMatchObject({ code: 'FORBIDDEN' });
      expect(await publishReview(form({ reviewId: id }))).toMatchObject({ code: 'FORBIDDEN' });
      expect(await restoreReview(form({ reviewId: id }))).toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(await reviewOf(listing, riya)).toMatchObject({ status: 'published' });
    await signInAs(superadmin);
    await expect(hideReview(form({ reviewId: String(newId()), reason: 'None such.' }))).rejects.toMatchObject(
      NOT_FOUND,
    );
  });

  it('goes with a refund: whoever got their money back no longer speaks for the course', async () => {
    const listing = await page();
    const [riya, imran] = [await buyerOf(listing), await buyerOf(listing)];
    await rate(riya, riya.ref, 5);
    await rate(imran, imran.ref, 1, 'Not for me.');
    expect(await ratingOf(listing)).toEqual([6, 2, 3]);
    await refundOrder(
      imran.orderId,
      { by: 'superadmin', actorId: String(superadmin._id), reason: 'Asked.' },
      new Date(),
    );
    const gone = await reviewOf(listing, imran);
    expect(gone).toMatchObject({ status: 'hidden', hidden: { reason: 'Refunded' } });
    expect(gone?.hidden?.by).toBeUndefined();
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
    // It cannot be written again, nor put back.
    expect(await rate(imran, imran.ref, 1)).toMatchObject({ code: 'FORBIDDEN' });
    await signInAs(superadmin);
    expect(await restoreReview(form({ reviewId: String(gone?._id) }))).toMatchObject({
      code: 'CONFLICT',
      message: 'Its buyer was refunded, so this review stays hidden.',
    });
    expect(await reviewOf(listing, imran)).toMatchObject({ status: 'hidden' });
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
  });

  it('takes with a refund a review still held, which never counted', async () => {
    const listing = await page();
    const [riya, asha] = [await buyerOf(listing), await buyerOf(listing)];
    await rate(riya, riya.ref, 4);
    await rate(asha, asha.ref, 5, 'Call 98765 43210 for notes.');
    await refundOrder(
      asha.orderId,
      { by: 'superadmin', actorId: String(superadmin._id), reason: 'Asked.' },
      new Date(),
    );
    expect(await reviewOf(listing, asha)).toMatchObject({ status: 'hidden', hidden: { reason: 'Refunded' } });
    expect(await ratingOf(listing)).toEqual([4, 1, 4]);
    await signInAs(superadmin);
    expect(await publishReview(form({ reviewId: String((await reviewOf(listing, asha))?._id) }))).toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('stays hidden after a refund though the superadmin hid it first', async () => {
    const listing = await page();
    const imran = await buyerOf(listing);
    await rate(imran, imran.ref, 2, 'Rude words here.');
    const id = String((await reviewOf(listing, imran))?._id);
    await signInAs(superadmin);
    await hideReview(form({ reviewId: id, reason: 'Abusive.' }));
    await refundOrder(
      imran.orderId,
      { by: 'superadmin', actorId: String(superadmin._id), reason: 'Asked.' },
      new Date(),
    );
    expect(await restoreReview(form({ reviewId: id }))).toMatchObject({ code: 'CONFLICT' });
    expect(await reviewOf(listing, imran)).toMatchObject({ status: 'hidden', hidden: { reason: 'Abusive.' } });
    expect(await ratingOf(listing)).toEqual([0, 0, 0]);
    expect(await audits((await reviewOf(listing, imran))?._id)).toEqual([['review.hidden', true]]);
  });

  it('is written afresh by whoever buys the thing again after a refund', async () => {
    const listing = await page();
    const imran = await buyerOf(listing);
    await rate(imran, imran.ref, 1, 'Not for me.');
    const first = await reviewOf(listing, imran);
    await signInAtAddress(await makeUser(), slug);
    await reportReview(form({ reviewId: String(first?._id), reason: 'spam' }));
    await refundOrder(
      imran.orderId,
      { by: 'superadmin', actorId: String(superadmin._id), reason: 'Asked.' },
      new Date(),
    );
    const again = await buyerOf(listing, { person: imran });
    expect(await rate(imran, again.ref, 5, 'It is for me after all.')).toEqual({
      ok: true,
      data: { status: 'published' },
    });
    const second = await reviewOf(listing, imran);
    expect(await Review.countDocuments({ listingId: listing._id })).toBe(1);
    expect(second).toMatchObject({ status: 'published', rating: 5, reports: 0, reportReasons: [] });
    expect(String(second?.orderId)).toBe(again.orderId);
    expect(second?.hidden).toBeUndefined();
    expect(second?.editedAt).toBeUndefined();
    expect(second?.postedAt.getTime()).toBeGreaterThan(first?.postedAt.getTime() ?? Infinity);
    expect(await ratingOf(listing)).toEqual([5, 1, 5]);
  });
});

describe('what is read of reviews', () => {
  it('shows the superadmin what waits: held and reported, the most reported first, ten a page', async () => {
    await Review.collection.deleteMany({});
    const listing = await page();
    const people = await Promise.all(Array.from({ length: 13 }, () => buyerOf(listing)));
    for (const [i, person] of people.entries()) {
      await rate(person, person.ref, 5, i === 0 ? 'Mail me at a@b.co' : `Review ${i}`);
    }
    const ids = await Promise.all(people.map(async (person) => (await reviewOf(listing, person))?._id));
    // The second has 6 reports, the third 2, the next nine one each; the last is clean and the fourth is hidden.
    const reasons = [
      { reason: 'spam', details: '' },
      { reason: 'other', details: 'It names a student.' },
    ];
    await Review.updateOne({ _id: ids[1] }, { $set: { reports: 6, reportReasons: reasons } });
    await Review.updateOne({ _id: ids[2] }, { $set: { reports: 2 } });
    await Review.updateMany({ _id: { $in: ids.slice(3, 12) } }, { $set: { reports: 1 } });
    await Review.updateOne({ _id: ids[3] }, { $set: { status: 'hidden' } });
    await signInAs(superadmin);
    expect(MODERATION_PAGE).toBe(10);
    const first = await listReviewsToModerate(1);
    // 1 held, 1 with six, 1 with two, 8 with one; not the hidden one, not the clean one.
    expect(first.total).toBe(11);
    expect(first.rows).toHaveLength(10);
    // The most reported first, then the newest; what is only held comes last.
    const order = [1, 2, 11, 10, 9, 8, 7, 6, 5, 4].map((i) => String(ids[i]));
    expect(first.rows.map((row) => String(row.id))).toEqual(order);
    expect(first.rows[0]).toMatchObject({
      reports: 6,
      status: 'published',
      reasons,
      rating: 5,
      text: 'Review 1',
      page: { title: listing.title, workspace: (await Workspace.findById(TEST_WORKSPACE_ID).lean())?.name },
    });
    const second = await listReviewsToModerate(2);
    expect(second.rows.map((row) => [String(row.id), row.status, row.reports])).toEqual([[String(ids[0]), 'held', 0]]);
    expect(second.total).toBe(11);
    await signInAs(await makeUser({ presets: ['owner'] }));
    await expect(listReviewsToModerate(1)).rejects.toMatchObject(NOT_FOUND);
  });

  it('shows whoever sells a page all its reviews with how each stands, newest first, ten a page', async () => {
    const listing = await page();
    const course = { item: 'course', id: String(listing.offeringId) } as const;
    const people = await Promise.all(Array.from({ length: 12 }, () => buyerOf(listing)));
    for (const [i, person] of people.entries())
      await rate(person, person.ref, (i % 5) + 1, i === 11 ? 'See www.x.com' : '');
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect(SELLING_REVIEWS_PAGE).toBe(10);
    const first = await listReviewsForSelling(course, 1);
    expect(first.total).toBe(12);
    expect(first.rows).toHaveLength(10);
    expect(first.rows[0]).toMatchObject({ name: people[11]?.name, status: 'held', text: 'See www.x.com', rating: 2 });
    expect((await listReviewsForSelling(course, 2)).rows.map((row) => row.name)).toEqual([
      people[1]?.name,
      people[0]?.name,
    ]);
    // A course with no page to sell it has none.
    const unsold = await makeOffering({ courseId: (await makeCourse())._id, status: 'active' });
    expect(await listReviewsForSelling({ item: 'course', id: String(unsold._id) }, 1)).toEqual({ rows: [], total: 0 });
  });

  it('shows them only to whoever may sell that course, in a workspace that sells', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const listing = await page({ teacher: teacher._id });
    const course = { item: 'course', id: String(listing.offeringId) } as const;
    const riya = await buyerOf(listing);
    await rate(riya, riya.ref, 5);
    // Its teacher, without the permission to sell: sent home.
    await signInAs(teacher);
    await expect(listReviewsForSelling(course, 1)).rejects.toThrow('NEXT_REDIRECT');
    // With it, it is theirs to read; another teacher who holds it too finds no such course.
    const sells = await Role.create({
      name: 'Seller',
      description: 'Sets prices',
      permissions: ['store.manage'],
      createdBy: teacher._id,
    });
    const other = await makeUser({ presets: ['teacher'] });
    await Membership.updateMany({ userId: { $in: [teacher._id, other._id] } }, { $push: { roleIds: sells._id } });
    await signInAs(teacher);
    expect((await listReviewsForSelling(course, 1)).total).toBe(1);
    await signInAs(other);
    await expect(listReviewsForSelling(course, 1)).rejects.toMatchObject(NOT_FOUND);
    // A student, and a workspace where selling is off.
    await signInAs(riya);
    await expect(listReviewsForSelling(course, 1)).rejects.toThrow('NEXT_REDIRECT');
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $pull: { modules: 'store' } });
    await signInAs(teacher);
    await expect(listReviewsForSelling(course, 1)).rejects.toMatchObject(NOT_FOUND);
    await Workspace.updateOne({ _id: TEST_WORKSPACE_ID }, { $set: { modules: MODULES } });
  });

  it('gives anyone, signed out, a page’s published reviews ten at a time, as they are now', async () => {
    const listing = await page();
    const people = await Promise.all(Array.from({ length: 12 }, () => buyerOf(listing)));
    for (const [i, person] of people.entries()) {
      await rate(person, person.ref, 5, i === 0 ? 'Mail me at a@b.co' : `Review ${i}`);
    }
    switchBrowser(new Map());
    const first = await moreReviews({ listingId: listing.id, page: 1 });
    // Eleven are in sight: the one held for a look is not.
    expect(first).toMatchObject({ ok: true, data: { total: 11 } });
    expect(first.ok && first.data.rows.map((row) => row.text)).toEqual(
      [11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((i) => `Review ${i}`),
    );
    expect(first.ok && Object.keys(first.data.rows[0] ?? {}).sort()).toEqual([
      'id',
      'name',
      'postedAt',
      'rating',
      'text',
    ]);
    const second = await moreReviews({ listingId: listing.id, page: 2 });
    expect(second.ok && second.data.rows.map((row) => row.text)).toEqual(['Review 1']);
    // A page that is not on sale has none to show, and a page number that is none is refused.
    await Listing.updateOne({ _id: listing._id }, { $set: { status: 'draft' } });
    expect(await moreReviews({ listingId: listing.id, page: 1 })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await moreReviews({ listingId: String(newId()), page: 1 })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await moreReviews({ listingId: listing.id, page: 0 })).toMatchObject({ code: 'VALIDATION' });
    // Read page after page by one connection, it is slowed: 120 in a quarter of an hour.
    const asked = [];
    for (let i = 0; i < 125; i++) {
      const answer = await moreReviews({ listingId: String(newId()), page: 1 });
      asked.push(answer.ok ? 'OK' : answer.code);
    }
    expect(asked.slice(0, 100)).not.toContain('RATE_LIMITED');
    expect(asked.at(-1)).toBe('RATE_LIMITED');
  });

  it('gives a learner their own review of a page, however it stands, and nobody else’s', async () => {
    const listing = await page();
    const [riya, imran] = [await buyerOf(listing), await buyerOf(listing)];
    await rate(riya, riya.ref, 4, 'Mail riya@example.com');
    expect(await getMyReview(String(riya._id), listing.id)).toEqual({
      rating: 4,
      text: 'Mail riya@example.com',
      status: 'held',
    });
    expect(await getMyReview(String(imran._id), listing.id)).toBeNull();
    expect(await getMyReview(String(riya._id), String(newId()))).toBeNull();
  });
});
