import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// M21 (STO-06): the last number given in a series of invoices or credit notes, `INV/26-27` or `CRN/26-27`.
// Platform-wide. Raised with `$inc` in the transaction that inserts the document, so no number is skipped or given
// twice.
const documentCounterSchema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, required: true, min: 0 } },
  { versionKey: false },
);

export type DocumentCounterDoc = InferSchemaType<typeof documentCounterSchema>;
export const DocumentCounter: Model<DocumentCounterDoc> =
  mongoose.models.DocumentCounter ?? mongoose.model('DocumentCounter', documentCounterSchema, 'documentCounters');
