import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M24 (UNI-04): a class's one survey, in which its students say how well they can do each course outcome. It takes answers
// until `closesAt`, which is the moment someone closed it if they did so before its day.
const surveySchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    // The course's outcomes as they were when it opened: what each answer is about.
    cos: {
      type: [
        {
          _id: false,
          coId: { type: Schema.Types.ObjectId, required: true },
          code: { type: String, required: true },
          statement: { type: String, required: true },
        },
      ],
      required: true,
    },
    closesAt: { type: Date, required: true },
    openedBy: { type: Schema.Types.ObjectId, required: true },
    closedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

tenantScoped(surveySchema);
surveySchema.index({ offeringId: 1 }, { unique: true });

export type SurveyDoc = InferSchemaType<typeof surveySchema>;
export const Survey: Model<SurveyDoc> = mongoose.models.Survey ?? mongoose.model('Survey', surveySchema, 'surveys');
