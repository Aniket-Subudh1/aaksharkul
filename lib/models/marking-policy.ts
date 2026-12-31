import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M24 (UNI-09): one of the ways a university marks, and whom it is for. A class keeps its own copy (`offerings.policy`)
// from the day it is made, so a change here reaches no class that exists until someone gives it to them.
const markingPolicySchema = new Schema(
  {
    workspaceId: workspaceKey,
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // The batches that began in this year or later; null: all of them. No programme or course named: every one.
    fromYear: { type: Number, min: 2000, max: 2100, default: null },
    programIds: { type: [Schema.Types.ObjectId], default: [] },
    courseIds: { type: [Schema.Types.ObjectId], default: [] },
    // `KeptRules` in lib/schemas/marking.ts, which every read checks it by.
    rules: { type: Schema.Types.Mixed, required: true },
    // One more with every change to the rules, so that a class's copy says which of them it has.
    version: { type: Number, required: true, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(markingPolicySchema);
markingPolicySchema.index({ workspaceId: 1, name: 1 }, { unique: true });

export type MarkingPolicyDoc = InferSchemaType<typeof markingPolicySchema>;
export const MarkingPolicy: Model<MarkingPolicyDoc> =
  mongoose.models.MarkingPolicy ?? mongoose.model('MarkingPolicy', markingPolicySchema, 'markingPolicies');
