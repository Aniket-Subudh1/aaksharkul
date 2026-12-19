import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';

// Each milestone adds the kinds it creates.
export const NOTIFICATION_KINDS = [
  'plan.requested',
  'plan.published',
  'live.scheduled',
  'live.changed',
  'live.cancelled',
  'live.started',
  'assessment.published',
  'assessment.dueSoon',
  'results.published',
  'bank.drafted',
  'task.assigned',
  'gradeSheet.published',
  // M03c T4: meetings, for the people from the LMS invited to them (guests are emailed only).
  'meeting.invited',
  'meeting.changed',
  'meeting.cancelled',
  'meeting.started',
  // M20: announcements and notices, a student added to a course, questions under a lesson.
  'announcement.posted',
  'course.enrolled',
  'notice.posted',
  'question.asked',
  'question.answered',
  // M20 (T18): the copy for phones of a draft lesson's video is made; the notice can publish the lesson.
  'video.ready',
  // M20b: a test given by name or a second chance at one; the notice of the day before; marks changed by a correction.
  'test.given',
  'test.tomorrow',
  'test.corrected',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

const notificationSchema = new Schema(
  {
    workspaceId: workspaceKey,
    userId: { type: Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    href: { type: String, required: true, trim: true, maxlength: 240 },
    // `video.ready` only.
    lessonId: { type: Schema.Types.ObjectId },
    readAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

tenantScoped(notificationSchema);
notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });
// M20 (SMP-11): the bell's newest few, read or not.
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type NotificationDoc = InferSchemaType<typeof notificationSchema>;
export const Notification: Model<NotificationDoc> =
  mongoose.models.Notification ?? mongoose.model('Notification', notificationSchema);
