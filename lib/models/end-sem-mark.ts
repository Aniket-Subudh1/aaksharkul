import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { COMPONENTS } from '@/lib/schemas/exams';

// M08 (decision 1): one student's external marks in a credit offering, from the exam section's file or typed on the page
// (M24): one entry for each of its exams. `marks` is null exactly when the student was absent.
const endSemMarkSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    externals: {
      type: [
        {
          _id: false,
          component: { type: String, enum: COMPONENTS, required: true },
          marks: { type: Number, default: null },
          max: { type: Number, required: true },
          absent: { type: Boolean, required: true },
        },
      ],
      required: true,
    },
    // M24: false while the mark of one of its exams is still to come. A file brings them all at once.
    whole: { type: Boolean, required: true, default: true },
    source: { type: String, enum: ['csv', 'api', 'typed'], required: true },
    // The run of the file it came in; null where it was typed.
    syncRunId: { type: Schema.Types.ObjectId, default: null },
    importedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

tenantScoped(endSemMarkSchema);
endSemMarkSchema.index({ offeringId: 1, studentId: 1 }, { unique: true });

export type EndSemMarkDoc = InferSchemaType<typeof endSemMarkSchema>;
export const EndSemMark: Model<EndSemMarkDoc> =
  mongoose.models.EndSemMark ?? mongoose.model('EndSemMark', endSemMarkSchema, 'endSemMarks');
