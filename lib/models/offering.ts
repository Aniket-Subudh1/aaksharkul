import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { creditsSchema } from '@/lib/models/course';
import { CATEGORIES, OFFERING_STATUSES, PROJECT_MODES, SESSION_KINDS } from '@/lib/schemas/structure';

const moduleSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  order: { type: Number, required: true },
  // One line under the module's title in the builder and the student's Lessons tab (M03b).
  summary: { type: String, trim: true, maxlength: 300 },
});

// Rows keep their ids across edits and stay sorted by (date, _id) (M03b); `kind` replaces the "Practice: " prefix.
const calendarSchema = new Schema({
  date: { type: Date, required: true },
  topic: { type: String, required: true, trim: true, maxlength: 200 },
  coIds: { type: [Schema.Types.ObjectId], default: [] },
  kind: { type: String, enum: SESSION_KINDS, default: null },
});

const planSchema = new Schema(
  {
    doc: { type: Schema.Types.Mixed },
    version: { type: Number, required: true, default: 0 },
    publishedAt: { type: Date },
    publishedBy: { type: Schema.Types.ObjectId },
    // The last save of the plan text or a session: after publishedAt, the page offers to publish a new version.
    changedAt: { type: Date },
  },
  { _id: false },
);

// M24 (UNI-09): the marking policy a class with credits is marked by, as it was when the class got it.
const policySchema = new Schema(
  {
    // Null: made from what the workspace had before it had policies.
    policyId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, required: true },
    version: { type: Number, required: true },
    rules: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

const offeringSchema = new Schema(
  {
    workspaceId: workspaceKey,
    courseId: { type: Schema.Types.ObjectId, required: true },
    // M20: the university chain, set only with the academic structure on; `createOfferings` still asks for it.
    termId: { type: Schema.Types.ObjectId, default: null },
    intakeId: { type: Schema.Types.ObjectId, default: null },
    // null = the whole batch; stored explicitly so the unique index treats it as one value.
    section: { type: String, trim: true, maxlength: 10, default: null },
    // M24 (UNI-10): its students choose this course, so they are added by hand and their section puts nobody here.
    elective: { type: Boolean, default: false },
    // denorm from the batch's programme (A-56).
    programId: { type: Schema.Types.ObjectId, default: null },
    departmentId: { type: Schema.Types.ObjectId, default: null },
    // `ugc` for a credit course, `skill` for a non-credit one (A-55), from the credits copied below.
    category: { type: String, enum: CATEGORIES, required: true },
    title: { type: String, required: true, trim: true },
    // M23 (INS-01): the first and the last day of a batch, each as that day's midnight in India (istDateToDate). The
    // last day still runs; without one it does not end. A run from before batches has neither.
    startsOn: { type: Date, default: null },
    endsOn: { type: Date, default: null },
    // M23 (INS-06): the last day (YYYY-MM-DD, in India) its morning e-mail was asked for, so it goes once a day.
    remindedOn: { type: String, default: null },
    facultyIds: { type: [Schema.Types.ObjectId], required: true },
    // M14 (ROL-04): teaching assistants, at most MAX_ASSISTANTS faculty accounts (SetOfferingAssistants).
    assistantIds: { type: [Schema.Types.ObjectId], default: [] },
    // Copies made when the offering is created: the course's T-P-Pj and the evaluation policy (null for a
    // non-credit course). Later edits to either leave this offering's marks alone.
    credits: { type: creditsSchema, required: true },
    evaluation: { type: Schema.Types.Mixed, default: null },
    policy: { type: policySchema, default: null },
    projectMode: { type: String, enum: PROJECT_MODES, default: null },
    modules: { type: [moduleSchema], default: [] },
    plan: { type: planSchema, default: () => ({ version: 0 }) },
    calendar: { type: [calendarSchema], default: [] },
    status: { type: String, enum: OFFERING_STATUSES, required: true, default: 'draft' },
    // The class's cover picture (offering-cover), on its course card and classroom header; else a tone from the code.
    coverKey: { type: String },
    lockedAt: { type: Date },
    lockedBy: { type: Schema.Types.ObjectId },
    lastPushedAt: { type: Date },
    // M20 (SMP-05): the join link, 18 random bytes as base64url; a new one stops the old at once.
    joinToken: { type: String, default: null },
    joinOpen: { type: Boolean, default: false },
  },
  { timestamps: true },
);

tenantScoped(offeringSchema);
// Two classes of a course in the same term, batch and section are refused; a course without the structure has runs
// that name no term (and M23's batches). Until M24's second part, the release before may come back, and its classes name
// their batch by the old name alone: they are not all of no batch. A range, as on `courses`.
offeringSchema.index(
  { courseId: 1, termId: 1, intakeId: 1, section: 1 },
  {
    unique: true,
    partialFilterExpression: { termId: { $gt: NO_ID }, intakeId: { $gt: NO_ID } },
    name: 'courseId_1_termId_1_intakeId_1_section_1_both_set',
  },
);
// The join page finds the run, and so its workspace, from the token alone, as a test link's.
offeringSchema.index(
  { joinToken: 1 },
  { unique: true, partialFilterExpression: { joinToken: { $gt: '' } }, name: 'joinToken_1_set' },
);
// M23: a course's batches, and the workspace's, the latest to start first.
offeringSchema.index({ courseId: 1, startsOn: -1, _id: -1 });
offeringSchema.index({ workspaceId: 1, startsOn: -1, _id: -1 });
offeringSchema.index({ facultyIds: 1, status: 1 });
// A teaching assistant's courses (M14).
offeringSchema.index({ assistantIds: 1, status: 1 });
offeringSchema.index({ departmentId: 1, termId: 1 });
offeringSchema.index({ intakeId: 1, termId: 1 });
// A term's classes, by course code (M24).
offeringSchema.index({ workspaceId: 1, termId: 1, title: 1, _id: 1 });
offeringSchema.index({ status: 1, _id: -1 });
// The search box of Classes: the title carries the course code and title, term, batch and section (17 Oct 2026).
offeringSchema.index({ workspaceId: 1, title: 'text' });

export type OfferingDoc = InferSchemaType<typeof offeringSchema>;
export const Offering: Model<OfferingDoc> = mongoose.models.Offering ?? mongoose.model('Offering', offeringSchema);
