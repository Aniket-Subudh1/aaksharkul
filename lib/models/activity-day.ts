import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { WORKSPACE_KINDS } from '@/lib/schemas/modules';

// M19 T9 (the new look): how many people learned in a workspace on a day, worked out by the `activityDay` job from the
// day's engagement rows, so a chart of a year reads 365 small rows. Today's row is refreshed every half hour and also
// holds the members and the kind, which the console adds up.
const activityDaySchema = new Schema(
  {
    workspaceId: workspaceKey,
    // IST, YYYY-MM-DD.
    day: { type: String, required: true, maxlength: 10 },
    learners: { type: Number, required: true, min: 0 },
    members: { type: Number, min: 0 },
    kind: { type: String, enum: WORKSPACE_KINDS },
  },
  { versionKey: false },
);

tenantScoped(activityDaySchema);
activityDaySchema.index({ workspaceId: 1, day: 1 }, { unique: true });
// The platform's day, over every workspace.
activityDaySchema.index({ day: 1 });

export type ActivityDayDoc = InferSchemaType<typeof activityDaySchema>;
export const ActivityDay: Model<ActivityDayDoc> =
  mongoose.models.ActivityDay ?? mongoose.model('ActivityDay', activityDaySchema, 'activityDays');
