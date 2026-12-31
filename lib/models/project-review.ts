import mongoose, { Schema, type FlattenMaps, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M07 decision 2: one review of a project, each member marked on the parts of the class's rules that come from reviews.
// What a student has in such a part is the mean of the reviews that marked it.
const projectReviewSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    projectId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    heldOn: { type: Date, required: true },
    // Its live class (`kind: 'review'`), when it is held in one.
    sessionId: { type: Schema.Types.ObjectId, default: null },
    marks: {
      type: [
        { _id: false, studentId: { type: Schema.Types.ObjectId, required: true }, criteria: { type: Map, of: Number } },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, required: true },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(projectReviewSchema);
projectReviewSchema.index({ projectId: 1, heldOn: 1 });
projectReviewSchema.index({ offeringId: 1 });

// Reads are lean, which returns each `criteria` as a plain object.
export type ProjectReviewDoc = FlattenMaps<InferSchemaType<typeof projectReviewSchema>>;
export const ProjectReview: Model<ProjectReviewDoc> =
  mongoose.models.ProjectReview ?? mongoose.model('ProjectReview', projectReviewSchema, 'projectReviews');
