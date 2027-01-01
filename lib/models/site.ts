import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M25 (SIT-04): a workspace's landing page. `draft` is what its editor holds and `published` what its address shows
// while `on`; both are a `SiteConfig` (lib/schemas/sites.ts), checked by it where one is written and where one is read.
const siteSchema = new Schema(
  {
    workspaceId: workspaceKey,
    draft: { type: Schema.Types.Mixed, required: true },
    // Copied from `draft` at Publish site; null until the first.
    published: { type: Schema.Types.Mixed, default: null },
    // From the first Publish site until Take site offline.
    on: { type: Boolean, required: true, default: false },
    publishedAt: { type: Date },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true, minimize: false },
);

// One site a workspace: its editor and its address read by it.
siteSchema.index({ workspaceId: 1 }, { unique: true });
tenantScoped(siteSchema);

export type SiteDoc = InferSchemaType<typeof siteSchema>;
export const Site: Model<SiteDoc> = mongoose.models.Site ?? mongoose.model('Site', siteSchema);
