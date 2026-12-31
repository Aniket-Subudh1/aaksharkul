import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { OUTCOME_CODE } from '@/lib/schemas/outcomes';

// M09: a credit offering's latest attainment, written whole by `recomputeAttainment`, never edited by
// hand. It keeps the settings and the CO–PO map it used, so its values always read against the grid they came from
// (A-181). The programme report reads these and stores nothing (M09 decision 4).
const attainmentSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    courseId: { type: Schema.Types.ObjectId, required: true },
    programId: { type: Schema.Types.ObjectId, required: true },
    intakeId: { type: Schema.Types.ObjectId, required: true },
    termId: { type: Schema.Types.ObjectId, required: true },
    config: {
      type: new Schema(
        {
          targetPct: { type: Number, required: true },
          level3Pct: { type: Number, required: true },
          level2Pct: { type: Number, required: true },
          level1Pct: { type: Number, required: true },
          cieWeight: { type: Number, required: true },
          seeWeight: { type: Number, required: true },
          defaultTargetLevel: { type: Number, required: true },
          directPct: { type: Number, required: true, default: 80 },
        },
        { _id: false },
      ),
      required: true,
    },
    cos: {
      type: [
        {
          _id: false,
          coId: { type: Schema.Types.ObjectId, required: true },
          code: { type: String, required: true },
          statement: { type: String, required: true },
          // Null when no question of a published assessment carried the CO.
          cie: {
            type: new Schema(
              {
                assessed: { type: Number, required: true },
                attained: { type: Number, required: true },
                pct: { type: Number, required: true },
                level: { type: Number, required: true },
              },
              { _id: false },
            ),
            default: null,
          },
          value: { type: Number, default: null },
          met: { type: Boolean, default: null },
          // What the class said of it in its survey, 0 to 3.
          indirect: { type: Number, default: null },
        },
      ],
      default: [],
    },
    // The course's one SEE; null without any end-sem row.
    see: {
      type: new Schema(
        {
          considered: { type: Number, required: true },
          attained: { type: Number, required: true },
          pct: { type: Number, required: true },
          level: { type: Number, required: true },
          withoutMarks: { type: Number, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    cells: {
      type: [
        {
          _id: false,
          coId: { type: Schema.Types.ObjectId, required: true },
          outcome: { type: String, match: OUTCOME_CODE, required: true },
          level: { type: Number, enum: [1, 2, 3], required: true },
        },
      ],
      default: [],
    },
    outcomes: {
      type: [
        {
          _id: false,
          code: { type: String, match: OUTCOME_CODE, required: true },
          // By the marks (direct), and by the class's survey (indirect).
          value: { type: Number, default: null },
          indirect: { type: Number, default: null },
        },
      ],
      default: [],
    },
    // The class's survey, once it is over; null without one.
    survey: {
      type: new Schema(
        {
          responses: { type: Number, required: true },
          enrolled: { type: Number, required: true },
          closedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    warnings: { type: [String], default: [] },
    computedAt: { type: Date, required: true },
    // Who pressed "Work it out again"; null when a change queued it.
    computedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { versionKey: false },
);

tenantScoped(attainmentSchema);
attainmentSchema.index({ offeringId: 1 }, { unique: true });

export type AttainmentDoc = InferSchemaType<typeof attainmentSchema>;
export const Attainment: Model<AttainmentDoc> =
  mongoose.models.Attainment ?? mongoose.model('Attainment', attainmentSchema, 'attainments');
