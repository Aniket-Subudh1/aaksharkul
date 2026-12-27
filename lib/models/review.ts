import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { REVIEW_REPORTS, REVIEW_STATUSES, STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-11): one rating and review a buyer and thing bought. `held` waits for a person (it carries a link, an
// e-mail address or a number); `hidden` is the superadmin's, or a refund's. Only a published one counts in the
// listing's rating.
const reviewSchema = new Schema(
  {
    workspaceId: workspaceKey,
    listingId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    orderId: { type: Schema.Types.ObjectId, required: true },
    // The reviewer's name when it was posted.
    name: { type: String, required: true, maxlength: STORE_LIMITS.name },
    rating: { type: Number, required: true, min: 1, max: 5 },
    text: { type: String, trim: true, maxlength: STORE_LIMITS.review, default: '' },
    status: { type: String, enum: REVIEW_STATUSES, required: true, default: 'published' },
    reports: { type: Number, required: true, default: 0, min: 0 },
    // Why it was reported, and what the reporter added: the last five, kept with `$slice`.
    reportReasons: {
      type: [
        new Schema(
          {
            reason: { type: String, enum: REVIEW_REPORTS, required: true },
            details: { type: String, trim: true, maxlength: STORE_LIMITS.note, default: '' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    hidden: {
      type: new Schema(
        {
          reason: { type: String, required: true, maxlength: STORE_LIMITS.note },
          at: { type: Date, required: true },
          by: { type: Schema.Types.ObjectId },
        },
        { _id: false },
      ),
      default: undefined,
    },
    postedAt: { type: Date, required: true },
    editedAt: { type: Date },
  },
  { versionKey: false },
);

tenantScoped(reviewSchema);
reviewSchema.index({ workspaceId: 1, listingId: 1, userId: 1 }, { unique: true });
// The course page, newest first.
reviewSchema.index({ workspaceId: 1, listingId: 1, status: 1, postedAt: -1 });
// The console's held and reported reviews, across workspaces: the most reported first, then the newest.
reviewSchema.index({ status: 1, reports: -1, _id: -1 });

export type ReviewDoc = InferSchemaType<typeof reviewSchema>;
export const Review: Model<ReviewDoc> = mongoose.models.Review ?? mongoose.model('Review', reviewSchema);
