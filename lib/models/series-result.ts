import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M20b (TST-07): one student's standing in one series, written only by the `seriesSummary` job from the tests whose
// results are out (lib/domain/series.ts). Nothing here is entered by a person.
const seriesResultSchema = new Schema({
  workspaceId: workspaceKey,
  seriesId: { type: Schema.Types.ObjectId, required: true },
  studentId: { type: Schema.Types.ObjectId, required: true },
  // Tests with results out; of those, how many the student took.
  released: { type: Number, required: true },
  taken: { type: Number, required: true },
  // Over every released test, one not taken counting 0.
  scored: { type: Number, required: true },
  maxMarks: { type: Number, required: true },
  overallPct: { type: Number, required: true },
  // Over the tests taken; null when none was.
  averagePct: { type: Number, default: null },
  bestPct: { type: Number, default: null },
  averagePercentile: { type: Number, default: null },
  // Percentages of the last SERIES_LIMITS.recent tests taken, oldest first.
  recent: { type: [Number], default: [] },
  // Among those who took at least one; null for someone who took none.
  rank: { type: Number, default: null },
  of: { type: Number, required: true },
  computedAt: { type: Date, required: true },
});

tenantScoped(seriesResultSchema);
seriesResultSchema.index({ seriesId: 1, studentId: 1 }, { unique: true });
// The Results tab, in order of place.
seriesResultSchema.index({ seriesId: 1, rank: 1, _id: 1 });

export type SeriesResultDoc = InferSchemaType<typeof seriesResultSchema>;
export const SeriesResult: Model<SeriesResultDoc> =
  mongoose.models.SeriesResult ?? mongoose.model('SeriesResult', seriesResultSchema);
