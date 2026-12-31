import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// One import or export run (M07, M08). M08's `marks_lock` (locking several offerings) and `grade_sheets` (a batch's
// grade sheets) are runs of the same shape, kept per batch and term. So are M24's: a term's classes made
// (`classes_make`), taken away (`classes_remove`) or given a marking policy (`policy_give`, of `policyId`), and the
// students who could not change classes with their section (`classes_seat`, kept only when there are some).
const syncRunSchema = new Schema(
  {
    workspaceId: workspaceKey,
    kind: {
      type: String,
      enum: [
        'exam_pull_csv',
        'exam_push_csv',
        'exam_pull_api',
        'exam_push_api',
        'github',
        'marks_lock',
        'grade_sheets',
        'classes_make',
        'classes_remove',
        'classes_seat',
        'policy_give',
      ],
      required: true,
    },
    offeringId: { type: Schema.Types.ObjectId, default: null },
    termId: { type: Schema.Types.ObjectId, default: null },
    intakeId: { type: Schema.Types.ObjectId, default: null },
    projectId: { type: Schema.Types.ObjectId, default: null },
    policyId: { type: Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ['running', 'succeeded', 'partial', 'failed'], required: true, default: 'running' },
    actorId: { type: Schema.Types.ObjectId, default: null },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    // `rows` is null while the number of rows is not known yet.
    stats: {
      type: new Schema(
        {
          rows: { type: Number, default: null },
          applied: { type: Number, required: true, default: 0 },
          skipped: { type: Number, required: true, default: 0 },
          failed: { type: Number, required: true, default: 0 },
        },
        { _id: false },
      ),
      required: true,
      default: () => ({}),
    },
    // At most 500; `errors` is a name Mongoose keeps for validation errors.
    failures: {
      type: [
        new Schema(
          {
            row: { type: Number, default: null },
            key: { type: String, default: null },
            message: { type: String, required: true, maxlength: 500 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

tenantScoped(syncRunSchema);
syncRunSchema.index({ kind: 1, startedAt: -1 });
syncRunSchema.index({ offeringId: 1, startedAt: -1 });
syncRunSchema.index({ intakeId: 1, termId: 1, startedAt: -1 });

export type SyncRunDoc = InferSchemaType<typeof syncRunSchema>;
export const SyncRun: Model<SyncRunDoc> = mongoose.models.SyncRun ?? mongoose.model('SyncRun', syncRunSchema);
