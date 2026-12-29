import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M22b (VID-12, VID-13): a lesson's video file in storage, known from its first part on, so that none is there without a
// record of whose it is and whether it is used. Which parts have come is asked of the store and never kept here.
const uploadSchema = new Schema({
  workspaceId: workspaceKey,
  key: { type: String, required: true },
  offeringId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  // Tells a file chosen again from another (`StartVideo`).
  mark: { type: String, required: true },
  fileName: { type: String, required: true, maxlength: 120 },
  contentType: { type: String, required: true },
  size: { type: Number, required: true, min: 1 },
  // The store's own name for it while its parts come; none once they are joined.
  uploadId: { type: String, default: null },
  // The store lets the parts of an unfinished file go a week after this.
  startedAt: { type: Date, required: true },
  // When the store had all of it: only then can a lesson take it.
  wholeAt: { type: Date, default: null },
  // When a lesson last took it. The daily sweep leaves every file that one did.
  takenAt: { type: Date, default: null },
});

tenantScoped(uploadSchema);
uploadSchema.index({ workspaceId: 1, key: 1 }, { unique: true });
// The same file from the same person into the same course is one upload; also their unfinished ones in a course.
uploadSchema.index({ workspaceId: 1, offeringId: 1, userId: 1, mark: 1 }, { unique: true });
// The daily sweep: what no lesson took, oldest first.
uploadSchema.index({ workspaceId: 1, takenAt: 1, startedAt: 1 });
// How much they take (VID-14), added up from the index alone.
uploadSchema.index({ workspaceId: 1, wholeAt: 1, size: 1 });

export type UploadDoc = InferSchemaType<typeof uploadSchema>;
export const Upload: Model<UploadDoc> = mongoose.models.Upload ?? mongoose.model('Upload', uploadSchema, 'uploads');
