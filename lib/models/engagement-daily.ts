import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

const engagementDailySchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    day: { type: String, required: true, trim: true, maxlength: 10 },
    videoSec: { type: Number, required: true, default: 0, min: 0 },
    liveSec: { type: Number, required: true, default: 0, min: 0 },
    focusedSec: { type: Number, required: true, default: 0, min: 0 },
    quizAttempts: { type: Number, required: true, default: 0, min: 0 },
    codeRuns: { type: Number, required: true, default: 0, min: 0 },
    submissions: { type: Number, required: true, default: 0, min: 0 },
    onTimeSubmissions: { type: Number, required: true, default: 0, min: 0 },
    lessonsCompleted: { type: Number, required: true, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

tenantScoped(engagementDailySchema);
engagementDailySchema.index({ offeringId: 1, studentId: 1, day: 1 }, { unique: true });
// M23: who learned in a run on a day, counted from the index alone.
engagementDailySchema.index({ workspaceId: 1, offeringId: 1, day: 1, studentId: 1 });
// T9: who learned on a day in a workspace (the daily summary), and one student's days (their streak and year).
engagementDailySchema.index({ workspaceId: 1, day: 1, studentId: 1 });
engagementDailySchema.index({ workspaceId: 1, studentId: 1, day: 1 });
engagementDailySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type EngagementDailyDoc = InferSchemaType<typeof engagementDailySchema>;
export const EngagementDaily: Model<EngagementDailyDoc> =
  mongoose.models.EngagementDaily ?? mongoose.model('EngagementDaily', engagementDailySchema);
