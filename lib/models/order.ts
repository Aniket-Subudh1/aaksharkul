import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { accessSchema } from '@/lib/models/listing';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import {
  ORDER_PROBLEMS,
  ORDER_STATUSES,
  REFUND_STATES,
  REFUNDERS,
  SALE_ITEMS,
  SALE_SOURCES,
  STATE_CODES,
  STORE_LIMITS,
} from '@/lib/schemas/store';

const paise = { type: Number, required: true, immutable: true, min: 0 } as const;

// M21 (STO-04, STO-05, STO-08): one purchase. Every amount is whole paise, written once when the order is placed
// and never changed (`gst + fee + share = amount`, lib/domain/money.ts); only the status, the gateway's facts, the
// times, `problem` and `refund` change afterwards, each forward only (`ORDER_MOVES`, lib/domain/store.ts).
const orderSchema = new Schema(
  {
    workspaceId: workspaceKey,
    // Shown to people, and the gateway's receipt: a random code, unique on the platform.
    ref: { type: String, required: true, immutable: true },
    listingId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    item: { type: String, enum: SALE_ITEMS, required: true, immutable: true },
    itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    offeringId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    // The access and the title as they were at purchase.
    access: { type: accessSchema, required: true, immutable: true },
    title: { type: String, required: true, maxlength: STORE_LIMITS.title, immutable: true },
    // The account that pays, and the one that learns (STO-22). A student moved to another e-mail (WSP-17) takes what
    // they learn with them; the receipt stays with the account that paid.
    buyerId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    learnerId: { type: Schema.Types.ObjectId, required: true },
    // For the invoice, as given at checkout.
    buyer: {
      type: new Schema(
        {
          name: { type: String, required: true, maxlength: STORE_LIMITS.name },
          email: { type: String, required: true, lowercase: true, maxlength: 254 },
          state: { type: String, enum: STATE_CODES, required: true },
        },
        { _id: false },
      ),
      required: true,
      immutable: true,
    },
    // D12: the platform sells. A split with the workspace as seller later is a new value, not a new shape.
    seller: { type: String, enum: ['platform'], required: true, default: 'platform', immutable: true },
    source: { type: String, enum: SALE_SOURCES, required: true, immutable: true },
    // When the marketplace brought the learner.
    viaAt: { type: Date, immutable: true },
    coupon: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, required: true },
          code: { type: String, required: true },
          percent: { type: Number, required: true, min: 1, max: 100 },
        },
        { _id: false },
      ),
      default: undefined,
      immutable: true,
    },
    // The list price, the coupon's discount, and what the learner pays.
    price: paise,
    discount: paise,
    amount: paise,
    gstBps: paise,
    feeBps: paise,
    gst: paise,
    taxable: paise,
    fee: paise,
    share: paise,
    status: { type: String, enum: ORDER_STATUSES, required: true, default: 'created' },
    // Absent for an order of nothing to pay. `fee` and `tax` are the gateway's own charge, in paise.
    gateway: {
      type: new Schema(
        {
          orderId: { type: String },
          paymentId: { type: String },
          method: { type: String },
          fee: { type: Number, min: 0 },
          tax: { type: Number, min: 0 },
          lastError: { type: String, maxlength: 300 },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // The versions of the policies the buyer ticked, and that they said they are 18 or older (M26 P6: asked since then,
    // and only where there was a price).
    consent: {
      type: new Schema(
        {
          terms: { type: Number, required: true },
          refunds: { type: Number, required: true },
          privacy: { type: Number, required: true },
          adult: { type: Boolean },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      required: true,
      immutable: true,
    },
    // For a person to look at: the amount paid differs, the course was full, or the refund failed.
    problem: { type: String, enum: ORDER_PROBLEMS },
    paidAt: { type: Date },
    fulfilledAt: { type: Date },
    failedAt: { type: Date },
    refund: {
      type: new Schema(
        {
          requestedAt: { type: Date, required: true },
          by: { type: String, enum: REFUNDERS, required: true },
          reason: { type: String, maxlength: STORE_LIMITS.reason },
          gatewayId: { type: String },
          status: { type: String, enum: REFUND_STATES },
          processedAt: { type: Date },
          error: { type: String, maxlength: 300 },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  { timestamps: true },
);

tenantScoped(orderSchema);
// Looked up before the workspace is known: by a person with the number, and by the webhook with the gateway's id.
orderSchema.index({ ref: 1 }, { unique: true });
orderSchema.index(
  { 'gateway.orderId': 1 },
  { unique: true, partialFilterExpression: { 'gateway.orderId': { $gt: '' } }, name: 'gateway.orderId_1_set' },
);
// The Sales tab, and its filters by status and by where a sale came from.
orderSchema.index({ workspaceId: 1, _id: -1 });
orderSchema.index({ workspaceId: 1, status: 1, _id: -1 });
orderSchema.index({ workspaceId: 1, source: 1, _id: -1 });
// Purchases, in every workspace.
orderSchema.index({ buyerId: 1, _id: -1 });
// Already bought? May they review?
orderSchema.index({ workspaceId: 1, buyerId: 1, listingId: 1, status: 1 });
// Who learns from something bought here: such a student never counts as added by hand (STO-19).
orderSchema.index({ workspaceId: 1, learnerId: 1, status: 1 });
// The sweep, across workspaces.
orderSchema.index({ status: 1, createdAt: 1 });
// The console, across workspaces. What needs a person: an order with a problem, newest first, and a refund a learner
// asked for that waits, the oldest first. Each index holds only those few orders.
orderSchema.index(
  { problem: 1, _id: -1 },
  { partialFilterExpression: { problem: { $in: [...ORDER_PROBLEMS] } }, name: 'problem_1__id_-1_any' },
);
orderSchema.index(
  { 'refund.requestedAt': 1 },
  {
    partialFilterExpression: { status: 'fulfilled', 'refund.requestedAt': { $exists: true } },
    name: 'refund.requestedAt_1_waiting',
  },
);
// The console's figures of what was sold: sums by the day an order was paid, read from the index alone.
orderSchema.index(
  { paidAt: 1, status: 1, source: 1, amount: 1, fee: 1, 'gateway.fee': 1 },
  { partialFilterExpression: { paidAt: { $exists: true } }, name: 'paidAt_1_sums' },
);

export type OrderDoc = InferSchemaType<typeof orderSchema>;
export const Order: Model<OrderDoc> = mongoose.models.Order ?? mongoose.model('Order', orderSchema);
