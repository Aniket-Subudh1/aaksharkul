import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { platformKey, STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-13): the platform's own settings for selling, one document a key; `value` is checked by the key's schema
// (`PLATFORM_SETTINGS`, lib/schemas/store.ts), and a missing document is that schema's empty value. Platform-wide:
// `settings` belongs to a workspace. They belong to no workspace's activity log, so each keeps its own last changes.
const platformSettingSchema = new Schema(
  {
    _id: { type: String, enum: platformKey.options, required: true },
    value: { type: Schema.Types.Mixed, required: true },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
    updatedAt: { type: Date, required: true },
    history: {
      type: [
        new Schema(
          {
            by: { type: Schema.Types.ObjectId, required: true },
            at: { type: Date, required: true },
            before: { type: Schema.Types.Mixed },
            after: { type: Schema.Types.Mixed },
          },
          { _id: false },
        ),
      ],
      default: [],
      validate: {
        validator: (changes: unknown[]) => changes.length <= STORE_LIMITS.history,
        message: 'Too many changes kept.',
      },
    },
  },
  { versionKey: false },
);

export type PlatformSettingDoc = InferSchemaType<typeof platformSettingSchema>;
export const PlatformSetting: Model<PlatformSettingDoc> =
  mongoose.models.PlatformSetting ?? mongoose.model('PlatformSetting', platformSettingSchema, 'platformSettings');
