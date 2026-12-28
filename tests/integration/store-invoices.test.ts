import { inflateSync } from 'node:zlib';
import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as download } from '@/app/api/files/[...key]/route';
import { signIn } from '@/lib/auth/session';
import { fulfilOrder } from '@/lib/data/orders';
import { createWorkspaceFor } from '@/lib/data/workspaces';
import { db } from '@/lib/db';
import { formatDate } from '@/lib/format';
import { DocumentCounter } from '@/lib/models/document-counter';
import { Invoice } from '@/lib/models/invoice';
import { Order } from '@/lib/models/order';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue } from '@/lib/queue';
import { storeInvoice, storeSweep } from '@/worker/jobs/store';
import { makeOffering, makeUser, newId, signInAs, signInAtAddress, TEST_WORKSPACE_ID } from '../factories';
import { switchBrowser } from '../next-request';

// M21 T10 (STO-06): the tax invoice of a sale and the credit note of its refund: numbered in one series a financial
// year with no number skipped or given twice, drawn once, and downloaded by whoever paid.

// The worker's files land here instead of storage.
const { objects, deleted, stored } = vi.hoisted(() => ({
  objects: new Map<string, Buffer>(),
  deleted: [] as string[],
  // What a test wants to happen the moment a file has been stored.
  stored: { then: null as null | ((key: string) => Promise<void>) },
}));
vi.mock('@/lib/integrations/storage', () => ({
  uploadFromFile: async (key: string, path: string) => {
    const { readFile } = await import('node:fs/promises');
    objects.set(key, await readFile(path));
    await stored.then?.(key);
  },
  deleteObjects: async (keys: string[]) => {
    deleted.push(...keys);
  },
  presignDownload: async (key: string, name: string) => `https://storage.test/get/${key}?name=${name}`,
}));

const HOUR = 3_600_000;
const SELLER = {
  legalName: 'Devsomeware Private Limited',
  address: 'Plot 12, Infocity, Bhubaneswar 751024',
  state: 'OD',
  gstin: '21ABCDE1234F1Z5',
  email: 'help@example.test',
  phone: '+91 674 123 4567',
};

let slug = '';
let workspaceName = '';
let n = 0;

// The text a PDF prints: pdfkit writes it as hex strings inside its compressed content streams.
function pdfText(pdf: Buffer): string {
  const parts: string[] = [];
  for (let at = pdf.indexOf('stream\n'); at !== -1; at = pdf.indexOf('stream\n', at + 1)) {
    if (pdf.subarray(at - 3, at).toString() === 'end') continue;
    const body = inflateSync(pdf.subarray(at + 7, pdf.indexOf('\nendstream', at))).toString('latin1');
    for (const match of body.matchAll(/<([\da-f]+)>/g)) parts.push(Buffer.from(match[1], 'hex').toString('latin1'));
  }
  return parts.join('');
}

// A sale of Rs 499 by the workspace's own link, already given to its learner (M21 §10.1's first row).
async function sold(
  over: {
    state?: 'OD' | 'KA';
    status?: 'created' | 'paid' | 'fulfilled' | 'refunded';
    amounts?: Record<string, number>;
    fulfilledAt?: Date;
  } = {},
) {
  const i = ++n;
  const buyer = await makeUser();
  const run = await makeOffering();
  const order = await Order.create({
    ref: `T${String(i).padStart(4, '0')}-${String(Date.now()).slice(-5)}`,
    listingId: newId(),
    item: 'course',
    itemId: newId(),
    offeringId: run._id,
    access: { kind: 'always' },
    title: `Physics Basics ${i}`,
    buyerId: buyer._id,
    learnerId: buyer._id,
    buyer: { name: `Riya Das ${i}`, email: buyer.email, state: over.state ?? 'OD' },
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
    ...over.amounts,
    status: over.status ?? 'fulfilled',
    paidAt: new Date(),
    fulfilledAt: over.fulfilledAt ?? new Date(),
    consent: { terms: 1, refunds: 1, privacy: 1, at: new Date() },
  });
  return { id: String(order._id), _id: order._id, ref: order.ref, title: order.title, buyer };
}

const invoiceOf = (order: { _id: Types.ObjectId }, kind: 'invoice' | 'credit_note' = 'invoice') =>
  Invoice.findOne({ orderId: order._id, kind }).lean();
const seqOf = async (series: string) => (await DocumentCounter.findById(series).lean())?.seq ?? 0;
const numberAt = (series: string, seq: number) => `${series}/${String(seq).padStart(6, '0')}`;

beforeAll(async () => {
  await db();
  await Promise.all([Invoice, Order].map((model) => model.createIndexes()));
  const workspace = await Workspace.findById(TEST_WORKSPACE_ID, { slug: 1, name: 1 }).lean();
  slug = workspace?.slug ?? '';
  workspaceName = workspace?.name ?? '';
  const by = newId();
  const at = new Date();
  await PlatformSetting.create([
    { _id: 'seller', value: SELLER, updatedBy: by, updatedAt: at },
    { _id: 'tax', value: { sac: '999293', confirmed: true, confirmedOn: '2027-01-10' }, updatedBy: by, updatedAt: at },
  ]);
});

afterAll(async () => {
  await Promise.all([computeQueue().close(), mailQueue().close()]);
});

beforeEach(() => {
  objects.clear();
  deleted.length = 0;
  stored.then = null;
});

describe('the tax invoice of a sale', () => {
  it('takes the next number of the year’s series, keeps the seller and the buyer as they are, and splits the tax', async () => {
    const order = await sold();
    const before = await seqOf('INV/26-27');
    const now = new Date('2026-12-27T06:00:00Z');
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, now);
    const invoice = await invoiceOf(order);
    expect(await seqOf('INV/26-27')).toBe(before + 1);
    // Rs 499 within Odisha (M21 §10.5): 42,288 before tax, 3,806 to the Centre and 3,806 to the State.
    expect(invoice).toMatchObject({
      kind: 'invoice',
      number: numberAt('INV/26-27', before + 1),
      financialYear: '26-27',
      buyerId: order.buyer._id,
      issuedAt: now,
      seller: { legalName: SELLER.legalName, address: SELLER.address, state: 'OD', gstin: SELLER.gstin },
      buyer: { email: order.buyer.email, state: 'OD' },
      sac: '999293',
      description: `Online course: ${order.title}, by ${workspaceName}`,
      placeOfSupply: 'OD',
      taxable: 42_288,
      cgst: 3_806,
      sgst: 3_806,
      igst: 0,
      total: 49_900,
      rateBps: 1_800,
    });
    expect(String(invoice?.workspaceId)).toBe(TEST_WORKSPACE_ID);
    expect(invoice?.against).toBeUndefined();
    expect(invoice?.number).toHaveLength(16);
  });

  it('draws one page that carries every particular of an invoice, and stores it for its buyer', async () => {
    const order = await sold();
    const now = new Date('2026-12-27T06:00:00Z');
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, now);
    const invoice = await invoiceOf(order);
    const key = invoice?.fileKey ?? '';
    expect(key).toMatch(
      new RegExp(
        `^${TEST_WORKSPACE_ID}/invoice/${String(invoice?._id)}/${String(order.buyer._id)}/[0-9a-f-]{36}\\.pdf$`,
      ),
    );
    const pdf = objects.get(key);
    if (!pdf) throw new Error('The invoice was not stored.');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    const printed = pdfText(pdf);
    for (const line of [
      'Tax invoice',
      'ORIGINAL FOR RECIPIENT',
      SELLER.legalName,
      SELLER.address,
      'Odisha (OD)',
      SELLER.gstin,
      invoice?.number ?? '?',
      formatDate(now),
      'Place of supply',
      'Tax payable on reverse charge: No',
      `Riya Das ${n}`,
      order.buyer.email,
      `Online course: ${order.title}, by ${workspaceName}`,
      '999293',
      'Taxable value',
      'Rs 422.88',
      '18 %',
      'CGST at 9 %',
      'SGST at 9 %',
      'Rs 38.06',
      'Total',
      'Rs 499.00',
      'This is a computer-generated invoice.',
    ]) {
      expect(printed, line).toContain(line);
    }
    expect(printed).not.toContain('IGST');
    expect(printed).not.toContain('Credit note');
  });

  it('charges integrated tax to a buyer in another State', async () => {
    const order = await sold({ state: 'KA' });
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    const invoice = await invoiceOf(order);
    expect(invoice).toMatchObject({
      placeOfSupply: 'KA',
      cgst: 0,
      sgst: 0,
      igst: 7_612,
      taxable: 42_288,
      total: 49_900,
    });
    const printed = pdfText(objects.get(invoice?.fileKey ?? '') ?? Buffer.alloc(0));
    expect(printed).toContain('Karnataka (KA)');
    expect(printed).toContain('IGST at 18 %');
    expect(printed).toContain('Rs 76.12');
    expect(printed).not.toContain('CGST');
  });

  it('sends the buyer one receipt, with the order, the invoice’s number and where to find it', async () => {
    const order = await sold();
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    const invoice = await invoiceOf(order);
    const mail = await mailQueue().getJob(`mail-receipt-${order.id}`);
    expect(mail?.data).toMatchObject({ to: order.buyer.email, subject: `Your receipt for ${order.title}` });
    const text = mail && 'text' in mail.data ? mail.data.text : '';
    expect(text).toContain(`You paid ₹499 for ${order.title}, from ${workspaceName}.`);
    expect(text).toContain(`Order: ${order.ref}`);
    expect(text).toContain(`Tax invoice: ${invoice?.number}, ${formatDate(invoice?.issuedAt ?? new Date())}`);
    expect(text).toContain(`http://${slug}.localhost:3000/purchases?order=${order.ref}`);
  });

  it('is issued and drawn once, however often the job runs', async () => {
    const order = await sold();
    const before = await seqOf('INV/26-27');
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    const first = await invoiceOf(order);
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date(Date.now() + HOUR));
    expect(await invoiceOf(order)).toEqual(first);
    expect(await Invoice.countDocuments({ orderId: order._id })).toBe(1);
    expect(await seqOf('INV/26-27')).toBe(before + 1);
    expect(objects.size).toBe(1);
  });

  it('deletes its own copy when another run stored the document first', async () => {
    const order = await sold();
    // Between this run's upload and its note of it, another run notes its own file.
    stored.then = async () => {
      stored.then = null;
      await Invoice.updateOne({ orderId: order._id }, { $set: { fileKey: 'the/other/runs/file.pdf' } });
    };
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    expect((await invoiceOf(order))?.fileKey).toBe('the/other/runs/file.pdf');
    expect(objects.size).toBe(1);
    expect(deleted).toEqual([...objects.keys()]);
  });

  it('loses no number when two runs issue the same order’s invoice at once', async () => {
    const order = await sold();
    const before = await seqOf('INV/26-27');
    await Promise.all([
      storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date()),
      storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date()),
    ]);
    expect(await Invoice.countDocuments({ orderId: order._id })).toBe(1);
    expect(await seqOf('INV/26-27')).toBe(before + 1);
    // The copy kept is the one the document names; a second, if one was drawn, was deleted.
    const invoice = await invoiceOf(order);
    expect(objects.has(invoice?.fileKey ?? '')).toBe(true);
    expect(deleted.every((key) => key !== invoice?.fileKey)).toBe(true);
    expect(objects.size - deleted.length).toBe(1);
  });

  it('gives 20 sales made at the same moment 20 numbers in a row, none skipped and none twice', async () => {
    const orders = await Promise.all(Array.from({ length: 20 }, () => sold()));
    const before = await seqOf('INV/26-27');
    const started = performance.now();
    await Promise.all(orders.map((order) => storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date())));
    const took = performance.now() - started;
    const numbers = (await Invoice.find({ orderId: { $in: orders.map((o) => o._id) } }, { number: 1 }).lean())
      .map((invoice) => invoice.number)
      .sort();
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => numberAt('INV/26-27', before + 1 + i)));
    expect(await seqOf('INV/26-27')).toBe(before + 20);
    expect(objects.size).toBe(20);
    // Numbered, drawn and stored: well under a second each, also when 20 arrive together.
    expect(took / 20).toBeLessThan(1_000);
    process.stdout.write(`20 invoices numbered, drawn and stored in ${Math.round(took)} ms\n`);
  });

  it('starts a new series at 1 with the financial year, on 1 April in India', async () => {
    const [last, first] = [await sold(), await sold()];
    const before = await seqOf('INV/26-27');
    // 31 Mar 2027 23:59:59 and 1 Apr 2027 00:00:00, in India.
    await storeInvoice({ orderId: last.id, kind: 'invoice' }, new Date('2027-03-31T18:29:59Z'));
    await DocumentCounter.deleteOne({ _id: 'INV/27-28' });
    await storeInvoice({ orderId: first.id, kind: 'invoice' }, new Date('2027-03-31T18:30:00Z'));
    expect(await invoiceOf(last)).toMatchObject({ number: numberAt('INV/26-27', before + 1), financialYear: '26-27' });
    expect(await invoiceOf(first)).toMatchObject({ number: 'INV/27-28/000001', financialYear: '27-28' });
    await Invoice.deleteOne({ number: 'INV/27-28/000001' });
    await DocumentCounter.deleteOne({ _id: 'INV/27-28' });
  });

  it('is not made for an order of nothing paid, nor before the order is given', async () => {
    const free = await sold({ amounts: { price: 0, amount: 0, taxable: 0, gst: 0, fee: 0, share: 0 } });
    const waiting = await sold({ status: 'created' });
    const paid = await sold({ status: 'paid' });
    const before = await seqOf('INV/26-27');
    for (const order of [free, waiting, paid]) {
      await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
      expect(await invoiceOf(order)).toBeNull();
    }
    await storeInvoice({ orderId: String(newId()), kind: 'invoice' }, new Date());
    expect(await seqOf('INV/26-27')).toBe(before);
    expect(objects.size).toBe(0);
  });
});

describe('the credit note of a refund', () => {
  it('has its own series, names the invoice it is against, and credits what the invoice charged', async () => {
    const order = await sold();
    const issued = new Date('2026-12-27T06:00:00Z');
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, issued);
    const invoice = await invoiceOf(order);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'refunding' } });
    const before = await seqOf('CRN/26-27');
    const now = new Date('2027-01-02T09:00:00Z');
    await storeInvoice({ orderId: order.id, kind: 'credit_note' }, now);
    const note = await invoiceOf(order, 'credit_note');
    expect(note).toMatchObject({
      kind: 'credit_note',
      number: numberAt('CRN/26-27', before + 1),
      issuedAt: now,
      against: { number: invoice?.number, issuedAt: issued },
      taxable: 42_288,
      cgst: 3_806,
      sgst: 3_806,
      igst: 0,
      total: 49_900,
    });
    const printed = pdfText(objects.get(note?.fileKey ?? '') ?? Buffer.alloc(0));
    for (const line of [
      'Credit note',
      note?.number ?? '?',
      `Against invoice`,
      `${invoice?.number} of ${formatDate(issued)}`,
      'Credited to',
      'Total credited',
      'Rs 499.00',
      'This is a computer-generated credit note.',
    ]) {
      expect(printed, line).toContain(line);
    }
    expect(printed).not.toContain('ORIGINAL FOR RECIPIENT');
    const mail = await mailQueue().getJob(`mail-refund-${order.id}`);
    expect(mail?.data).toMatchObject({ to: order.buyer.email, subject: 'Your refund of ₹499 is done' });
    // The invoice stays as it was.
    expect(await invoiceOf(order)).toEqual(invoice);
  });

  it('is not made for an order that was not refunded, or that has no invoice', async () => {
    const kept = await sold();
    await storeInvoice({ orderId: kept.id, kind: 'invoice' }, new Date());
    const bare = await sold({ status: 'refunded' });
    const before = await seqOf('CRN/26-27');
    await storeInvoice({ orderId: kept.id, kind: 'credit_note' }, new Date());
    await storeInvoice({ orderId: bare.id, kind: 'credit_note' }, new Date());
    expect(await invoiceOf(kept, 'credit_note')).toBeNull();
    expect(await invoiceOf(bare, 'credit_note')).toBeNull();
    expect(await seqOf('CRN/26-27')).toBe(before);
  });
});

describe('when an order is given', () => {
  it('queues its invoice, and none for an order of nothing paid', async () => {
    const paid = await sold({ status: 'paid' });
    const free = await sold({ status: 'paid', amounts: { price: 0, amount: 0, taxable: 0, gst: 0, fee: 0, share: 0 } });
    // Whoever learns must be someone: the two orders' buyers are members here already.
    expect(await fulfilOrder(paid.id, new Date())).toBe('fulfilled');
    expect(await fulfilOrder(free.id, new Date())).toBe('fulfilled');
    const job = (order: { id: string }) => computeQueue().getJob(`invoice-${TEST_WORKSPACE_ID}-${order.id}`);
    expect((await job(paid))?.data).toEqual({ orderId: paid.id, kind: 'invoice', workspaceId: TEST_WORKSPACE_ID });
    expect(await job(free)).toBeUndefined();
  });

  it('is asked for again by the sweep when, an hour on, there is still none', async () => {
    const now = Date.now();
    const missing = await sold({ fulfilledAt: new Date(now - 2 * HOUR) });
    const fresh = await sold({ fulfilledAt: new Date(now - 10 * 60_000) });
    const old = await sold({ fulfilledAt: new Date(now - 26 * HOUR) });
    const done = await sold({ fulfilledAt: new Date(now - 2 * HOUR) });
    await storeInvoice({ orderId: done.id, kind: 'invoice' }, new Date());
    await storeSweep(new Date(now));
    const job = (order: { id: string }) => computeQueue().getJob(`invoice-${TEST_WORKSPACE_ID}-${order.id}`);
    expect((await job(missing))?.data).toMatchObject({ orderId: missing.id, kind: 'invoice' });
    for (const order of [fresh, old, done]) expect(await job(order)).toBeUndefined();
  });
});

describe('downloading an invoice', () => {
  const ask = (key: string) =>
    download(new Request('http://localhost:3000/'), { params: Promise.resolve({ key: key.split('/') }) });

  it('is for whoever paid, wherever they are signed in, and for the superadmin; for nobody else', async () => {
    const order = await sold();
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date('2026-12-27T06:00:00Z'));
    const invoice = await invoiceOf(order);
    const key = invoice?.fileKey ?? '';
    const name = `${invoice?.number.replaceAll('/', '-')}.pdf`;

    await signInAtAddress(order.buyer, slug);
    const theirs = await ask(key);
    expect(theirs.status).toBe(302);
    expect(theirs.headers.get('location')).toBe(`https://storage.test/get/${key}?name=${name}`);
    expect(theirs.headers.get('cache-control')).toBe('private, max-age=300');

    // Signed in on the main site, working in another workspace of their own.
    await createWorkspaceFor(
      { id: String(order.buyer._id), name: order.buyer.name, email: order.buyer.email },
      'The buyer’s own school',
    );
    switchBrowser(new Map());
    await signIn({ id: String(order.buyer._id), sessionVersion: order.buyer.sessionVersion });
    expect((await ask(key)).status).toBe(302);

    const superadmin = await makeUser({ presets: ['owner'] });
    await User.updateOne({ _id: superadmin._id }, { $set: { platformRoles: ['superadmin'] } });
    await signInAs(superadmin);
    expect((await ask(key)).status).toBe(302);

    // The workspace's owner sold it, and is not its buyer: the invoice is between the buyer and the platform.
    await signInAs(await makeUser({ presets: ['owner'] }));
    expect((await ask(key)).status).toBe(404);
    await signInAs(await makeUser());
    expect((await ask(key)).status).toBe(404);
    switchBrowser(new Map());
    expect((await ask(key)).status).toBe(404);
  });

  it('opens nothing for a key put together from a real one’s parts', async () => {
    const [order, other] = [await sold(), await sold()];
    await storeInvoice({ orderId: order.id, kind: 'invoice' }, new Date());
    await storeInvoice({ orderId: other.id, kind: 'invoice' }, new Date());
    const [mine, theirs] = [await invoiceOf(order), await invoiceOf(other)];
    await signInAtAddress(order.buyer, slug);
    const parts = (mine?.fileKey ?? '').split('/');
    expect((await ask([...parts.slice(0, 4), `${crypto.randomUUID()}.pdf`].join('/'))).status).toBe(404);
    expect((await ask(theirs?.fileKey ?? '')).status).toBe(404);
    // Another's document id with this buyer's own id in the key.
    const forged = (theirs?.fileKey ?? '').split('/');
    forged[3] = String(order.buyer._id);
    expect((await ask(forged.join('/'))).status).toBe(404);
    expect((await ask(mine?.fileKey ?? '')).status).toBe(302);
  });
});
