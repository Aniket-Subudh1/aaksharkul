import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { MODULE_KEYS, WORKSPACE_KINDS } from '@/lib/schemas/modules';
import { JOINING, RESERVED_SLUGS, SLUG_PATTERN, WORKSPACE_LIMITS, WORKSPACE_STATUSES } from '@/lib/schemas/workspace';

// M19 (WSP-02, WSP-09): a customer's own space, platform-wide. Every tenant-owned record names one by `workspaceId`.
const workspaceSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: WORKSPACE_LIMITS.nameMin,
      maxlength: WORKSPACE_LIMITS.nameMax,
    },
    // Its address on the platform (`?w=<slug>`; a sub-address from M25), made from the name (slugFromName).
    slug: {
      type: String,
      required: true,
      minlength: WORKSPACE_LIMITS.slugMin,
      maxlength: WORKSPACE_LIMITS.slugMax,
      match: SLUG_PATTERN,
      validate: { validator: (slug: string) => !RESERVED_SLUGS.has(slug), message: 'This address is reserved.' },
    },
    kind: { type: String, enum: WORKSPACE_KINDS, required: true, default: 'individual' },
    // Set from the kind when the workspace is made (KIND_MODULES); only the superadmin changes it.
    modules: {
      type: [{ type: String, enum: MODULE_KEYS }],
      required: true,
      validate: { validator: (keys: string[]) => keys.includes('core'), message: 'A workspace always has core.' },
    },
    status: { type: String, enum: WORKSPACE_STATUSES, required: true, default: 'active' },
    suspendedReason: { type: String, trim: true, maxlength: WORKSPACE_LIMITS.suspendedReason },
    // T7b (LRN-05): a University adds its students (createWorkspaceFor); the others let anyone in.
    joining: { type: String, enum: JOINING, required: true, default: 'anyone' },
    // T7b (LRN-07): the last number given to a student who had no ID of their own (S001, S002 …).
    lastStudentNo: { type: Number, required: true, default: 0, min: 0 },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    // T9 (WSP-18): passing to someone else, asked for by the superadmin when the owner cannot be reached. The owner may
    // object until `readyAt`; nothing happens by itself then.
    transfer: {
      type: new Schema(
        {
          toUserId: { type: Schema.Types.ObjectId, required: true },
          reason: { type: String, required: true, maxlength: WORKSPACE_LIMITS.suspendedReason },
          askedBy: { type: Schema.Types.ObjectId, required: true },
          askedAt: { type: Date, required: true },
          readyAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // The owner, or the superadmin who made it for a customer.
    createdBy: { type: Schema.Types.ObjectId, required: true },
    // M20 (SMP-11): what its students see of it beside its name: a logo (a `workspace-logo` upload), a colour, and how
    // to reach it. Each part may be missing.
    brand: {
      type: new Schema(
        {
          logoKey: { type: String, maxlength: 500 },
          colour: { type: String, match: /^#[0-9A-F]{6}$/ },
          email: { type: String, maxlength: 254 },
          whatsapp: { type: String, match: /^\+91[6-9]\d{9}$/ },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // M20: the address before the last change, which leads to the new one until then and is nobody else's meanwhile.
    previousSlug: { type: String, default: null },
    previousSlugUntil: { type: Date, default: null },
    // M21 (STO-19, D22): how many students who did not buy here are free, once the superadmin has set it: a number,
    // or null for no limit. Absent, it follows the workspace's kind (`handLimitOf`, lib/domain/store.ts).
    handLimit: { type: Number, min: 0 },
    // M21 (STO-01): the version of the teacher terms the workspace accepted before it first put a thing on sale,
    // and who accepted it. Written only by publishing a page that sells.
    teacherTerms: {
      type: new Schema(
        {
          version: { type: Number, required: true, min: 1 },
          acceptedAt: { type: Date, required: true },
          acceptedBy: { type: Schema.Types.ObjectId, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // M21 (STO-17): while suspended, its students still sign in and learn what they have.
    studentsKeep: { type: Boolean, required: true, default: false },
    // M25 (SIT-01): when its Owner asked for the own-domain add-on, and the last day it is paid for. The superadmin
    // sets the day; the `site` module itself is turned on and off as every module is.
    siteRequestedAt: { type: Date },
    sitePaidUntil: { type: Date },
    // M25 (SIT-03): its own domain while that is connected and the workspace has the add-on (`sitedomains` has the
    // rest): written with the domain's record or with the modules, in one transaction. Every link to the workspace is
    // built from it, and its free address leads to it.
    domain: { type: String, default: null },
  },
  { timestamps: true },
);

workspaceSchema.index({ slug: 1 }, { unique: true });
// The superadmin's list and filters, newest first; the sweeps read the active ones.
workspaceSchema.index({ status: 1, _id: -1 });
workspaceSchema.index({ kind: 1, _id: -1 });
workspaceSchema.index({ ownerId: 1 });
// M20: an old address finds its workspace (a range: the planner never uses a `$type` filter).
workspaceSchema.index(
  { previousSlug: 1 },
  { unique: true, partialFilterExpression: { previousSlug: { $gt: '' } }, name: 'previousSlug_1_set' },
);
workspaceSchema.index({ name: 'text', slug: 'text' });
// M25: the superadmin's list of who asked for the own-domain add-on, and of whose paid day is near or over.
workspaceSchema.index({ siteRequestedAt: 1 }, { sparse: true });
workspaceSchema.index({ sitePaidUntil: 1 }, { sparse: true });

export type WorkspaceDoc = InferSchemaType<typeof workspaceSchema>;
export const Workspace: Model<WorkspaceDoc> = mongoose.models.Workspace ?? mongoose.model('Workspace', workspaceSchema);
