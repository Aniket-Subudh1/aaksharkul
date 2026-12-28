import mongoose from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { isDuplicateKey } from '@/lib/db';
import { splitSale } from '@/lib/domain/money';
import { refundLine } from '@/lib/domain/store';
import { Complaint } from '@/lib/models/complaint';
import { Coupon } from '@/lib/models/coupon';
import { DocumentCounter } from '@/lib/models/document-counter';
import { Earning } from '@/lib/models/earning';
import { Enrollment } from '@/lib/models/enrollment';
import { Invoice } from '@/lib/models/invoice';
import { Lesson } from '@/lib/models/lesson';
import { Listing } from '@/lib/models/listing';
import { Order } from '@/lib/models/order';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Review } from '@/lib/models/review';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';
import { newId, TEST_WORKSPACE_ID } from '../factories';

// M21 T4: the collections of selling, as the database holds them.

const other = String(newId());

// The same models with no types on what is written, so that a test can offer a value the model must refuse.
const loose = (model: { modelName: string }) => mongoose.model<Record<string, unknown>>(model.modelName);
const Listings = loose(Listing);
const Orders = loose(Order);
const Earnings = loose(Earning);
const Enrollments = loose(Enrollment);
const Invoices = loose(Invoice);
const Payouts = loose(Payout);
const PayoutAccounts = loose(PayoutAccount);
const PlatformSettings = loose(PlatformSetting);
const duplicate = (write: Promise<unknown>) =>
  write.then(
    () => false,
    (error: unknown) => isDuplicateKey(error),
  );
const indexNames = async (name: string) =>
  (await mongoose.model(name).collection.indexes())
    .flatMap((index) => (index.name && index.name !== '_id_' ? [index.name] : []))
    .sort();

let n = 0;
const split = splitSale({ amount: 49_900, feeBps: 500 });
const order = (over: Record<string, unknown> = {}) => ({
  ref: `REF${String(++n).padStart(2, '0')}-ABCDE`,
  listingId: newId(),
  item: 'course',
  itemId: newId(),
  offeringId: newId(),
  access: { kind: 'always' },
  title: 'Physics Basics',
  buyerId: newId(),
  learnerId: newId(),
  buyer: { name: 'Riya Das', email: 'riya@example.com', state: 'OD' },
  source: 'link',
  price: 49_900,
  discount: 0,
  amount: 49_900,
  gstBps: 1800,
  feeBps: 500,
  ...split,
  consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
  ...over,
});
const line = (orderId: unknown, over: Record<string, unknown> = {}) => ({
  kind: 'sale',
  orderId,
  amount: 49_900,
  ...split,
  source: 'link',
  payableAt: new Date(),
  at: new Date(),
  ...over,
});
const listing = (over: Record<string, unknown> = {}) => ({
  itemId: newId(),
  slug: `physics-${++n}`,
  title: 'Physics Basics',
  ...over,
});

const MODELS = [
  Listing,
  Order,
  Coupon,
  Earning,
  Payout,
  PayoutAccount,
  Review,
  Invoice,
  DocumentCounter,
  Complaint,
  PlatformSetting,
  Enrollment,
  Lesson,
];

beforeAll(async () => {
  for (const model of MODELS) await model.createIndexes();
});

describe('the indexes of M21 §5', () => {
  it.each([
    [
      Listing,
      [
        'status_1_workspaceActive_1_publishedAt_-1__id_-1',
        'status_1_workspaceActive_1_ratingAvg_-1__id_-1_rated',
        'title_text_summary_text',
        'workspaceId_1_itemId_1',
        'workspaceId_1_slug_1',
        'workspaceId_1_status_1_publishedAt_-1__id_-1',
      ],
    ],
    [
      Order,
      [
        'buyerId_1__id_-1',
        'gateway.orderId_1_set',
        'paidAt_1_sums',
        'problem_1__id_-1_any',
        'ref_1',
        'refund.requestedAt_1_waiting',
        'status_1_createdAt_1',
        'workspaceId_1__id_-1',
        'workspaceId_1_buyerId_1_listingId_1_status_1',
        'workspaceId_1_learnerId_1_status_1',
        'workspaceId_1_source_1__id_-1',
        'workspaceId_1_status_1__id_-1',
      ],
    ],
    [Coupon, ['workspaceId_1__id_-1', 'workspaceId_1_code_1']],
    [Earning, ['orderId_1_kind_1_set', 'payoutId_1', 'workspaceId_1_at_-1', 'workspaceId_1_payoutId_1_payableAt_1']],
    [Payout, ['batch_1_status_1', 'workspaceId_1__id_-1', 'workspaceId_1_batch_1']],
    [PayoutAccount, ['workspaceId_1']],
    [
      Review,
      [
        'status_1_reports_-1__id_-1',
        'workspaceId_1_listingId_1_status_1_postedAt_-1',
        'workspaceId_1_listingId_1_userId_1',
      ],
    ],
    [Invoice, ['buyerId_1_issuedAt_-1', 'issuedAt_-1', 'number_1', 'orderId_1_kind_1']],
    [Complaint, ['email_1_receivedAt_-1', 'number_1', 'status_1_resolveBy_1', 'status_1_resolvedAt_-1']],
  ] as const)('%o', async (model, names) => {
    expect(await indexNames(model.modelName)).toEqual([...names]);
  });

  it('are kept under the names the milestone gives the collections', () => {
    expect(MODELS.slice(0, 11).map((model) => model.collection.collectionName)).toEqual([
      'listings',
      'orders',
      'coupons',
      'earnings',
      'payouts',
      'payoutAccounts',
      'reviews',
      'invoices',
      'documentCounters',
      'complaints',
      'platformSettings',
    ]);
  });

  it('add the previews and the certificate’s code to what was there', async () => {
    expect(await indexNames('Lesson')).toContain('offeringId_1_preview_1');
    expect(await indexNames('Enrollment')).toContain('certificate.code_1_set');
  });
});

describe('orders', () => {
  it('keep a number that is unique on the whole platform', async () => {
    const first = await Orders.create(order());
    expect(String(first.workspaceId)).toBe(TEST_WORKSPACE_ID);
    expect(first.status).toBe('created');
    expect(first.seller).toBe('platform');
    expect(await duplicate(withWorkspace(other, () => Orders.create(order({ ref: first.ref }))))).toBe(true);
  });

  it('share the gateway’s order id with no other, and need none when nothing is paid', async () => {
    await Orders.create([order(), order()]);
    await Orders.create(order({ gateway: { orderId: 'order_ABC' } }));
    expect(
      await duplicate(withWorkspace(other, () => Orders.create(order({ gateway: { orderId: 'order_ABC' } })))),
    ).toBe(true);
  });

  it('never change an amount once placed, while the status moves on', async () => {
    const placed = await Orders.create(order());
    await Orders.updateOne(
      { _id: placed._id },
      { $set: { status: 'paid', paidAt: new Date(), amount: 1, share: 49_900, fee: 0, buyerId: newId(), ref: 'X' } },
    );
    const after = await Orders.findById(placed._id).lean();
    expect(after).toMatchObject({ status: 'paid', amount: 49_900, share: 40_174, fee: 2_114, ref: placed.ref });
    expect(String(after?.buyerId)).toBe(String(placed.buyerId));
  });

  it('are found only in their own workspace, and across workspaces by the gateway’s id', async () => {
    const mine = await withWorkspace(other, () => Orders.create(order({ gateway: { orderId: 'order_XYZ' } })));
    expect(await Orders.findById(mine._id).lean()).toBeNull();
    const found = await acrossWorkspaces(() =>
      Orders.findOne({ 'gateway.orderId': 'order_XYZ' }, { workspaceId: 1 }).lean(),
    );
    expect(String(found?.workspaceId)).toBe(other);
  });

  it.each([
    [{ amount: -1 }],
    [{ status: 'shipped' }],
    [{ source: 'advert' }],
    [{ buyer: { name: 'Riya Das', email: 'riya@example.com', state: 'XX' } }],
    [{ access: { kind: 'forever' } }],
    [{ consent: undefined }],
  ])('refuse %o', async (over) => {
    await expect(Orders.create(order(over))).rejects.toThrow(/validation failed/);
  });
});

describe('the ledger', () => {
  it('holds one sale line and one refund line an order, and any number of adjustments', async () => {
    const orderId = newId();
    const sale = await Earnings.create(line(orderId));
    expect(await duplicate(Earnings.create(line(orderId)))).toBe(true);
    const back = await Earnings.create(line(orderId, { kind: 'refund', ...refundLine({ amount: 49_900, ...split }) }));
    expect(await duplicate(Earnings.create(line(orderId, { kind: 'refund' })))).toBe(true);
    expect(Number(sale.amount) + Number(back.amount)).toBe(0);
    expect(Number(sale.share) + Number(back.share)).toBe(0);
    const adjust = { kind: 'adjustment', amount: 0, gst: 0, taxable: 0, fee: 0, note: 'Paid twice' };
    await Earnings.create([line(null, { ...adjust, share: -500 }), line(null, { ...adjust, share: 250 })]);
  });

  it('is never changed, but for the payout that takes a line', async () => {
    const sale = await Earnings.create(line(newId()));
    const payoutId = newId();
    await Earnings.updateOne({ _id: sale._id }, { $set: { share: 1, amount: 1, kind: 'adjustment', payoutId } });
    const after = await Earnings.findById(sale._id).lean();
    expect(after).toMatchObject({ share: 40_174, amount: 49_900, kind: 'sale' });
    expect(String(after?.payoutId)).toBe(String(payoutId));
  });

  it('takes whole paise only', async () => {
    await expect(Earnings.create(line(newId(), { share: 401.74 }))).rejects.toThrow(/validation failed/);
  });
});

describe('listings', () => {
  it('have one page a thing and one address a page, within a workspace', async () => {
    const page = await Listings.create(listing());
    expect(page).toMatchObject({ item: 'course', pricing: 'paid', price: 0, status: 'draft', workspaceActive: true });
    expect(page.access).toMatchObject({ kind: 'always' });
    expect(await duplicate(Listings.create(listing({ itemId: page.itemId })))).toBe(true);
    expect(await duplicate(Listings.create(listing({ slug: page.slug })))).toBe(true);
    await withWorkspace(other, () => Listings.create(listing({ slug: page.slug })));
  });

  it.each([
    [{ price: 499.5 }],
    [{ price: 5_000_001 }],
    [{ price: -100 }],
    [{ slug: 'Physics Basics' }],
    [{ item: 'bundle' }],
  ])('refuse %o', async (over) => {
    await expect(Listings.create(listing(over))).rejects.toThrow(/validation failed/);
  });

  it('are searched by title before summary, across workspaces', async () => {
    const word = `thermo${++n}`;
    const inTitle = await Listings.create(listing({ title: `${word} for beginners`, status: 'published' }));
    const inSummary = await withWorkspace(other, () =>
      Listings.create(listing({ title: 'Heat', summary: `All of ${word}`, status: 'published' })),
    );
    const found = await acrossWorkspaces(() =>
      Listings.find(
        { status: 'published', workspaceActive: true, $text: { $search: word } },
        { score: { $meta: 'textScore' } },
      )
        .sort({ score: { $meta: 'textScore' } })
        .lean(),
    );
    expect(found.map((page) => String(page._id))).toEqual([String(inTitle._id), String(inSummary._id)]);
  });
});

describe('the rest', () => {
  it('give a certificate’s code to one enrolment on the platform, and leave the others without', async () => {
    const certificate = { code: 'ABCDE-FGHJK', issuedAt: new Date() };
    await Enrollments.create([
      { offeringId: newId(), studentId: newId() },
      { offeringId: newId(), studentId: newId() },
      { offeringId: newId(), studentId: newId(), certificate, source: 'checkout', orderId: newId() },
    ]);
    const second = withWorkspace(other, () =>
      Enrollments.create({ offeringId: newId(), studentId: newId(), certificate }),
    );
    expect(await duplicate(second)).toBe(true);
  });

  it('number an invoice once, and give an order one invoice and one credit note', async () => {
    const party = { name: 'Riya Das', email: 'riya@example.com', state: 'OD' };
    const invoice = (over: Record<string, unknown>) => ({
      kind: 'invoice',
      number: `INV/26-27/${String(++n).padStart(6, '0')}`,
      financialYear: '26-27',
      orderId: newId(),
      buyerId: newId(),
      issuedAt: new Date(),
      seller: { legalName: 'A Company', address: 'Bhubaneswar', state: 'OD', gstin: '21ABCDE1234F1Z5' },
      buyer: party,
      sac: '999293',
      description: 'Online course: Physics Basics',
      placeOfSupply: 'OD',
      taxable: 42_288,
      cgst: 3_806,
      sgst: 3_806,
      igst: 0,
      total: 49_900,
      rateBps: 1800,
      ...over,
    });
    const first = await Invoices.create(invoice({}));
    expect(await duplicate(Invoices.create(invoice({ number: first.number })))).toBe(true);
    expect(await duplicate(Invoices.create(invoice({ orderId: first.orderId })))).toBe(true);
    await Invoices.create(invoice({ orderId: first.orderId, kind: 'credit_note', number: 'CRN/26-27/000001' }));
  });

  it('keep one bank account, and one payout a run, a workspace', async () => {
    const account = { holder: 'Asha Verma', ifsc: 'HDFC0001234', last4: '4821', panLast4: '234F', sealed: 'Fe26.2**x' };
    const kept = { ...account, changedAt: new Date(), changedBy: newId(), holdUntil: new Date() };
    await PayoutAccounts.create(kept);
    expect(await duplicate(PayoutAccounts.create(kept))).toBe(true);
    const payout = { batch: '2026-12-28', gross: 40_174, tdsBps: 0, tds: 0, net: 40_174, account };
    await Payouts.create(payout);
    expect(await duplicate(Payouts.create(payout))).toBe(true);
    await withWorkspace(other, () => Payouts.create(payout));
    await expect(Payouts.create({ ...payout, batch: '2027-01-04', gross: 0 })).rejects.toThrow(/validation failed/);
  });

  it('keep a platform setting by its key, and no key that is not one', async () => {
    const by = newId();
    await PlatformSettings.create({
      _id: 'fees',
      value: { ownPct: 5, marketPct: 20 },
      updatedBy: by,
      updatedAt: new Date(),
    });
    await expect(
      PlatformSettings.create({ _id: 'colours', value: {}, updatedBy: by, updatedAt: new Date() }),
    ).rejects.toThrow(/validation failed/);
  });
});
