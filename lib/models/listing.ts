import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { ACCESS_KINDS, LISTING_STATUSES, PRICINGS, SALE_ITEMS, STORE_LIMITS } from '@/lib/schemas/store';
import { SLUG_PATTERN } from '@/lib/schemas/workspace';

// STO-16: how long what was bought stays open; an order keeps the access its listing had when it was placed.
export const accessSchema = new Schema(
  {
    kind: { type: String, enum: ACCESS_KINDS, required: true },
    days: { type: Number, min: 1, max: STORE_LIMITS.accessDays },
    // A day in India, YYYY-MM-DD.
    until: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
  },
  { _id: false },
);

// M21 (STO-01, STO-15): one for each course, test or series offered or prepared for sale. A collection of its own:
// `courses` already has the one text index a collection may have, the public pages read one small document that is
// safe to show, and a workspace's suspension is one `updateMany` here. `title` and `coverKey` are copies, kept by the
// actions that change the originals. Money is whole paise.
const listingSchema = new Schema(
  {
    workspaceId: workspaceKey,
    item: { type: String, enum: SALE_ITEMS, required: true, default: 'course' },
    // The course, the test or the series.
    itemId: { type: Schema.Types.ObjectId, required: true },
    // For a course: the course, and the run a purchase enrols into.
    courseId: { type: Schema.Types.ObjectId, default: null },
    offeringId: { type: Schema.Types.ObjectId, default: null },
    access: { type: accessSchema, required: true, default: () => ({ kind: 'always' }) },
    slug: {
      type: String,
      required: true,
      minlength: STORE_LIMITS.slugMin,
      maxlength: STORE_LIMITS.slugMax,
      match: SLUG_PATTERN,
    },
    title: { type: String, required: true, trim: true, maxlength: STORE_LIMITS.title },
    summary: { type: String, trim: true, maxlength: STORE_LIMITS.summary, default: '' },
    pricing: { type: String, enum: PRICINGS, required: true, default: 'paid' },
    // 0 until a price is set, and for a free one.
    price: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: STORE_LIMITS.priceMax,
      validate: { validator: Number.isInteger, message: 'A price is whole paise.' },
    },
    coverKey: { type: String, maxlength: 500 },
    status: { type: String, enum: LISTING_STATUSES, required: true, default: 'draft' },
    // The first publish; sorts "Newest".
    publishedAt: { type: Date },
    // False while the workspace is suspended or has `store` off: its pages are not found.
    workspaceActive: { type: Boolean, required: true, default: true },
    // Changed only by one update pipeline with the review's write (STO-11).
    ratingCount: { type: Number, required: true, default: 0, min: 0 },
    ratingSum: { type: Number, required: true, default: 0, min: 0 },
    ratingAvg: { type: Number, required: true, default: 0, min: 0, max: 5 },
    // The superadmin's takedown; only the superadmin publishes it again.
    removed: {
      type: new Schema(
        {
          reason: { type: String, required: true, maxlength: STORE_LIMITS.reason },
          at: { type: Date, required: true },
          by: { type: Schema.Types.ObjectId, required: true },
          // How it stood before, to put it back as it was.
          was: { type: String, enum: ['draft', 'published'], required: true, default: 'draft' },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  { timestamps: true },
);

tenantScoped(listingSchema);
// One listing for each thing sold; the course page's address.
listingSchema.index({ workspaceId: 1, itemId: 1 }, { unique: true });
listingSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });
// The marketplace, across workspaces: "Newest", and "Highest rated" among those with at least 5 ratings.
// Each ends with the id, so two pages published in the same instant, or rated alike, keep one order from page to page.
listingSchema.index({ status: 1, workspaceActive: 1, publishedAt: -1, _id: -1 });
listingSchema.index(
  { status: 1, workspaceActive: 1, ratingAvg: -1, _id: -1 },
  {
    partialFilterExpression: { ratingCount: { $gte: 5 } },
    name: 'status_1_workspaceActive_1_ratingAvg_-1__id_-1_rated',
  },
);
// The workspace's own page.
listingSchema.index({ workspaceId: 1, status: 1, publishedAt: -1, _id: -1 });
// The marketplace's search.
listingSchema.index(
  { title: 'text', summary: 'text' },
  { weights: { title: 10, summary: 1 }, default_language: 'english' },
);

export type ListingDoc = InferSchemaType<typeof listingSchema>;
export const Listing: Model<ListingDoc> = mongoose.models.Listing ?? mongoose.model('Listing', listingSchema);
