import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M14 (ROL-01): a school groups departments; its dean oversees every one of them.
const schoolSchema = new Schema(
  {
    workspaceId: workspaceKey,
    code: { type: String, required: true, uppercase: true, trim: true, maxlength: 10 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    status: { type: String, enum: ['active', 'archived'], required: true, default: 'active' },
  },
  { timestamps: true },
);

tenantScoped(schoolSchema);
schoolSchema.index({ workspaceId: 1, code: 1 }, { unique: true });

export type SchoolDoc = InferSchemaType<typeof schoolSchema>;
export const School: Model<SchoolDoc> = mongoose.models.School ?? mongoose.model('School', schoolSchema);
