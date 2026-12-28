import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { givenToDefinition } from '@/lib/models/assessment';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { SERIES_LIMITS, SERIES_STATUSES } from '@/lib/schemas/series';

// M20b (TST-07): standalone tests of one workspace on a timetable, given together. A test can be in several series.
// People chosen by name, and from M21 those who buy it, are rows of `testgrants` with `seriesId`.
const testSeriesSchema = new Schema(
  {
    workspaceId: workspaceKey,
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: SERIES_LIMITS.titleMin,
      maxlength: SERIES_LIMITS.titleMax,
    },
    // One line for the students.
    line: { type: String, trim: true, maxlength: SERIES_LIMITS.line, default: '' },
    coverKey: { type: String, default: null },
    // At most SERIES_LIMITS.tests; shown by their dates.
    testIds: { type: [Schema.Types.ObjectId], default: [] },
    givenTo: givenToDefinition,
    status: { type: String, enum: SERIES_STATUSES, required: true, default: 'draft' },
    // How the whole series stands, written only by the `seriesSummary` job (`seriesFigures`); null until a test of it
    // has its results out.
    figures: {
      type: new Schema(
        {
          took: { type: Number, required: true },
          none: { type: Number, required: true },
          averagePct: { type: Number, default: null },
          bestPct: { type: Number, default: null },
          computedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true, collection: 'testseries' },
);

tenantScoped(testSeriesSchema);
// The Series tab, newest first; "may this person take this test through a series?"; the series of a student's groups and batches.
testSeriesSchema.index({ workspaceId: 1, status: 1, _id: -1 });
testSeriesSchema.index({ workspaceId: 1, testIds: 1 });
testSeriesSchema.index({ workspaceId: 1, 'givenTo.groupIds': 1 });
testSeriesSchema.index({ workspaceId: 1, 'givenTo.batchIds': 1 });

export type TestSeriesDoc = InferSchemaType<typeof testSeriesSchema>;
export const TestSeries: Model<TestSeriesDoc> =
  mongoose.models.TestSeries ?? mongoose.model('TestSeries', testSeriesSchema);
