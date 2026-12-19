import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { itemDefinition } from '@/lib/models/assessment';

// A question in a bank (M04b, TP-05): a catalogue course's, shared by every offering of it in any term; one member
// of staff's, for their standalone tests; or the workspace's shared bank (M20b, TST-03). Exactly one of `courseId`,
// `ownerId` and `shared: true` is set. A paper keeps what it draws (lib/models/paper.ts).
const bankItemSchema = new Schema(
  {
    workspaceId: workspaceKey,
    courseId: { type: Schema.Types.ObjectId, default: null },
    ownerId: { type: Schema.Types.ObjectId, default: null },
    shared: { type: Boolean, required: true, default: false },
    ...itemDefinition,
    // TP-10: written by the AI and not yet reviewed. Saving it in its dialog or "Approve all" accepts it; until then no
    // paper draws it and "From the bank" does not offer it.
    aiDraft: { type: Boolean, default: false },
    // How many attempts' papers drew it (the bank's "Used" column).
    usedCount: { type: Number, required: true, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true, collection: 'questionBank' },
);

// The bank page, newest first; and a draw's candidates by type and level (bounded by BANK_LIMITS.perBank).
tenantScoped(bankItemSchema);
// M19b: each partial filter is a range, never `$type`, which the planner cannot match to an equality
// (scripts/sync-indexes.ts has the old names).
bankItemSchema.index(
  { courseId: 1, createdAt: -1 },
  { partialFilterExpression: { courseId: { $gt: NO_ID } }, name: 'courseId_1_createdAt_-1_set' },
);
bankItemSchema.index(
  { ownerId: 1, createdAt: -1 },
  { partialFilterExpression: { ownerId: { $gt: NO_ID } }, name: 'ownerId_1_createdAt_-1_set' },
);
bankItemSchema.index({ courseId: 1, type: 1, difficulty: 1 });
bankItemSchema.index({ ownerId: 1, type: 1, difficulty: 1 });
// M20b: the workspace's shared bank, newest first.
bankItemSchema.index({ workspaceId: 1, shared: 1, createdAt: -1 }, { partialFilterExpression: { shared: true } });

export type BankItemDoc = InferSchemaType<typeof bankItemSchema>;
export const BankItem: Model<BankItemDoc> = mongoose.models.BankItem ?? mongoose.model('BankItem', bankItemSchema);
