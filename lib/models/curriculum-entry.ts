import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// A course listed by a programme (M01b). A programme lists at most 1,000 courses.
const curriculumEntrySchema = new Schema(
  {
    workspaceId: workspaceKey,
    programId: { type: Schema.Types.ObjectId, required: true },
    courseId: { type: Schema.Types.ObjectId, required: true },
    // denorm: the course's code, so a programme's list sorts by code with one index.
    courseCode: { type: String, required: true, maxlength: 20 },
    // M24 (UNI-10): the semester a batch takes it in; null until someone says.
    semester: { type: Number, min: 1, max: 12, default: null },
    // The name of one of the programme's baskets; null = no basket.
    basket: { type: String, trim: true, maxlength: 60, default: null },
  },
  { timestamps: true },
);

tenantScoped(curriculumEntrySchema);
curriculumEntrySchema.index({ programId: 1, courseId: 1 }, { unique: true });
curriculumEntrySchema.index({ programId: 1, basket: 1, courseCode: 1 });
curriculumEntrySchema.index({ courseId: 1 });
// How much of a university's curriculum is there, and how much of it is in no semester yet (M24).
curriculumEntrySchema.index({ workspaceId: 1, programId: 1, semester: 1 });

export type CurriculumEntryDoc = InferSchemaType<typeof curriculumEntrySchema>;
export const CurriculumEntry: Model<CurriculumEntryDoc> =
  mongoose.models.CurriculumEntry ?? mongoose.model('CurriculumEntry', curriculumEntrySchema);
