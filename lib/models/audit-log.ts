import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// Append-only: never updated or deleted by application code. Platform-wide (M19): an entry names the workspace it
// happened in, or none for something that belongs to the account itself (a password set, a GitHub account linked).
// The activity log reads one workspace's entries (lib/data/audit.ts).
const auditLogSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, default: null },
    at: { type: Date, required: true },
    actorId: { type: Schema.Types.ObjectId, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: Schema.Types.ObjectId, required: true },
    offeringId: { type: Schema.Types.ObjectId },
    reason: { type: String },
    // T9 (WSP-10): the row that opened the superadmin's visit, on every row written during it.
    entryId: { type: Schema.Types.ObjectId },
    // Done by the platform's support, from inside or from the console: the workspace sees that, not whose account it was.
    support: { type: Boolean },
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
  },
  { versionKey: false },
);

auditLogSchema.index({ workspaceId: 1, entity: 1, entityId: 1, at: -1 });
auditLogSchema.index({ workspaceId: 1, at: -1 });
auditLogSchema.index({ workspaceId: 1, entity: 1, at: -1 });
auditLogSchema.index({ offeringId: 1, at: -1 });
auditLogSchema.index({ workspaceId: 1, actorId: 1, at: -1 });

export type AuditLogDoc = InferSchemaType<typeof auditLogSchema>;
export const AuditLog: Model<AuditLogDoc> = mongoose.models.AuditLog ?? mongoose.model('AuditLog', auditLogSchema);
