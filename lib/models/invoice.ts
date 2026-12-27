import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { INVOICE_KINDS, STATE_CODES, STORE_LIMITS } from '@/lib/schemas/store';

const paise = { type: Number, required: true, min: 0 } as const;

// M21 (STO-06): a tax invoice for a paid sale, and a credit note for its refund. They are the platform's documents
// (D12: the platform sells) and are numbered across the platform, one series a kind and financial year, so the
// collection is platform-wide: read only for its buyer (`lib/data/purchases.ts`) and by the console. The seller and
// the buyer are as they were when it was issued; `taxable + cgst + sgst + igst = total`.
const invoiceSchema = new Schema(
  {
    kind: { type: String, enum: INVOICE_KINDS, required: true },
    // INV/26-27/000001, CRN/26-27/000001.
    number: { type: String, required: true },
    financialYear: { type: String, required: true, match: /^\d{2}-\d{2}$/ },
    orderId: { type: Schema.Types.ObjectId, required: true },
    // The workspace whose order it is.
    workspaceId: { type: Schema.Types.ObjectId },
    buyerId: { type: Schema.Types.ObjectId, required: true },
    issuedAt: { type: Date, required: true },
    seller: {
      type: new Schema(
        {
          legalName: { type: String, required: true },
          address: { type: String, required: true },
          state: { type: String, enum: STATE_CODES, required: true },
          gstin: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    buyer: {
      type: new Schema(
        {
          name: { type: String, required: true, maxlength: STORE_LIMITS.name },
          email: { type: String, required: true },
          state: { type: String, enum: STATE_CODES, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    // The service's code, and what was sold.
    sac: { type: String, required: true },
    description: { type: String, required: true, maxlength: 400 },
    placeOfSupply: { type: String, enum: STATE_CODES, required: true },
    taxable: paise,
    cgst: paise,
    sgst: paise,
    igst: paise,
    total: paise,
    rateBps: paise,
    // A credit note's invoice.
    against: {
      type: new Schema(
        { number: { type: String, required: true }, issuedAt: { type: Date, required: true } },
        { _id: false },
      ),
      default: undefined,
    },
    // The PDF, once the worker has drawn it.
    fileKey: { type: String, maxlength: 500 },
  },
  { versionKey: false },
);

invoiceSchema.index({ number: 1 }, { unique: true });
// One invoice and one credit note an order.
invoiceSchema.index({ orderId: 1, kind: 1 }, { unique: true });
// A buyer's own documents; the accountant's list by month.
invoiceSchema.index({ buyerId: 1, issuedAt: -1 });
invoiceSchema.index({ issuedAt: -1 });

export type InvoiceDoc = InferSchemaType<typeof invoiceSchema>;
export const Invoice: Model<InvoiceDoc> = mongoose.models.Invoice ?? mongoose.model('Invoice', invoiceSchema);
