import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { itemDefinition } from '@/lib/models/assessment';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M20b (TST-05): what a test asked, kept once. An attempt names the papers it was given (`submissions.paper`) instead
// of holding a copy of every question. A document is never changed: a test whose questions change before anyone
// starts gets another. It holds answer keys and hidden test cases, so it is read on the server only.
const paperSchema = new Schema(
  {
    workspaceId: workspaceKey,
    assessmentId: { type: Schema.Types.ObjectId, required: true },
    // Set when this is one question drawn from a bank; null for the test's own questions together.
    bankItemId: { type: Schema.Types.ObjectId, default: null },
    // SHA-256 of the questions as stored.
    hash: { type: String, required: true },
    // Each with its `_id`: the test's question's, or the bank question's.
    items: {
      type: [new Schema({ ...itemDefinition, sectionId: { type: Schema.Types.ObjectId, default: null } })],
      required: true,
    },
  },
  // Named here: Mongoose leaves "paper" without its plural.
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'papers' },
);

tenantScoped(paperSchema);
// Two students starting at once make one document.
paperSchema.index({ assessmentId: 1, bankItemId: 1, hash: 1 }, { unique: true });

export type PaperDoc = InferSchemaType<typeof paperSchema>;
export const Paper: Model<PaperDoc> = mongoose.models.Paper ?? mongoose.model('Paper', paperSchema);
