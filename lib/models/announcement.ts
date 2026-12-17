import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { MAX_NOTICE_GROUPS } from '@/lib/schemas/workspace';

// M20 (SMP-06, SMP-14): an announcement to a course's students, or with no course a notice of the workspace to
// everyone or to its groups. Never edited (a correction is a new post); Delete hides it and Undo brings it back.
const announcementSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, default: null },
    groupIds: {
      type: [Schema.Types.ObjectId],
      default: [],
      validate: { validator: (ids: unknown[]) => ids.length <= MAX_NOTICE_GROUPS, message: 'Too many groups.' },
    },
    authorId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    // Tiptap JSON checked by `RichTextDoc` (lib/schemas/common.ts), at most 100 KB.
    body: { type: Schema.Types.Mixed, required: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

tenantScoped(announcementSchema);
// A course's posts, or with `offeringId: null` the workspace's notices, newest first, without deleted ones.
announcementSchema.index({ workspaceId: 1, offeringId: 1, deletedAt: 1, createdAt: -1 });

export type AnnouncementDoc = InferSchemaType<typeof announcementSchema>;

export const Announcement: Model<AnnouncementDoc> =
  mongoose.models.Announcement ?? mongoose.model('Announcement', announcementSchema);
