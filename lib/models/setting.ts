import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { settingsKey } from '@/lib/schemas/settings';

// One document per workspace and key; `value` is checked by the key's schema in lib/schemas/settings.ts. A missing
// document means the defaults.
const settingSchema = new Schema(
  {
    workspaceId: workspaceKey,
    key: { type: String, enum: settingsKey.options, required: true },
    value: { type: Schema.Types.Mixed, required: true },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(settingSchema);
settingSchema.index({ workspaceId: 1, key: 1 }, { unique: true });
export type SettingDoc = InferSchemaType<typeof settingSchema>;
export const Setting: Model<SettingDoc> = mongoose.models.Setting ?? mongoose.model('Setting', settingSchema);
