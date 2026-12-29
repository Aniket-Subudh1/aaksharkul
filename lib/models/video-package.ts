import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { VIDEO_LADDERS } from '@/lib/schemas/video';

// M22 (VID-01): a video file cut into short pieces in several qualities. It belongs to the file, so lessons that share a
// file share it. Written before any lesson is ready to play and never changed; the pieces themselves are in storage.
const videoPackageSchema = new Schema(
  {
    workspaceId: workspaceKey,
    fileKey: { type: String, required: true },
    ladder: { type: String, enum: VIDEO_LADDERS, required: true },
    // Where its pieces are, beside the original.
    prefix: { type: String, required: true },
    // The lists the video tool wrote, word for word; the links are put in as each is asked for.
    master: { type: String, required: true },
    rungs: {
      type: [
        new Schema({ name: { type: String, required: true }, text: { type: String, required: true } }, { _id: false }),
      ],
      required: true,
    },
    bytes: { type: Number, required: true, min: 1 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

tenantScoped(videoPackageSchema);
videoPackageSchema.index({ workspaceId: 1, fileKey: 1, ladder: 1 }, { unique: true });
// M22b (VID-14): how much they take, added up from the index alone, as the lists make a long record.
videoPackageSchema.index({ workspaceId: 1, bytes: 1 });

export type VideoPackageDoc = InferSchemaType<typeof videoPackageSchema>;
export const VideoPackage: Model<VideoPackageDoc> =
  mongoose.models.VideoPackage ?? mongoose.model('VideoPackage', videoPackageSchema, 'videoPackages');
