import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { OUTCOME_CODE, OUTCOME_KINDS, OUTCOME_LIMITS } from '@/lib/schemas/outcomes';
import { BASKET_SCOPES } from '@/lib/schemas/structure';

// UNI-03: PO1, PO2, … and then PSO1, PSO2, …, each in its place (lib/domain/outcomes.ts). One moved here from the fixed codes
// of the first build may have no statement yet.
const outcomeSchema = new Schema(
  {
    code: { type: String, match: OUTCOME_CODE, required: true },
    kind: { type: String, enum: OUTCOME_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: OUTCOME_LIMITS.name },
    statement: { type: String, trim: true, maxlength: OUTCOME_LIMITS.statement, default: '' },
  },
  { _id: false },
);

// A group in the programme structure ("Basket I"), core or choice, with the credits a student must take from it.
const basketSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  title: { type: String, trim: true, maxlength: 120, default: null },
  scope: { type: String, enum: BASKET_SCOPES, default: null },
  minCredits: { type: Number, min: 0, max: 300, default: null },
});

const programSchema = new Schema(
  {
    workspaceId: workspaceKey,
    code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    // Null for a programme created by the course-list upload until an admin sets it (A-61); offerings need it.
    departmentId: { type: Schema.Types.ObjectId, default: null },
    durationSemesters: { type: Number, min: 1, max: 12, default: null },
    outcomes: { type: [outcomeSchema], default: [] },
    baskets: { type: [basketSchema], default: [] },
    status: { type: String, enum: ['active', 'archived'], required: true, default: 'active' },
  },
  { timestamps: true },
);

tenantScoped(programSchema);
programSchema.index({ workspaceId: 1, code: 1 }, { unique: true });
programSchema.index({ departmentId: 1, status: 1 });
// The programme list's search box (17 Oct 2026).
programSchema.index({ workspaceId: 1, code: 'text', name: 'text' });

export type ProgramDoc = InferSchemaType<typeof programSchema>;
export const Program: Model<ProgramDoc> = mongoose.models.Program ?? mongoose.model('Program', programSchema);
