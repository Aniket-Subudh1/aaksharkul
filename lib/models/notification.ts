import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { tenantScoped, workspaceKey } from '@/lib/models/tenant';
import type { ModuleKey } from '@/lib/schemas/modules';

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
  // M27 (EXM-09): a teacher decided on answers that came after the end.
  'test.late',
  // M21 (STO-12): a finished course's certificate is ready.
  'certificate.issued',
  // M21 (STO-16): what a learner bought for a time closes in a week.
  'access.ending',
  // M23 (INS-06, INS-03): a class starts soon; a test opened; a file of students was added.
  'live.soon',
  'test.open',
  'students.added',
  // M24 (UNI-10): a term's classes were made or taken away; some students could not change classes with their section.
  'classes.done',
  // M24 (UNI-04): a class's survey at the end of its course can be answered.
  'survey.opened',
  // M24 (UNI-07): a file somebody asked for is ready, or could not be made.
  'export.finished',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

// The modules each kind comes from: the Notifications filter lists a kind where one of them is on. M20b (Q9): results
// and the day before a hand-in come from a course's assessment or from a test on its own.
export const NOTICE_MODULES: Record<NotificationKind, readonly ModuleKey[]> = {
  'plan.requested': ['structure'],
  'plan.published': ['structure'],
  'live.scheduled': ['live'],
  'live.changed': ['live'],
  'live.cancelled': ['live'],
  'live.started': ['live'],
  'meeting.invited': ['live'],
  'meeting.changed': ['live'],
  'meeting.cancelled': ['live'],
  'meeting.started': ['live'],
  'assessment.published': ['assessments'],
  'assessment.dueSoon': ['assessments', 'tests'],
  'results.published': ['assessments', 'tests'],
  'bank.drafted': ['ai'],
  'task.assigned': ['projects'],
  'gradeSheet.published': ['evaluation'],
  'announcement.posted': ['courses'],
  'course.enrolled': ['courses'],
  'notice.posted': ['core'],
  'question.asked': ['courses'],
  'question.answered': ['courses'],
  'video.ready': ['courses'],
  'test.given': ['tests'],
  'test.tomorrow': ['tests'],
  'test.corrected': ['tests'],
  'test.late': ['assessments', 'tests'],
  'certificate.issued': ['store'],
  'access.ending': ['store'],
  'live.soon': ['live'],
  'test.open': ['assessments', 'tests'],
  'students.added': ['courses'],
  'classes.done': ['structure'],
  'survey.opened': ['outcomes'],
  'export.finished': ['structure', 'evaluation', 'outcomes'],
};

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
