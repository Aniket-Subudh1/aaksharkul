import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { OUTCOME_CODE } from '@/lib/schemas/outcomes';
import { BLOOM_LEVELS, CATALOG_LIMITS, SESSION_KINDS } from '@/lib/schemas/structure';

const creditPart = { type: Number, required: true, min: 0, max: 30 };
// T-P-Pj: theory, practice and project credits. Offerings keep a copy made when they are created.
export const creditsSchema = new Schema(
  { theory: creditPart, practice: creditPart, project: creditPart },
  { _id: false },
);

const coSchema = new Schema({
  code: { type: String, required: true, trim: true, maxlength: 10 },
  statement: { type: String, required: true, trim: true, maxlength: CATALOG_LIMITS.coStatement },
  bloomLevels: { type: [{ type: String, enum: BLOOM_LEVELS }], default: [] },
});

const coMapSchema = new Schema(
  {
    coId: { type: Schema.Types.ObjectId, required: true },
    outcome: { type: String, match: OUTCOME_CODE, required: true },
    level: { type: Number, enum: [1, 2, 3], required: true },
  },
  { _id: false },
);

const moduleSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: CATALOG_LIMITS.moduleTitle },
  // As the syllabus writes it: "6" or "4+0+2" (theory + practice + project hours).
  hours: { type: String, trim: true, maxlength: CATALOG_LIMITS.moduleHours, default: null },
  topics: { type: String, trim: true, maxlength: CATALOG_LIMITS.moduleTopics, default: '' },
  practicals: { type: [{ type: String, trim: true, maxlength: CATALOG_LIMITS.practical }], default: [] },
});

const sessionSchema = new Schema(
  {
    topic: { type: String, required: true, trim: true, maxlength: CATALOG_LIMITS.sessionTopic },
    kind: { type: String, enum: SESSION_KINDS, required: true },
  },
  { _id: false },
);

const text = (max: number) => ({ type: String, trim: true, maxlength: max });

const courseSchema = new Schema(
  {
    workspaceId: workspaceKey,
    // M20: asked for only with the academic structure on; a course made from its title alone has none.
    code: { type: String, uppercase: true, trim: true, maxlength: 20, default: null },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    credits: { type: creditsSchema, required: true, default: () => ({ theory: 0, practice: 0, project: 0 }) },
    status: { type: String, enum: ['draft', 'active', 'archived'], required: true, default: 'draft' },
    coordinatorId: { type: Schema.Types.ObjectId, default: null },
    objectives: { type: [text(CATALOG_LIMITS.objective)], default: [] },
    cos: { type: [coSchema], default: [] },
    // The highest CO number this course has given (M03b): a deleted CO6 is followed by CO7 (nextCoCode).
    coSeq: { type: Number, min: 0, default: 0 },
    coMap: { type: [coMapSchema], default: [] },
    modules: { type: [moduleSchema], default: [] },
    projects: { type: [text(CATALOG_LIMITS.project)], default: [] },
    textbooks: { type: [text(CATALOG_LIMITS.book)], default: [] },
    references: { type: [text(CATALOG_LIMITS.book)], default: [] },
    sessionPlan: { type: [sessionSchema], default: [] },
    syllabusFileKey: { type: String },
  },
  { timestamps: true },
);

tenantScoped(courseSchema);
// M19: codes are unique within a workspace (WSP-08); the catalogue's lists and search stay inside one. M20: only the
// courses that have one, so courses without a code never collide. A range: the planner never uses a `$type` filter.
courseSchema.index(
  { workspaceId: 1, code: 1 },
  { unique: true, partialFilterExpression: { code: { $gt: '' } }, name: 'workspaceId_1_code_1_set' },
);
courseSchema.index({ workspaceId: 1, status: 1, code: 1 });
courseSchema.index({ workspaceId: 1, coordinatorId: 1, code: 1 });
courseSchema.index({ workspaceId: 1, code: 'text', title: 'text' });

export type CourseDoc = InferSchemaType<typeof courseSchema>;
export const Course: Model<CourseDoc> = mongoose.models.Course ?? mongoose.model('Course', courseSchema);
