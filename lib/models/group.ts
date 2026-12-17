import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { GROUP_LIMITS } from '@/lib/schemas/workspace';

// M20 (SMP-15): a list of a workspace's students to write to and give tests to. It gives no permission and no access
// to a course. Its people carry it in `memberships.groupIds`.
const groupSchema = new Schema(
  {
    workspaceId: workspaceKey,
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: GROUP_LIMITS.nameMin,
      maxlength: GROUP_LIMITS.nameMax,
    },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(groupSchema);
// One name a workspace, whatever its case.
groupSchema.index({ workspaceId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export type GroupDoc = InferSchemaType<typeof groupSchema>;
export const Group: Model<GroupDoc> = mongoose.models.Group ?? mongoose.model('Group', groupSchema);
