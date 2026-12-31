import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { COMPONENTS } from '@/lib/schemas/exams';
import { TRENDS } from '@/lib/schemas/marks';

// M06: one active student's internal marks in a credit offering, as `recomputeInternalMarks` last worked them
// out. Written whole for the class at once; never edited by hand. Values are unrounded.
const internalMarkSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    // The parts of the class's marking rules in order; `count` is the tests, the classes held or the marks behind one. A
    // class locked before M24 names no component, and has those of its theory alone.
    parts: {
      type: [
        {
          _id: false,
          component: { type: String, enum: COMPONENTS },
          key: { type: String, maxlength: 24, required: true },
          marks: { type: Number, default: null },
          max: { type: Number, required: true },
          count: { type: Number, required: true, min: 0 },
        },
      ],
      default: [],
    },
    attendancePct: { type: Number, default: null },
    // Each component's internal marks; a component the course lacks is absent, one still incomplete is null.
    components: {
      type: new Schema({ theory: Number, practice: Number, project: Number }, { _id: false }),
      required: true,
    },
    internalPct: { type: Number, default: null },
    complete: { type: Boolean, required: true },
    trend: { type: String, enum: TRENDS, required: true },
    slope: { type: Number, default: null },
    // The last `ceTrend.window` published percentages, oldest first.
    points: { type: [Number], default: [] },
    computedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

tenantScoped(internalMarkSchema);
internalMarkSchema.index({ offeringId: 1, studentId: 1 }, { unique: true });

export type InternalMarkDoc = InferSchemaType<typeof internalMarkSchema>;
export const InternalMark: Model<InternalMarkDoc> =
  mongoose.models.InternalMark ?? mongoose.model('InternalMark', internalMarkSchema, 'internalMarks');
