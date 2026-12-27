import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { COMPLAINT_KINDS, COMPLAINT_STATUSES, REPORT_OUTCOMES, STORE_LIMITS } from '@/lib/schemas/store';

// M21 (STO-13, STO-21): a complaint about a purchase, or a report of a page, from anyone, signed in or not.
// Platform-wide: it is made to the platform, and worked by the superadmin. `resolveBy` is the law's time for its kind
// (`resolveBy`, lib/domain/store.ts). The workspace is named when the order or the page tells it.
const complaintSchema = new Schema(
  {
    // CMP- or RPT- and a random code.
    number: { type: String, required: true },
    kind: { type: String, enum: COMPLAINT_KINDS, required: true },
    name: { type: String, trim: true, maxlength: STORE_LIMITS.name },
    email: { type: String, required: true, lowercase: true, maxlength: 254 },
    orderRef: { type: String, maxlength: 11 },
    // The address reported, and whose picture it is when the report is of a private one.
    page: { type: String, maxlength: 300 },
    whose: { type: String, maxlength: STORE_LIMITS.name },
    text: { type: String, required: true, maxlength: STORE_LIMITS.complaint },
    receivedAt: { type: Date, required: true },
    ackSentAt: { type: Date },
    resolveBy: { type: Date, required: true },
    status: { type: String, enum: COMPLAINT_STATUSES, required: true, default: 'open' },
    // When it was settled: by the reply that resolved it, or by what was done about a report.
    resolvedAt: { type: Date },
    replies: {
      type: [
        new Schema(
          {
            text: { type: String, required: true, maxlength: STORE_LIMITS.complaint },
            at: { type: Date, required: true },
            by: { type: Schema.Types.ObjectId, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
      validate: {
        validator: (replies: unknown[]) => replies.length <= STORE_LIMITS.replies,
        message: 'Too many replies.',
      },
    },
    // What was done about a report.
    done: {
      type: new Schema(
        {
          outcome: { type: String, enum: REPORT_OUTCOMES, required: true },
          reason: { type: String, required: true, maxlength: STORE_LIMITS.reason },
          at: { type: Date, required: true },
          by: { type: Schema.Types.ObjectId, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    workspaceId: { type: Schema.Types.ObjectId },
  },
  { versionKey: false },
);

complaintSchema.index({ number: 1 }, { unique: true });
// The console: what is open, the nearest deadline first.
complaintSchema.index({ status: 1, resolveBy: 1 });
// The console: what was settled, the newest first, and how many this month.
complaintSchema.index({ status: 1, resolvedAt: -1 });
// How many one e-mail has sent today.
complaintSchema.index({ email: 1, receivedAt: -1 });

export type ComplaintDoc = InferSchemaType<typeof complaintSchema>;
export const Complaint: Model<ComplaintDoc> = mongoose.models.Complaint ?? mongoose.model('Complaint', complaintSchema);
