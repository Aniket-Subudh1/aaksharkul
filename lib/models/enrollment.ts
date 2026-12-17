import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// Nightly snapshot written by M10.
const engagementSchema = new Schema(
  {
    score: { type: Number },
    band: { type: String },
    trend: { type: String, required: true },
    signals: {
      attendance: { type: Number },
      video: { type: Number },
      timeliness: { type: Number },
      practice: { type: Number },
      activity: { type: Number },
    },
    computedAt: { type: Date, required: true },
  },
  { _id: false },
);

const enrollmentSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ['active', 'dropped'], required: true, default: 'active' },
    engagement: { type: engagementSchema },
    // M20 (SMP-08): the first time every published step was done (lib/domain/completion.ts). Never cleared, never set
    // by a person; M21's certificate reads it.
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

tenantScoped(enrollmentSchema);
enrollmentSchema.index({ offeringId: 1, studentId: 1 }, { unique: true });
enrollmentSchema.index({ studentId: 1, status: 1 });
enrollmentSchema.index({ offeringId: 1, status: 1 });

export type EnrollmentDoc = InferSchemaType<typeof enrollmentSchema>;
export const Enrollment: Model<EnrollmentDoc> =
  mongoose.models.Enrollment ?? mongoose.model('Enrollment', enrollmentSchema);
