import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { PERMISSION_KEYS, PRESET_KEYS } from '@/lib/schemas/permissions';
import { WORKSPACE_LIMITS } from '@/lib/schemas/workspace';

// M19 (WSP-05): a named set of permissions in one workspace. A preset (`preset` set) takes its permissions from
// PRESETS in code, so it follows the code; a custom role keeps its own list and records the preset it was copied
// from. A workspace has one of each preset of its kind and at most 20 custom roles.
const roleSchema = new Schema(
  {
    workspaceId: workspaceKey,
    preset: { type: String, enum: PRESET_KEYS },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: WORKSPACE_LIMITS.roleNameMin,
      maxlength: WORKSPACE_LIMITS.roleNameMax,
    },
    // Who it is for, in one line.
    description: { type: String, required: true, trim: true, maxlength: WORKSPACE_LIMITS.roleLine },
    permissions: { type: [{ type: String, enum: PERMISSION_KEYS }], default: [] },
    basedOn: { type: String, enum: PRESET_KEYS },
    createdBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

// Names are unique in a workspace whatever their case: "Accounts" and "accounts" are one role.
tenantScoped(roleSchema);
roleSchema.index({ workspaceId: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
// M19b: a range, never `$type`, which the planner cannot match to an equality (scripts/sync-indexes.ts has the old name).
roleSchema.index(
  { workspaceId: 1, preset: 1 },
  { unique: true, partialFilterExpression: { preset: { $gt: '' } }, name: 'workspaceId_1_preset_1_set' },
);

export type RoleDoc = InferSchemaType<typeof roleSchema>;
export const Role: Model<RoleDoc> = mongoose.models.Role ?? mongoose.model('Role', roleSchema);
