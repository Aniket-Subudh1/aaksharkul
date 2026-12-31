import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { EXPORT_FORMATS, EXPORT_KINDS, EXPORT_LIMITS, EXPORT_STATUSES } from '@/lib/schemas/exports';

// UNI-07: a file somebody asked for, which the worker makes. Only they download it, while they may still see what is in
// it; `apaar` says that it holds the national ids too. It goes after a week, with its object.
const exportFileSchema = new Schema(
  {
    workspaceId: workspaceKey,
    kind: { type: String, enum: EXPORT_KINDS, required: true },
    params: {
      type: new Schema(
        {
          programId: { type: Schema.Types.ObjectId, default: null },
          intakeId: { type: Schema.Types.ObjectId, default: null },
          termId: { type: Schema.Types.ObjectId, default: null },
          offeringId: { type: Schema.Types.ObjectId, default: null },
        },
        { _id: false },
      ),
      required: true,
    },
    format: { type: String, enum: EXPORT_FORMATS, required: true },
    apaar: { type: Boolean, required: true },
    requestedBy: { type: Schema.Types.ObjectId, required: true },
    requestedAt: { type: Date, required: true },
    status: { type: String, enum: EXPORT_STATUSES, required: true, default: 'making' },
    rows: { type: Number, default: null, max: EXPORT_LIMITS.rows },
    key: { type: String, default: null },
    fileName: { type: String, default: null },
    // Why there is no file, in words for whoever asked.
    failure: { type: String, maxlength: 300, default: null },
    madeAt: { type: Date, default: null },
  },
  { versionKey: false },
);

tenantScoped(exportFileSchema);
exportFileSchema.index({ workspaceId: 1, requestedBy: 1, requestedAt: -1 });
// The daily sweep's.
exportFileSchema.index({ workspaceId: 1, requestedAt: 1 });

export type ExportFileDoc = InferSchemaType<typeof exportFileSchema>;
export const ExportFile: Model<ExportFileDoc> =
  mongoose.models.ExportFile ?? mongoose.model('ExportFile', exportFileSchema, 'exportFiles');
