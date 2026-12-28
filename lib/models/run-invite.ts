import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { RUN_INVITE } from '@/lib/schemas/runs';

// M23 (INS-03): one file of students being added to a run. Its rows travel in the jobs, never here; what is kept is how
// far it is, the counts and the first rows that failed, and the whole goes after RUN_INVITE.keepDays.
const runInviteSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    rows: { type: Number, required: true, min: 1, max: RUN_INVITE.rows },
    chunks: { type: Number, required: true, min: 1 },
    // The chunks handled, by number, so one that is run again is counted once.
    done: { type: [Number], default: [] },
    added: { type: Number, required: true, default: 0 },
    already: { type: Number, required: true, default: 0 },
    // Of those added, the ones who had no account.
    invited: { type: Number, required: true, default: 0 },
    failed: { type: Number, required: true, default: 0 },
    // At most RUN_INVITE.failures; `failed` counts them all.
    failures: {
      type: [
        {
          _id: false,
          row: { type: Number, required: true },
          person: { type: String, required: true, maxlength: 254 },
          reason: { type: String, required: true, maxlength: 200 },
        },
      ],
      default: [],
    },
    finishedAt: { type: Date, default: null },
    by: { type: Schema.Types.ObjectId, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

tenantScoped(runInviteSchema);
// The People page's latest.
runInviteSchema.index({ offeringId: 1, _id: -1 });
runInviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RunInviteDoc = InferSchemaType<typeof runInviteSchema>;
export const RunInvite: Model<RunInviteDoc> = mongoose.models.RunInvite ?? mongoose.model('RunInvite', runInviteSchema);
