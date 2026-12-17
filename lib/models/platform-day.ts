import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// M19 T9 (the new look): the platform's day, platform-wide, added up from the workspaces' by the `platformDay` job, so
// the superadmin's console reads a year as 365 rows. Today's row also holds the members of each kind of workspace.
const platformDaySchema = new Schema(
  {
    // IST, YYYY-MM-DD.
    _id: { type: String, required: true },
    learners: { type: Number, required: true, min: 0 },
    // Workspaces where someone learned that day.
    workspaces: { type: Number, required: true, min: 0 },
    members: {
      type: new Schema({ individual: Number, institute: Number, university: Number }, { _id: false }),
      default: undefined,
    },
  },
  { versionKey: false },
);

export type PlatformDayDoc = InferSchemaType<typeof platformDaySchema>;
export const PlatformDay: Model<PlatformDayDoc> =
  mongoose.models.PlatformDay ?? mongoose.model('PlatformDay', platformDaySchema, 'platformDays');
