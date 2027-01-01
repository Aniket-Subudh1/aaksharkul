import mongoose from 'mongoose';
import { db } from '@/lib/db';
import { log } from '@/lib/log';
import { ActivityDay } from '@/lib/models/activity-day';
import { Announcement } from '@/lib/models/announcement';
import { Assessment } from '@/lib/models/assessment';
import { Attainment } from '@/lib/models/attainment';
import { Attendance } from '@/lib/models/attendance';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { Commit } from '@/lib/models/commit';
import { Intake } from '@/lib/models/intake';
import { Course } from '@/lib/models/course';
import { CurriculumEntry } from '@/lib/models/curriculum-entry';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Department } from '@/lib/models/department';
import { EndSemMark } from '@/lib/models/end-sem-mark';
import { Enrollment } from '@/lib/models/enrollment';
import { ExportFile } from '@/lib/models/export-file';
import { GradeSheet } from '@/lib/models/grade-sheet';
import { Group } from '@/lib/models/group';
import { InternalMark } from '@/lib/models/internal-mark';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { LessonQuestion } from '@/lib/models/lesson-question';
import { LiveSession } from '@/lib/models/live-session';
import { MarkingPolicy } from '@/lib/models/marking-policy';
import { Membership } from '@/lib/models/membership';
import { PollAnswer } from '@/lib/models/poll-answer';
import { Notification } from '@/lib/models/notification';
import { Otp } from '@/lib/models/otp';
import { Paper } from '@/lib/models/paper';
import { Offering } from '@/lib/models/offering';
import { PlatformDay } from '@/lib/models/platform-day';
import { Program } from '@/lib/models/program';
import { Project } from '@/lib/models/project';
import { ProjectReview } from '@/lib/models/project-review';
import { ProjectTask } from '@/lib/models/project-task';
import { Role } from '@/lib/models/role';
import { RubricMark } from '@/lib/models/rubric-mark';
import { RunInvite } from '@/lib/models/run-invite';
import { School } from '@/lib/models/school';
import { SeriesResult } from '@/lib/models/series-result';
import { Setting } from '@/lib/models/setting';
import { Submission } from '@/lib/models/submission';
import { Survey } from '@/lib/models/survey';
import { SurveyResponse } from '@/lib/models/survey-response';
import { SyncRun } from '@/lib/models/sync-run';
import { Term } from '@/lib/models/term';
import { TestFile } from '@/lib/models/test-file';
import { TestGrant } from '@/lib/models/test-grant';
import { TestLink } from '@/lib/models/test-link';
import { TestSeries } from '@/lib/models/test-series';
import { TestStats } from '@/lib/models/test-stats';
import { Upload } from '@/lib/models/upload';
import { User } from '@/lib/models/user';
import { VideoPackage } from '@/lib/models/video-package';
import { Workspace } from '@/lib/models/workspace';
import { Complaint } from '@/lib/models/complaint';
import { Coupon } from '@/lib/models/coupon';
import { DocumentCounter } from '@/lib/models/document-counter';
import { Earning } from '@/lib/models/earning';
import { Invoice } from '@/lib/models/invoice';
import { Listing } from '@/lib/models/listing';
import { Order } from '@/lib/models/order';
import { Payout } from '@/lib/models/payout';
import { PayoutAccount } from '@/lib/models/payout-account';
import { PlatformSetting } from '@/lib/models/platform-setting';
import { Site } from '@/lib/models/site';
import { SiteDomain } from '@/lib/models/site-domain';
import { Review } from '@/lib/models/review';
import { moveToM24 } from './migrate-m24';

// Creates collections and declared indexes. Drops only the indexes named below, which no model declares any more, before
// creating the rest; never any other (no syncIndexes()).
const retired: Readonly<Record<string, readonly string[]>> = {
  // T7b: `otps.linkId` became `contextId`. Left in place, these unique indexes would see every new row's linkId as
  // empty and refuse a second code to one e-mail for another link or workspace.
  Otp: ['email_1_linkId_1', 'email_1_purpose_1_linkId_1'],
  // T7b: an account may have no e-mail, so its unique index counts only accounts that have one.
  User: ['email_1', 'email_1_present', 'github.id_1'],
  // T7b: People's search also finds an ID; a collection has one text index.
  // M19b: partial indexes filtered by `$type`, which the planner never used for an equality, give way to the same keys
  // filtered by a range, named `…_set`.
  Membership: [
    'workspaceId_1_name_text_email_text_rollNo_text',
    'workspaceId_1_rollNo_1',
    'workspaceId_1_employeeId_1',
    'workspaceId_1_loginId_1',
    'workspaceId_1_moved.to_1',
    'workspaceId_1_batchId_1_section_1',
  ],
  Role: ['workspaceId_1_preset_1'],
  // M20 (§5.2): a course's code is optional, so its unique index counts only the set ones.
  Course: ['workspaceId_1_code_1'],
  // M24: the yearly batch is an intake. Left in place, the unique index would see every new class as one of no batch.
  // A term's classes and their search are found by the workspace first; a collection has one text index.
  // The third counted the release before's classes, which name no intake, as those of no batch.
  Offering: [
    'courseId_1_termId_1_batchId_1_section_1_set',
    'courseId_1_termId_1_batchId_1_section_1',
    'courseId_1_termId_1_intakeId_1_section_1_set',
    'batchId_1_termId_1',
    'termId_1_status_1',
    'title_text',
  ],
  GradeSheet: ['termId_1_batchId_1_status_1'],
  SyncRun: ['batchId_1_termId_1_startedAt_-1'],
  Term: ['workspaceId_1_status_1'],
  // M23: the same keys, begun by the workspace and with more behind them.
  Enrollment: ['offeringId_1_status_1'],
  EngagementDaily: ['offeringId_1_day_1'],
  // M23: the same keys, with one more problem in what it holds.
  Order: ['problem_1__id_-1_set'],
  Project: ['workspaceId_1_repo.owner_1_repo.name_1'],
  Submission: ['certificateCode_1'],
  TestFile: ['key_1'],
  BankItem: ['courseId_1_createdAt_-1', 'ownerId_1_createdAt_-1'],
  // M20b: a grant is for a test or for a series, so its unique index counts only the grants of a test.
  TestGrant: ['assessmentId_1_userId_1'],
  // M23: partial, it kept a student's list of tests off every index (`…_all` took its place).
  Assessment: ['workspaceId_1_givenTo.everyone_1_closesAt_-1'],
};
const models = [
  Workspace,
  ActivityDay,
  PlatformDay,
  User,
  Membership,
  Role,
  AuditLog,
  Department,
  School,
  Program,
  Intake,
  Term,
  Course,
  CurriculumEntry,
  Lesson,
  Upload,
  VideoPackage,
  LessonProgress,
  Offering,
  Enrollment,
  RunInvite,
  LiveSession,
  PollAnswer,
  Attendance,
  Assessment,
  Submission,
  MarkingPolicy,
  InternalMark,
  RubricMark,
  EndSemMark,
  GradeSheet,
  Attainment,
  Project,
  ProjectTask,
  Commit,
  ProjectReview,
  BankItem,
  TestLink,
  TestGrant,
  TestStats,
  TestFile,
  ExportFile,
  Otp,
  EngagementDaily,
  Notification,
  Setting,
  Survey,
  SurveyResponse,
  SyncRun,
  Announcement,
  Group,
  LessonQuestion,
  Paper,
  TestSeries,
  SeriesResult,
  Listing,
  Order,
  Coupon,
  Earning,
  Payout,
  PayoutAccount,
  Review,
  Invoice,
  DocumentCounter,
  Complaint,
  PlatformSetting,
  SiteDomain,
  Site,
];

await db();
await moveToM24();
for (const m of models) {
  await m.createCollection();
  for (const name of retired[m.modelName] ?? []) {
    if (!(await m.collection.indexExists(name))) continue;
    await m.collection.dropIndex(name);
    log.info('index dropped', { collection: m.collection.collectionName, index: name });
  }
  await m.createIndexes();
  log.info('indexes ensured', { collection: m.collection.collectionName });
}
await mongoose.disconnect();
