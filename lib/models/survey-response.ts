import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// M24 (UNI-04): one student's answers to a class's survey. Who they are is kept so that nobody answers twice, and is shown
// to no one.
const surveyResponseSchema = new Schema(
  {
    workspaceId: workspaceKey,
    surveyId: { type: Schema.Types.ObjectId, required: true },
    offeringId: { type: Schema.Types.ObjectId, required: true },
    studentId: { type: Schema.Types.ObjectId, required: true },
    ratings: {
      type: [
        {
          _id: false,
          coId: { type: Schema.Types.ObjectId, required: true },
          rating: { type: Number, enum: [0, 1, 2, 3], required: true },
        },
      ],
      required: true,
    },
    answeredAt: { type: Date, required: true },
  },
  { versionKey: false },
);

tenantScoped(surveyResponseSchema);
surveyResponseSchema.index({ surveyId: 1, studentId: 1 }, { unique: true });

export type SurveyResponseDoc = InferSchemaType<typeof surveyResponseSchema>;
export const SurveyResponse: Model<SurveyResponseDoc> =
  mongoose.models.SurveyResponse ?? mongoose.model('SurveyResponse', surveyResponseSchema, 'surveyResponses');
