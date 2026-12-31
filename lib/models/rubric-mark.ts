import mongoose, { Schema, type FlattenMaps, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { COMPONENTS } from '@/lib/schemas/exams';

// M06: the marks a teacher typed for one student in a component, by the key of their part in the class's marking rules.
// Only those given so far are stored. The exam's marks never come here (M08).
const rubricMarkSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    component: { type: String, enum: COMPONENTS, required: true },
    criteria: { type: Map, of: Number, default: {} },
    updatedBy: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true },
);

tenantScoped(rubricMarkSchema);
rubricMarkSchema.index({ offeringId: 1, studentId: 1, component: 1 }, { unique: true });

// Reads are lean, which returns `criteria` as a plain object.
export type RubricMarkDoc = FlattenMaps<InferSchemaType<typeof rubricMarkSchema>>;
export const RubricMark: Model<RubricMarkDoc> =
  mongoose.models.RubricMark ?? mongoose.model('RubricMark', rubricMarkSchema, 'rubricMarks');
