import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';

// Who may take a standalone test (M04b, TP-01) or a test series (M20b, TST-07) by name: one row a person and a thing,
// so a series bought by 50,000 people is never one large document. Exactly one of `assessmentId` and `seriesId` is
// set. `linkId` is the link they came through; `by` is the member of staff who chose them by name.
const testGrantSchema = new Schema({
  workspaceId: workspaceKey,
  assessmentId: { type: Schema.Types.ObjectId, default: null },
  seriesId: { type: Schema.Types.ObjectId, default: null },
  userId: { type: Schema.Types.ObjectId, required: true },
  linkId: { type: Schema.Types.ObjectId, default: null },
  by: { type: Schema.Types.ObjectId, default: null },
  grantedAt: { type: Date, required: true },
  // M21 (STO-15, STO-16): the order that bought it, and the last moment it is open (absent: always).
  orderId: { type: Schema.Types.ObjectId },
  accessUntil: { type: Date },
});

tenantScoped(testGrantSchema);
// One grant a person for each test, and for each series. Each filter is a range, which the planner can match to an
// equality (M19b; scripts/sync-indexes.ts has the old name).
testGrantSchema.index(
  { assessmentId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { assessmentId: { $gt: NO_ID } }, name: 'assessmentId_1_userId_1_set' },
);
testGrantSchema.index(
  { seriesId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { seriesId: { $gt: NO_ID } }, name: 'seriesId_1_userId_1_set' },
);
// "My tests", newest first.
testGrantSchema.index({ userId: 1, grantedAt: -1 });

export type TestGrantDoc = InferSchemaType<typeof testGrantSchema>;
export const TestGrant: Model<TestGrantDoc> = mongoose.models.TestGrant ?? mongoose.model('TestGrant', testGrantSchema);
