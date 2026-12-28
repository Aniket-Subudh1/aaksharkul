import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { ENROLMENT_SOURCES } from '@/lib/schemas/store';
import { ENROLMENT_STATUSES } from '@/lib/schemas/structure';

// Nightly snapshot written by M10.
const engagementSchema = new Schema(
  {
    score: { type: Number },
    band: { type: String },
    trend: { type: String, required: true },
    signals: {
      attendance: { type: Number },
      video: { type: Number },
      timeliness: { type: Number },
      practice: { type: Number },
      activity: { type: Number },
    },
    computedAt: { type: Date, required: true },
  },
  { _id: false },
);

const enrollmentSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ENROLMENT_STATUSES, required: true, default: 'active' },
    engagement: { type: engagementSchema },
    // M20 (SMP-08): the first time every published step was done (lib/domain/completion.ts). Never cleared, never set
    // by a person; M21's certificate reads it.
    completedAt: { type: Date, default: null },
    // M21: the order that made it; how the student came in (STO-19: only `checkout` is a sale; none on an enrolment
    // from before M21); and the last moment the course is open to them (STO-16; absent: always).
    orderId: { type: Schema.Types.ObjectId },
    source: { type: String, enum: ENROLMENT_SOURCES },
    accessUntil: { type: Date },
    // When the learner was told that it closes in a week: once for each end.
    accessNoticeAt: { type: Date },
    // M21 (STO-12): the certificate of completion, its code given once and checked at /v/<code>.
    certificate: {
      type: new Schema(
        {
          code: { type: String, required: true },
          issuedAt: { type: Date, required: true },
          fileKey: { type: String, maxlength: 500 },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  { timestamps: true },
);

tenantScoped(enrollmentSchema);
enrollmentSchema.index({ offeringId: 1, studentId: 1 }, { unique: true });
enrollmentSchema.index({ studentId: 1, status: 1 });
// A run's students. M23 (INS-01): counted, and read a page at a time with the latest first, in a run of tens of
// thousands; every query names the workspace, so an index that does too answers a count by itself.
enrollmentSchema.index({ workspaceId: 1, offeringId: 1, status: 1, _id: -1 });
// How many of them finished.
enrollmentSchema.index(
  { workspaceId: 1, offeringId: 1, status: 1, completedAt: 1 },
  {
    partialFilterExpression: { completedAt: { $gt: new Date(0) } },
    name: 'workspaceId_1_offeringId_1_status_1_completedAt_1_set',
  },
);
// Looked up at /v/<code> before the workspace is known: a random code, unique on the platform.
enrollmentSchema.index(
  { 'certificate.code': 1 },
  { unique: true, partialFilterExpression: { 'certificate.code': { $gt: '' } }, name: 'certificate.code_1_set' },
);

// M21 (STO-19): who is in a course of the workspace now, and how they came in, read from the index alone when
// someone is added by hand.
enrollmentSchema.index({ workspaceId: 1, status: 1, studentId: 1, source: 1 });
// M21 (STO-16): the daily notice finds, across workspaces and then in each, the access that ends within a week.
enrollmentSchema.index(
  { accessUntil: 1 },
  { partialFilterExpression: { accessUntil: { $exists: true } }, name: 'accessUntil_1_set' },
);

export type EnrollmentDoc = InferSchemaType<typeof enrollmentSchema>;
export const Enrollment: Model<EnrollmentDoc> =
  mongoose.models.Enrollment ?? mongoose.model('Enrollment', enrollmentSchema);
