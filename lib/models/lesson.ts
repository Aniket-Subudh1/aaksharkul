import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_ID, tenantScoped, workspaceKey } from '@/lib/models/tenant';
import { LESSON_KINDS } from '@/lib/schemas/content';
import { VIDEO_LADDERS } from '@/lib/schemas/video';

// A PDF of notes beside the lesson (a lesson-doc upload); at most five per lesson (M03b).
const attachmentSchema = new Schema({
  key: { type: String, required: true },
  fileName: { type: String, required: true, maxlength: 120 },
  size: { type: Number, required: true, min: 1 },
});

const lessonSchema = new Schema(
  {
    workspaceId: workspaceKey,
    offeringId: { type: Schema.Types.ObjectId, required: true },
    moduleId: { type: Schema.Types.ObjectId, required: true },
    order: { type: Number, required: true },
    kind: { type: String, enum: LESSON_KINDS, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: Schema.Types.Mixed },
    fileKey: { type: String },
    fileName: { type: String, maxlength: 120 },
    contentType: { type: String },
    size: { type: Number, min: 1 },
    durationSec: { type: Number, min: 1 },
    // M22 (VID-01): the video in pieces, as made for the file above. `heights` are its qualities. While it is made again
    // by another ladder this names the one that plays; it changes only once the new one is whole.
    stream: {
      type: new Schema(
        {
          ladder: { type: String, enum: VIDEO_LADDERS, required: true },
          status: { type: String, enum: ['pending', 'ready', 'failed'], required: true },
          heights: { type: [Number], default: [] },
        },
        { _id: false },
      ),
      default: undefined,
    },
    url: { type: String, maxlength: 500 },
    // The worker's thumbnail of a video, a JPEG frame a tenth into it (`<uuid>-frame.jpg` beside the original, M03b).
    frameKey: { type: String },
    // A picture the teacher uploaded instead (lesson-thumb); shown in place of the frame.
    thumbKey: { type: String },
    attachments: { type: [attachmentSchema], default: [] },
    published: { type: Boolean, required: true, default: false },
    publishedAt: { type: Date },
    // M20 (SMP-07): a quiz step's quiz, of the same run; its file, link and duration stay empty.
    assessmentId: { type: Schema.Types.ObjectId, default: null },
    // M21 (STO-01): anyone may watch it on the course page before buying; only a published lesson of a run on sale.
    preview: { type: Boolean, required: true, default: false },
    // M21 (STO-21): hidden by the platform after a report. While it is, the lesson is unpublished, so nobody is shown
    // it by any read, and cannot be published by its teacher, who sees why. `published` is what it was, to put back.
    hiddenByPlatform: {
      type: new Schema(
        {
          reason: { type: String, required: true, maxlength: 500 },
          at: { type: Date, required: true },
          published: { type: Boolean, required: true, default: false },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  { timestamps: true },
);

tenantScoped(lessonSchema);
lessonSchema.index({ offeringId: 1, moduleId: 1, order: 1 });
lessonSchema.index({ offeringId: 1, published: 1 });
// One step per quiz: the hand-in finds its step, the builder whether a quiz is one. A range, as on `courses`.
lessonSchema.index(
  { workspaceId: 1, assessmentId: 1 },
  { unique: true, partialFilterExpression: { assessmentId: { $gt: NO_ID } }, name: 'workspaceId_1_assessmentId_1_set' },
);
// The course page's free previews.
lessonSchema.index({ offeringId: 1, preview: 1 });

// M22: the hourly look for videos to make, and which lessons hold a file (a range, as above).
lessonSchema.index({ workspaceId: 1, kind: 1, 'stream.status': 1, 'stream.ladder': 1 });
lessonSchema.index(
  { workspaceId: 1, fileKey: 1 },
  { partialFilterExpression: { fileKey: { $gt: '' } }, name: 'workspaceId_1_fileKey_1_set' },
);
// M23 (INS-02): batches share files, so a picture's and a note's lessons are found by the file too.
lessonSchema.index(
  { workspaceId: 1, thumbKey: 1 },
  { partialFilterExpression: { thumbKey: { $gt: '' } }, name: 'workspaceId_1_thumbKey_1_set' },
);
lessonSchema.index(
  { workspaceId: 1, 'attachments.key': 1 },
  { partialFilterExpression: { 'attachments.key': { $gt: '' } }, name: 'workspaceId_1_attachments.key_1_set' },
);

export type LessonDoc = InferSchemaType<typeof lessonSchema>;
export const Lesson: Model<LessonDoc> = mongoose.models.Lesson ?? mongoose.model('Lesson', lessonSchema);
