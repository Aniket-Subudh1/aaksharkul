import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { EARNING_KINDS, SALE_SOURCES, STORE_LIMITS } from '@/lib/schemas/store';

const signed = {
  type: Number,
  required: true,
  immutable: true,
  validate: { validator: Number.isInteger, message: 'An amount is whole paise.' },
} as const;

// M21 (STO-08): the ledger, one line for each event of money. Only ever added to: a refund is the sale's line again
// below zero (`refundLine`), a correction is an `adjustment`, and nothing but `payoutId` is ever changed. For every
// order the amounts of its lines sum to what was paid while it is sold, and to nothing once refunded.
const earningSchema = new Schema(
  {
    workspaceId: workspaceKey,
    kind: { type: String, enum: EARNING_KINDS, required: true, immutable: true },
    // Of a sale and its refund.
    orderId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    amount: signed,
    gst: signed,
    taxable: signed,
    fee: signed,
    // What the workspace is owed; an adjustment carries only this.
    share: signed,
    source: { type: String, enum: SALE_SOURCES, immutable: true },
    // A sale: when the learner's refund window ends. A refund or an adjustment: when it was written.
    payableAt: { type: Date, required: true, immutable: true },
    // Set when a payout takes the line; cleared if that payout fails.
    payoutId: { type: Schema.Types.ObjectId, default: null },
    // The superadmin's reason for an adjustment.
    note: { type: String, maxlength: STORE_LIMITS.note, immutable: true },
    at: { type: Date, required: true, immutable: true },
  },
  { versionKey: false },
);

tenantScoped(earningSchema);
// The Earnings figures and lists.
earningSchema.index({ workspaceId: 1, at: -1 });
// What is due: in no payout, and payable by now.
earningSchema.index({ workspaceId: 1, payoutId: 1, payableAt: 1 });
// A payout's lines.
earningSchema.index({ payoutId: 1 });
// One sale line and one refund line an order.
earningSchema.index(
  { orderId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { orderId: { $gt: NO_ID } }, name: 'orderId_1_kind_1_set' },
);

export type EarningDoc = InferSchemaType<typeof earningSchema>;
export const Earning: Model<EarningDoc> = mongoose.models.Earning ?? mongoose.model('Earning', earningSchema);
