import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { workspaceUrl } from '@/lib/auth/address';
import { checkRefund, fulfilOrder, refundOrder, runningOrders, sendRefund, settleFromGateway } from '@/lib/data/orders';
import { notify } from '@/lib/data/notify';
import { keepBankFile, payoutsToPay, preparePayoutBatch, workspacesDue } from '@/lib/data/payouts';
import { readPlatformSetting } from '@/lib/data/platform-rules';
import { isDuplicateKey } from '@/lib/db';
import { buildBankFile } from '@/lib/domain/csv';
import { certificateEmail, receiptEmail, refundEmail, schoolLook } from '@/lib/domain/email-templates';
import { rupees } from '@/lib/domain/money';
import {
  documentAmounts,
  documentNumber,
  financialYear,
  ORDER_MOVES,
  payoutReference,
  payoutTaxBps,
  saleDescription,
} from '@/lib/domain/store';
import { codeFromBytes } from '@/lib/domain/test-files';
import { assessmentPath } from '@/lib/domain/test-links';
import { istDayKey } from '@/lib/domain/time';
import { buildKey, PLATFORM_FILES } from '@/lib/domain/uploads';
import { formatDate, formatRupees } from '@/lib/format';
import { deleteObjects, putObject, uploadFromFile } from '@/lib/integrations/storage';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { DocumentCounter } from '@/lib/models/document-counter';
import { Enrollment } from '@/lib/models/enrollment';
import { Invoice, type InvoiceDoc } from '@/lib/models/invoice';
import { Membership } from '@/lib/models/membership';
import { Offering } from '@/lib/models/offering';
import { Order } from '@/lib/models/order';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { User } from '@/lib/models/user';
import { Workspace } from '@/lib/models/workspace';
import { computeQueue, mailQueue, queueInvoice, queueRefund, queueRefundWorkspace } from '@/lib/queue';
import type {
  RefundWorkspaceJob,
  CourseCertificateJob,
  StoreFulfilJob,
  StoreInvoiceJob,
  StorePayoutsJob,
  StoreRefundJob,
} from '@/lib/schemas/jobs';
import { INDIAN_STATES, type InvoiceKind } from '@/lib/schemas/store';
import { acrossWorkspaces, withWorkspace, workspaceInScope } from '@/lib/tenancy';
import {
  contentWidth,
  drawCertificate,
  issuerOf,
  facts,
  footer,
  INK,
  LOGO,
  MARGIN,
  MUTED,
  RULE,
  table,
  writePdf,
} from '@/worker/pdf';

// M21 (STO-05, J5): the jobs of an order. A payment is confirmed by the buyer's return, by the gateway's webhook, or,
// when neither arrived, by the sweep here.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const SWEEP_MS = 15 * MINUTE;
// An order that waits is asked of the gateway five times, each in the one run that finds it at that age, and once
// more before it is given up: someone who left the checkout costs six calls in three days, not one every run.
const ASK_AT = [15 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR, 48 * HOUR];
const GIVE_UP_MS = 72 * HOUR;
const UNGIVEN_MS = 2 * MINUTE;
// A sale given an hour ago should have its invoice; one of over a day ago is past the sweep's care.
const NO_INVOICE_MS = HOUR;
const NO_INVOICE_UNTIL_MS = 25 * HOUR;
// A refund the gateway has not confirmed an hour on is asked about; one never sent is sent again.
const SLOW_REFUND_MS = HOUR;
// In one run, of one workspace.
const MOST = 200;

// The id of whatever was made at this moment: an order's age is read from its id, which its index is on.
const madeAt = (ms: number) => mongoose.Types.ObjectId.createFromTime(Math.floor(ms / 1000));

export async function storeFulfil({ orderId }: StoreFulfilJob, now: Date): Promise<void> {
  log.info('order given', { orderId, result: await fulfilOrder(orderId, now) });
}

// `compute/storeRefund` (STO-09): the gateway's side of a refund. On its last try a failure keeps the order for a
// person (`problem: 'refund'`).
export async function storeRefund({ orderId }: StoreRefundJob, now: Date, lastTry: boolean): Promise<void> {
  await sendRefund(orderId, now, lastTry);
}

// One workspace's orders that a confirmation never reached. Each order is on its own: a gateway that does not
// answer for one leaves the others to be settled, and fails the run so it is tried again.
export async function storeSweep(now: Date): Promise<void> {
  const at = now.getTime();
  const waiting = await Order.find(
    {
      status: 'created',
      'gateway.orderId': { $gt: '' },
      $or: ASK_AT.map((age) => ({ _id: { $gt: madeAt(at - age - SWEEP_MS), $lte: madeAt(at - age) } })),
    },
    { gateway: 1 },
  )
    .limit(MOST)
    .lean();
  const old = await Order.find({ status: 'created', _id: { $lte: madeAt(at - GIVE_UP_MS) } }, { gateway: 1 })
    .limit(MOST)
    .lean();
  const ungiven = await Order.find(
    { status: 'paid', problem: { $exists: false }, paidAt: { $lte: new Date(at - UNGIVEN_MS) } },
    { _id: 1 },
  )
    .limit(MOST)
    .lean();

  const failures: unknown[] = [];
  const each = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  let paid = 0;
  let givenUp = 0;
  for (const order of waiting) {
    const gatewayOrderId = order.gateway?.orderId ?? '';
    await each(async () => {
      if (await settleFromGateway({ id: String(order._id), gatewayOrderId }, now)) paid += 1;
    });
  }
  for (const order of old) {
    const gatewayOrderId = order.gateway?.orderId;
    await each(async () => {
      if (gatewayOrderId && (await settleFromGateway({ id: String(order._id), gatewayOrderId }, now))) {
        paid += 1;
        return;
      }
      const expired = await Order.updateOne(
        { _id: order._id, status: { $in: ORDER_MOVES.expired.from } },
        { $set: { status: ORDER_MOVES.expired.to, failedAt: now } },
      );
      givenUp += expired.modifiedCount;
    });
  }
  let given = 0;
  for (const order of ungiven) {
    await each(async () => {
      if ((await fulfilOrder(String(order._id), now)) === 'fulfilled') given += 1;
    });
  }
  // A refund the gateway did not confirm, or was never asked for.
  const slow = await Order.find(
    { status: 'refunding', problem: { $exists: false }, 'refund.requestedAt': { $lte: new Date(at - SLOW_REFUND_MS) } },
    { refund: 1 },
  )
    .limit(MOST)
    .lean();
  for (const order of slow) {
    const id = String(order._id);
    await each(() => (order.refund?.gatewayId ? checkRefund(id, now) : queueRefund(id)));
  }
  // One the gateway refused is tried again at the same ages as a payment is asked about: most often our balance there
  // was too low, and later sales have filled it. The mark stays for a person until it goes through.
  const refused = await Order.find(
    {
      status: 'refunding',
      problem: 'refund',
      'refund.gatewayId': { $exists: false },
      $or: ASK_AT.map((age) => ({
        'refund.requestedAt': { $gt: new Date(at - age - SWEEP_MS), $lte: new Date(at - age) },
      })),
    },
    { _id: 1 },
  )
    .limit(MOST)
    .lean();
  for (const order of refused) await each(() => queueRefund(String(order._id)));
  // A sale whose invoice a job never made is asked for again.
  const sold = await Order.find(
    {
      status: 'fulfilled',
      amount: { $gt: 0 },
      fulfilledAt: { $gt: new Date(at - NO_INVOICE_UNTIL_MS), $lte: new Date(at - NO_INVOICE_MS) },
    },
    { _id: 1 },
  )
    .limit(MOST)
    .lean();
  const invoiced = new Set(
    (await Invoice.find({ orderId: { $in: sold.map((o) => o._id) }, kind: 'invoice' }, { orderId: 1 }).lean()).map(
      (invoice) => String(invoice.orderId),
    ),
  );
  for (const order of sold) {
    if (!invoiced.has(String(order._id))) await each(() => queueInvoice(String(order._id), 'invoice'));
  }
  if (paid + givenUp + given + failures.length > 0) {
    log.info('store sweep', { asked: waiting.length + old.length, paid, givenUp, given, failed: failures.length });
  }
  if (failures.length > 0) throw failures[0];
}

// The scheduler's run, in no workspace: one sweep for each workspace that has an order waiting, paid and not given,
// being refunded, or given in the last day (its invoice may be missing), and for no other. Read across workspaces, it names their ids
// alone.
export async function storeSweepAll(now: Date): Promise<void> {
  const workspaces = await acrossWorkspaces(() =>
    Order.distinct('workspaceId', {
      $or: [
        { status: 'created' },
        { status: 'paid', problem: { $exists: false } },
        { status: 'refunding' },
        { status: 'fulfilled', fulfilledAt: { $gt: new Date(now.getTime() - NO_INVOICE_UNTIL_MS) } },
      ],
    }),
  );
  const slot = Math.floor(now.getTime() / SWEEP_MS);
  for (const id of workspaces) {
    const workspaceId = String(id);
    await withWorkspace(workspaceId, () =>
      computeQueue().add('storeSweep', {}, { jobId: `storeSweep-${workspaceId}-${slot}` }),
    );
  }
}

// --- A suspended workspace's students are refunded (STO-17, §8.7) ---

const REFUND_RUN = 50;

// Gives back, fifty at a time, every paid order of the workspace that still stands, whose access still runs and
// which the gateway can still return (the last six months): each as the superadmin's refund, with the reason the
// workspace was suspended for. A run asks for the next while fifty were found; an order refunded already is not found
// again, so a run repeated does nothing twice. Older orders are left for a person.
export async function refundWorkspace(job: RefundWorkspaceJob, now: Date, run = 0): Promise<void> {
  const { orders } = await runningOrders(now, REFUND_RUN);
  for (const order of orders) {
    await refundOrder(order.id, { by: 'superadmin', actorId: job.actorId, reason: job.reason }, now);
  }
  if (orders.length === REFUND_RUN) await queueRefundWorkspace(job, run + 1);
}

// --- Access that ends (STO-16) ---

const NOTICE_MS = 7 * 86_400_000;
// What closes within a week and has not been told.
const ending = (now: Date) => ({
  accessUntil: { $gt: now, $lte: new Date(now.getTime() + NOTICE_MS) },
  accessNoticeAt: { $exists: false },
});

// Each morning: the workspaces where what someone bought for a time closes within a week, one job each.
export async function accessNoticeAll(now: Date): Promise<void> {
  const [courses, tests] = await acrossWorkspaces(() =>
    Promise.all([
      Enrollment.distinct('workspaceId', { status: 'active', ...ending(now) }),
      TestGrant.distinct('workspaceId', ending(now)),
    ]),
  );
  const day = istDayKey(now);
  for (const workspaceId of new Set([...courses, ...tests].map(String))) {
    await withWorkspace(workspaceId, () =>
      computeQueue().add('accessNotice', {}, { jobId: `accessNotice-${workspaceId}-${day}` }),
    );
  }
}

// In one workspace: tells each learner, once, the day what they bought closes. A learner is marked before being
// told, and only the run that marked them tells, so two runs tell once. A course's whole year that ends on one day is
// worked through in batches of 500.
export async function accessNotice(now: Date): Promise<void> {
  type Row = { _id: mongoose.Types.ObjectId; userId: mongoose.Types.ObjectId; accessUntil?: Date | null };
  // Marks those not yet told, and says how many it marked.
  const markCourses = async (ids: mongoose.Types.ObjectId[]) =>
    (
      await Enrollment.updateMany(
        { _id: { $in: ids }, accessNoticeAt: { $exists: false } },
        { $set: { accessNoticeAt: now } },
      )
    ).modifiedCount;
  const markTests = async (ids: mongoose.Types.ObjectId[]) =>
    (
      await TestGrant.updateMany(
        { _id: { $in: ids }, accessNoticeAt: { $exists: false } },
        { $set: { accessNoticeAt: now } },
      )
    ).modifiedCount;
  const tell = async (mark: typeof markCourses, rows: Row[], title: string, href: string) => {
    // Those of one thing that end on one day share one notice.
    const days = new Map<string, Row[]>();
    for (const row of rows) {
      const day = row.accessUntil ? formatDate(row.accessUntil) : '';
      days.set(day, [...(days.get(day) ?? []), row]);
    }
    for (const [day, group] of days) {
      // Another run took some of them between the read and the mark: it tells those.
      if ((await mark(group.map((row) => row._id))) !== group.length) continue;
      await notify(
        group.map((row) => String(row.userId)),
        { kind: 'access.ending', title: `Your access to ${title} ends on ${day}`, href },
      );
    }
  };
  for (let batch = 0; batch < 200; batch++) {
    const [enrolments, grants] = await Promise.all([
      Enrollment.find({ status: 'active', ...ending(now) }, { offeringId: 1, studentId: 1, accessUntil: 1 })
        .limit(500)
        .lean(),
      TestGrant.find(ending(now), { assessmentId: 1, seriesId: 1, userId: 1, accessUntil: 1 }).limit(500).lean(),
    ]);
    if (enrolments.length === 0 && grants.length === 0) return;
    const ids = (values: (mongoose.Types.ObjectId | null | undefined)[]) => [
      ...new Set(values.flatMap((id) => (id ? [String(id)] : []))),
    ];
    const [runs, tests, series] = await Promise.all([
      Offering.find({ _id: { $in: ids(enrolments.map((e) => e.offeringId)) } }, { title: 1 }).lean(),
      Assessment.find({ _id: { $in: ids(grants.map((g) => g.assessmentId)) } }, { title: 1 }).lean(),
      TestSeries.find({ _id: { $in: ids(grants.map((g) => g.seriesId)) } }, { title: 1 }).lean(),
    ]);
    for (const run of runs) {
      const rows = enrolments.filter((e) => e.offeringId.equals(run._id));
      await tell(
        markCourses,
        rows.map((e) => ({ _id: e._id, userId: e.studentId, accessUntil: e.accessUntil })),
        run.title,
        `/courses/${String(run._id)}`,
      );
    }
    for (const test of tests) {
      const rows = grants.filter((g) => g.assessmentId?.equals(test._id));
      await tell(markTests, rows, test.title, assessmentPath(null, String(test._id)));
    }
    for (const one of series) {
      const rows = grants.filter((g) => g.seriesId?.equals(one._id));
      await tell(markTests, rows, one.title, `/tests/series/${String(one._id)}`);
    }
    // What names a course, a test or a series that is gone is marked without a notice, so the batch ends.
    const known = new Set([...runs, ...tests, ...series].map((thing) => String(thing._id)));
    await markCourses(enrolments.filter((e) => !known.has(String(e.offeringId))).map((e) => e._id));
    await markTests(grants.filter((g) => !known.has(String(g.assessmentId ?? g.seriesId))).map((g) => g._id));
  }
}

// --- Invoices and credit notes (STO-06) ---

const TITLE: Record<InvoiceKind, string> = { invoice: 'Tax invoice', credit_note: 'Credit note' };
const paid = (paise: number) => `Rs ${rupees(paise)}`;
const stateOf = (code: keyof typeof INDIAN_STATES) => `${INDIAN_STATES[code]} (${code})`;
type Issued = InvoiceDoc & { _id: mongoose.Types.ObjectId };

// The document of an order, numbered once: the counter of its series and the document are written in one
// transaction, so a number is neither skipped nor given twice, however many sales are made at the same moment. Null
// when the order is not one a document is made for: nothing was paid, or it has no invoice a credit note could be
// against.
async function issue(orderId: string, kind: InvoiceKind, now: Date): Promise<Issued | null> {
  const existing = () => Invoice.findOne({ orderId, kind }).lean();
  const made = await existing();
  if (made) return made;
  const order = await Order.findById(orderId).lean();
  const sold = kind === 'invoice' ? ['fulfilled', 'refunding', 'refunded'] : ['refunding', 'refunded'];
  if (!order || order.amount === 0 || !sold.includes(order.status)) return null;
  const invoice = kind === 'credit_note' ? await Invoice.findOne({ orderId, kind: 'invoice' }).lean() : null;
  if (kind === 'credit_note' && !invoice) return null;
  const [seller, tax, workspace] = await Promise.all([
    readPlatformSetting('seller'),
    readPlatformSetting('tax'),
    Workspace.findById(order.workspaceId, { name: 1 }).lean(),
  ]);
  if (seller.state === '' || !workspace)
    throw new Error('The seller’s details are not set: no document can be issued.');
  const { state } = seller;
  const year = financialYear(now);
  const series = documentNumber(kind, year, 1).slice(0, -7);
  try {
    await mongoose.connection.transaction(async (session) => {
      const counter = await DocumentCounter.findOneAndUpdate(
        { _id: series },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session },
      ).lean();
      if (!counter) throw new Error('The series’ counter was not raised.');
      await Invoice.create(
        [
          {
            kind,
            number: documentNumber(kind, year, counter.seq),
            financialYear: year,
            orderId: order._id,
            workspaceId: order.workspaceId,
            buyerId: order.buyerId,
            issuedAt: now,
            seller: { legalName: seller.legalName, address: seller.address, state, gstin: seller.gstin },
            buyer: order.buyer,
            sac: tax.sac,
            description: saleDescription(order.item, order.title, workspace.name),
            placeOfSupply: order.buyer.state,
            ...documentAmounts(order, state, order.buyer.state),
            rateBps: order.gstBps,
            ...(invoice && { against: { number: invoice.number, issuedAt: invoice.issuedAt } }),
          },
        ],
        { session },
      );
    });
  } catch (error) {
    // Another run issued it meanwhile: the transaction is undone, its number with it.
    if (!isDuplicateKey(error)) throw error;
  }
  return existing();
}

function drawDocument(doc: PDFKit.PDFDocument, invoice: Issued): void {
  const width = contentWidth(doc);
  doc.image(LOGO, MARGIN, 42, { height: 34 });
  doc
    .font('Helvetica-Bold')
    .fontSize(17)
    .fillColor(INK)
    .text(TITLE[invoice.kind], MARGIN + 46, 50);
  if (invoice.kind === 'invoice') {
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text('ORIGINAL FOR RECIPIENT', MARGIN, 56, { width, align: 'right', characterSpacing: 0.6 });
  }
  doc
    .moveTo(MARGIN, 92)
    .lineTo(MARGIN + width, 92)
    .lineWidth(0.75)
    .strokeColor(RULE)
    .stroke();
  doc.y = 106;
  const section = (title: string, rows: [string, string][]) => {
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(title, MARGIN);
    doc.moveDown(0.3);
    facts(doc, rows);
    doc.moveDown(0.9);
  };
  section('Sold by', [
    ['Name', invoice.seller.legalName],
    ['Address', invoice.seller.address],
    ['State', stateOf(invoice.seller.state)],
    ['GSTIN', invoice.seller.gstin],
  ]);
  const against: [string, string][] = invoice.against
    ? [['Against invoice', `${invoice.against.number} of ${formatDate(invoice.against.issuedAt)}`]]
    : [];
  section(invoice.kind === 'invoice' ? 'Invoice' : 'Credit note', [
    ['Number', invoice.number],
    ['Date', formatDate(invoice.issuedAt)],
    ...against,
    ['Place of supply', stateOf(invoice.placeOfSupply)],
    ['Reverse charge', 'Tax payable on reverse charge: No'],
  ]);
  section(invoice.kind === 'invoice' ? 'Billed to' : 'Credited to', [
    ['Name', invoice.buyer.name],
    ['E-mail', invoice.buyer.email],
    ['State', stateOf(invoice.buyer.state)],
  ]);
  const rate = invoice.rateBps / 100;
  table(
    doc,
    ['*', 60, 90, 50],
    ['Description', 'SAC', 'Taxable value', 'GST rate'],
    [[invoice.description, invoice.sac, paid(invoice.taxable), `${rate} %`]],
  );
  doc.moveDown(0.8);
  const tax: [string, string][] =
    invoice.igst === 0
      ? [
          [`CGST at ${rate / 2} %`, paid(invoice.cgst)],
          [`SGST at ${rate / 2} %`, paid(invoice.sgst)],
        ]
      : [[`IGST at ${rate} %`, paid(invoice.igst)]];
  facts(doc, [
    ['Taxable value', paid(invoice.taxable)],
    ...tax,
    [invoice.kind === 'invoice' ? 'Total' : 'Total credited', paid(invoice.total)],
  ]);
  footer(doc, `This is a computer-generated ${invoice.kind === 'invoice' ? 'invoice' : 'credit note'}.`);
}

// Draws the document and stores it under `<workspace>/invoice/<document>/<buyer>/…pdf`. A run that finds it stored
// meanwhile deletes its own copy.
async function store(invoice: Issued): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'lms-invoice-'));
  try {
    const path = join(dir, 'document.pdf');
    await writePdf(
      path,
      { size: 'A4', margin: MARGIN, title: `${TITLE[invoice.kind]} ${invoice.number}` },
      async (doc) => drawDocument(doc, invoice),
    );
    const key = buildKey(
      await workspaceInScope(),
      'invoice',
      String(invoice._id),
      String(invoice.buyerId),
      crypto.randomUUID(),
      'application/pdf',
    );
    await uploadFromFile(key, path, 'application/pdf');
    const kept = await Invoice.updateOne({ _id: invoice._id, fileKey: { $exists: false } }, { $set: { fileKey: key } });
    if (kept.modifiedCount === 0) await deleteObjects([key]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// `compute/storeInvoice`: the tax invoice of a sale, or the credit note of its refund, then the buyer's e-mail. Run
// again, it issues nothing new and draws nothing again; the e-mail's own id sends it once.
export async function storeInvoice({ orderId, kind }: StoreInvoiceJob, now: Date): Promise<void> {
  const invoice = await issue(orderId, kind, now);
  if (!invoice) {
    log.info('no document for this order', { orderId, kind });
    return;
  }
  if (!invoice.fileKey) await store(invoice);
  const [order, workspace] = await Promise.all([
    Order.findById(orderId, { ref: 1, title: 1, buyerId: 1 }).lean(),
    Workspace.findById(invoice.workspaceId, { name: 1, slug: 1, domain: 1 }).lean(),
  ]);
  if (!order || !workspace) return;
  const buyer = await User.findById(order.buyerId, { name: 1 }).lean();
  const mail = {
    to: invoice.buyer.email,
    name: buyer?.name ?? invoice.buyer.name,
    title: order.title,
    school: workspace.name,
    amount: formatRupees(invoice.total),
    ref: order.ref,
    on: formatDate(invoice.issuedAt),
    link: workspaceUrl(workspace, `/purchases?order=${order.ref}`),
  };
  await mailQueue().add(
    'send',
    kind === 'invoice'
      ? receiptEmail({ ...mail, invoice: invoice.number })
      : refundEmail({ ...mail, note: invoice.number }),
    { jobId: `mail-${kind === 'invoice' ? 'receipt' : 'refund'}-${orderId}` },
  );
  log.info('document issued', { orderId, kind, number: invoice.number });
}

// --- Payouts (STO-10) ---

// `compute/storePayouts`: a run. Each workspace with earnings due gets its payout, inside that workspace and written
// to its activity log as the platform's support; then one file for the bank lists every payout of the run still to
// be paid. A second pass on the same day takes only what the first did not, and writes the file again.
export async function storePayouts({ batch, actorId }: StorePayoutsJob, now: Date): Promise<void> {
  const tdsBps = payoutTaxBps(await readPlatformSetting('payoutTax'));
  if (tdsBps === null) {
    log.warn('no payouts prepared: the tax on payouts is not confirmed', { batch });
    return;
  }
  const outcome: Record<string, number> = {};
  for (const workspaceId of await workspacesDue(now)) {
    const result = await withWorkspace(workspaceId, () => preparePayoutBatch(batch, tdsBps, actorId, now), {
      support: true,
    });
    const what = typeof result === 'string' ? result : 'prepared';
    outcome[what] = (outcome[what] ?? 0) + 1;
  }
  const toPay = await payoutsToPay(batch);
  if (toPay.length > 0) {
    const key = buildKey(
      PLATFORM_FILES,
      'payout-file',
      String(new mongoose.Types.ObjectId()),
      actorId,
      crypto.randomUUID(),
      'text/csv',
    );
    const file = buildBankFile(
      toPay.map((payout) => ({
        holder: payout.holder,
        number: payout.number,
        ifsc: payout.ifsc,
        amount: rupees(payout.net),
        reference: payoutReference(batch, payout.id),
        email: payout.email,
      })),
    );
    await putObject(key, file, 'text/csv');
    await deleteObjects(
      await keepBankFile(
        batch,
        toPay.map((payout) => payout.id),
        key,
      ),
    );
  }
  log.info('payouts prepared', { batch, ...outcome, inFile: toPay.length });
}

// --- Certificates (STO-12) ---

// `compute/courseCertificate`: the certificate of someone who finished a course, where the workspace sells. Its code
// is given once and its file drawn once; run again, it makes nothing new, and the e-mail's own id sends it once.
export async function courseCertificate({ enrollmentId }: CourseCertificateJob, now: Date): Promise<void> {
  const finished = { _id: enrollmentId, status: 'active' as const, completedAt: { $ne: null } };
  await Enrollment.updateOne(
    { ...finished, certificate: { $exists: false } },
    { $set: { certificate: { code: codeFromBytes(randomBytes(10)), issuedAt: now } } },
  );
  const enrolment = await Enrollment.findOne(finished, {
    offeringId: 1,
    studentId: 1,
    completedAt: 1,
    certificate: 1,
  }).lean();
  if (!enrolment?.completedAt || !enrolment.certificate) {
    log.info('no certificate: the course is not finished, or is no longer theirs', { enrollmentId });
    return;
  }
  const [course, member, account, workspace] = await Promise.all([
    Offering.findById(enrolment.offeringId, { title: 1, facultyIds: 1 }).lean(),
    Membership.findOne({ userId: enrolment.studentId }, { name: 1 }).lean(),
    User.findById(enrolment.studentId, { name: 1, email: 1 }).lean(),
    Workspace.findById(await workspaceInScope(), { name: 1, slug: 1, domain: 1, kind: 1, brand: 1, modules: 1 }).lean(),
  ]);
  if (!course || !account || !workspace) return;
  const name = member?.name ?? account.name;
  const on = formatDate(enrolment.completedAt);
  if (!enrolment.certificate.fileKey) {
    const [first] = course.facultyIds;
    const teacher = first ? await Membership.findOne({ userId: first }, { name: 1 }).lean() : null;
    const own = await issuerOf(workspace);
    const dir = await mkdtemp(join(tmpdir(), 'lms-certificate-'));
    try {
      const path = join(dir, 'certificate.pdf');
      await writePdf(
        path,
        { size: 'A4', layout: 'landscape', margin: 0, title: `Certificate: ${course.title}`, author: own?.name },
        async (doc) =>
          drawCertificate(doc, {
            heading: 'Certificate of completion',
            name,
            sentence: [
              ['completed ', false],
              [course.title, true],
              [', from ', false],
              [workspace.name, true],
              [`, on ${on}.`, false],
            ],
            signer: teacher
              ? { name: teacher.name, line: workspace.name }
              : { name: workspace.name, line: 'Course provider' },
            code: enrolment.certificate?.code ?? '',
            issuer: own,
          }),
      );
      const key = buildKey(
        String(workspace._id),
        'certificate',
        enrollmentId,
        String(enrolment.studentId),
        crypto.randomUUID(),
        'application/pdf',
      );
      await uploadFromFile(key, path, 'application/pdf');
      const kept = await Enrollment.updateOne(
        { _id: enrollmentId, 'certificate.fileKey': { $exists: false } },
        { $set: { 'certificate.fileKey': key } },
      );
      // Another run stored it meanwhile: its file stays, and it told the learner.
      if (kept.modifiedCount === 0) await deleteObjects([key]);
      else {
        await notify([String(enrolment.studentId)], {
          kind: 'certificate.issued',
          title: `Your certificate for ${course.title} is ready`,
          href: `/courses/${String(enrolment.offeringId)}`,
        });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  // A student who signs in with an ID has no e-mail: the notice in the app is theirs.
  if (account.email) {
    await mailQueue().add(
      'send',
      certificateEmail({
        to: account.email,
        name,
        title: course.title,
        school: schoolLook(workspace, workspaceUrl(workspace, '/api/address/logo')),
        on,
        link: workspaceUrl(workspace, `/courses/${String(enrolment.offeringId)}`),
      }),
      { jobId: `mail-cert-${enrollmentId}` },
    );
  }
  log.info('certificate issued', { enrollmentId });
}
