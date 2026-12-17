import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { TEST_FILE_KINDS, TEST_FILE_STATUSES } from '@/lib/schemas/assessment';

// M04b (TP-12): a PDF or Excel file the worker made from a test's results — the staff's Excel export and
// reports PDF (one of each per test, `submissionId` null) or a taker's scorecard and certificate (one of each per
// counted attempt). Asking again makes it anew under a new key; the old object is deleted once the new one is up.
const testFileSchema = new Schema(
  {
    workspaceId: workspaceKey,
    assessmentId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: TEST_FILE_KINDS, required: true },
    submissionId: { type: Schema.Types.ObjectId, default: null },
    requestedBy: { type: Schema.Types.ObjectId, required: true },
    // The job reads the results after this moment, so a file is current when nothing changed since (A-151).
    requestedAt: { type: Date, required: true },
    status: { type: String, enum: TEST_FILE_STATUSES, required: true },
    key: { type: String, default: null },
    fileName: { type: String, default: null },
    madeAt: { type: Date, default: null },
  },
  { versionKey: false },
);

tenantScoped(testFileSchema);
testFileSchema.index({ assessmentId: 1, kind: 1, submissionId: 1 }, { unique: true });
// /api/files finds a file by its key. M19b: a range, never `$type`, which the planner cannot match to an equality
// (scripts/sync-indexes.ts has the old name).
testFileSchema.index({ key: 1 }, { partialFilterExpression: { key: { $gt: '' } }, name: 'key_1_set' });

export type TestFileDoc = InferSchemaType<typeof testFileSchema>;
export const TestFile: Model<TestFileDoc> =
  mongoose.models.TestFile ?? mongoose.model('TestFile', testFileSchema, 'testFiles');
