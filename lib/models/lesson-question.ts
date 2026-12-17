import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { QUESTION_LIMITS } from '@/lib/schemas/content';

// M20 (SMP-12): a student's question under a lesson, and the answers. The asker's name is for the course's teachers
// and the asker alone; other students see "A student asked".
const replySchema = new Schema(
  {
    by: { type: Schema.Types.ObjectId, required: true },
    // A teacher's or assistant's answer, or the asker's own follow-up.
    staff: { type: Boolean, required: true },
    text: { type: String, required: true, trim: true, maxlength: QUESTION_LIMITS.reply },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const lessonQuestionSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    lessonId: { type: Schema.Types.ObjectId, required: true },
    askedBy: { type: Schema.Types.ObjectId, required: true },
    text: { type: String, required: true, trim: true, minlength: 3, maxlength: QUESTION_LIMITS.text },
    replies: {
      type: [replySchema],
      default: [],
      validate: { validator: (r: unknown[]) => r.length <= QUESTION_LIMITS.replies, message: 'Too many replies.' },
    },
    // True while the last word is the student's.
    waiting: { type: Boolean, required: true, default: true },
    // Taken back by who asked (only before any reply), or hidden by a teacher.
    hiddenAt: { type: Date, default: null },
    hiddenBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

tenantScoped(lessonQuestionSchema);
// Under the lesson, newest first; and the teacher's list of those waiting, oldest first.
lessonQuestionSchema.index({ workspaceId: 1, lessonId: 1, hiddenAt: 1, _id: -1 });
lessonQuestionSchema.index({ workspaceId: 1, offeringId: 1, waiting: 1, _id: 1 });

export type LessonQuestionDoc = InferSchemaType<typeof lessonQuestionSchema>;
export const LessonQuestion: Model<LessonQuestionDoc> =
  mongoose.models.LessonQuestion ?? mongoose.model('LessonQuestion', lessonQuestionSchema, 'lessonquestions');
