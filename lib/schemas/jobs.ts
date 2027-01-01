import { z } from 'zod';
import { objectId } from '@/lib/schemas/common';
import { LANGUAGE_CODES } from '@/lib/schemas/languages';
import { InviteRow, RUN_INVITE } from '@/lib/schemas/runs';
import { INVOICE_KINDS } from '@/lib/schemas/store';
import { MAX_TERM_BATCHES } from '@/lib/schemas/structure';
import { VIDEO_LADDERS } from '@/lib/schemas/video';

// M20 (SMP-01): every job by its queue. The queues' name types come from here (`lib/queue.ts`), and the module
// registry says which modules run each one (`MODULE_PARTS`, `lib/schemas/modules.ts`), so no job runs without a module.
export const JOB_NAMES = {
  mail: ['send', 'fanout', 'push', 'pushSend'],
  media: ['packageLesson', 'deletePackage'],
  sync: ['githubProject', 'githubNightly', 'checkDomain', 'siteNightly'],
  compute: [
    'finalizeLiveSession',
    'liveSweep',
    'liveControl',
    'assessmentSweep',
    'proctorRetention',
    'gradeCode',
    'testStats',
    'remark',
    'decideLate',
    'packPaper',
    'takenOut',
    'ingestSittings',
    'seriesSummary',
    'moveRecords',
    'activityDay',
    'platformDay',
    'makeTestFile',
    'makeExport',
    'draftQuestions',
    'internalMarks',
    'internalMarksNightly',
    'lockOffering',
    'gradeSheets',
    'attainment',
    'engagementSnapshot',
    'engagementNightly',
    'courseCompletion',
    'packageSweep',
    'expireTags',
    'releaseFiles',
    'uploadSweep',
    'runInvite',
    'termClasses',
    'seatStudents',
    'storeFulfil',
    'storeSweep',
    'storeInvoice',
    'storeRefund',
    'storePayouts',
    'courseCertificate',
    'accessNotice',
    'refundWorkspace',
    'reminderCheck',
    'reminderDigest',
  ],
} as const;
export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES][number];

export const MailSend = z.object({
  to: z.email(),
  subject: z.string().min(1).max(200),
  text: z.string().min(1),
  html: z.string().min(1),
  // M03c T4: a meeting invitation's calendar file, sent as the message's calendar part.
  calendar: z.object({ method: z.enum(['REQUEST', 'CANCEL']), content: z.string().min(1).max(20_000) }).optional(),
  // M19 T7b: the name a student's e-mail comes from: their workspace's, at our own address.
  fromName: z.string().min(1).max(120).optional(),
  // M23 (INS-06): a reminder's own stop address, which the mailbox asks when someone presses its Unsubscribe.
  unsubscribe: z.url().optional(),
  // M26 (LCH-09): to someone just added by an address nobody has checked: it waits when many of these come back.
  invitation: z.literal(true).optional(),
});
export type MailSend = z.infer<typeof MailSend>;

// A job that expands into one `mail/send` per recipient. Producers chunk `userIds` to at most 500.
export const MailJob = z.discriminatedUnion('kind', [
  // M19 (J3): people added to the job's workspace; `invitedBy` names who added them in the e-mail.
  z.object({
    kind: z.literal('invitation'),
    userIds: z.array(objectId).min(1).max(500),
    invitedBy: objectId.optional(),
  }),
  z.object({ kind: z.literal('coursePlanPublished'), offeringId: objectId, version: z.number().int().min(1) }),
  // M20 (SMP-06): a course's announcement to its active students.
  z.object({ kind: z.literal('announcement'), announcementId: objectId }),
  // COM-03: a course's published assessment, to its active students; a test's results, to everyone who took it.
  z.object({ kind: z.literal('assessmentPublished'), assessmentId: objectId }),
  z.object({ kind: z.literal('resultsPublished'), assessmentId: objectId }),
  // M20b (TST-02): a published standalone test, to those it is given to and has not told yet.
  z.object({ kind: z.literal('testGiven'), assessmentId: objectId }),
  // M20b (TST-06): a second chance, to the people and groups it names.
  z.object({ kind: z.literal('testChance'), assessmentId: objectId, chanceId: objectId }),
  // M20b (TST-08): the evening before a standalone test opens, to everyone who can take it.
  z.object({ kind: z.literal('testTomorrow'), assessmentId: objectId }),
  // M23 (INS-06): a class about to start, to its run's students; a test that opened, to everyone who can take it.
  z.object({ kind: z.literal('liveSoon'), sessionId: objectId }),
  z.object({ kind: z.literal('testOpen'), assessmentId: objectId }),
  // M23 (INS-06): the morning e-mail of a run's day, 500 students a job; `after` is the enrolment the last one ended with.
  z.object({
    kind: z.literal('runDay'),
    offeringId: objectId,
    day: z.iso.date(),
    items: z
      .array(z.object({ when: z.string().max(60), what: z.string().max(60), title: z.string(), href: z.string() }))
      .min(1),
    after: objectId.optional(),
  }),
  // M03c T4: a meeting's invitation (or its cancellation) to the people named; `cancelTo` are people taken off it,
  // whose address the meeting no longer holds. T14: `changed` says the meeting itself changed (people only added get
  // a plain invitation); `resentAt` makes a host's "Send again" a new email rather than a repeat of the last.
  z.object({
    kind: z.literal('meetingInvites'),
    sessionId: objectId,
    sequence: z.number().int().min(0),
    method: z.enum(['REQUEST', 'CANCEL']),
    userIds: z.array(objectId).max(60),
    guestIds: z.array(objectId).max(20),
    cancelTo: z.array(z.object({ email: z.email(), name: z.string().max(120).nullable() })).max(80),
    changed: z.boolean().default(false),
    resentAt: z.number().int().optional(),
  }),
]);
export type MailJob = z.infer<typeof MailJob>;

// `mail/push` (MOB-08): an inbox notice also sent to the phones of its recipients who use the student app. Producers
// chunk `userIds` to at most 500.
const PushNotice = z.object({
  kind: z.string().min(1),
  title: z.string().min(1).max(160),
  href: z.string().min(1).max(240),
});
export const PushJob = z.object({ userIds: z.array(objectId).min(1).max(500), notice: PushNotice });
export type PushJob = z.infer<typeof PushJob>;

// `mail/pushSend`: one request to the push service, so a retry repeats only its own 100 phones.
export const PushSend = z.object({ tokens: z.array(z.string().min(1).max(200)).min(1).max(100), notice: PushNotice });
export type PushSend = z.infer<typeof PushSend>;

// `media/packageLesson` (M22, VID-01): a video file cut into short pieces in several qualities, for every lesson that
// holds it. `media/deletePackage`: the packages of a file that no lesson plays any more.
const fileKey = z.string().min(1).max(500);
export const PackageLessonJob = z.object({ fileKey, ladder: z.enum(VIDEO_LADDERS) });
export type PackageLessonJob = z.infer<typeof PackageLessonJob>;
export const DeletePackageJob = z.object({ fileKey });
export type DeletePackageJob = z.infer<typeof DeletePackageJob>;
// `compute/packageSweep` (M22, VID-07): hourly, the videos whose package is missing or not what the workspace asks for.
export const PackageSweepJob = z.object({});
export type PackageSweepJob = z.infer<typeof PackageSweepJob>;

// `compute/expireTags` (M22): what a video's making changed on a page. The cache's marks are kept beside the site, out of
// reach of the machine that makes videos, so the worker there asks the one here.
export const ExpireTagsJob = z.object({ tags: z.array(z.string().min(1).max(200)).min(1).max(100) });
export type ExpireTagsJob = z.infer<typeof ExpireTagsJob>;

// `compute/releaseFiles` (M23, INS-02): the files a lesson let go: its own, its frame, its picture and its notes.
export const ReleaseFilesJob = z.object({ keys: z.array(fileKey).min(1).max(20) });
export type ReleaseFilesJob = z.infer<typeof ReleaseFilesJob>;

// `compute/uploadSweep` (M22b, VID-13): daily, the videos that were sent and that no lesson took.
export const UploadSweepJob = z.object({});
export type UploadSweepJob = z.infer<typeof UploadSweepJob>;

// `compute/runInvite` (M23, INS-03): a list of students into a run. The rows travel here and are kept nowhere else.
export const RunInviteJob = z.object({
  inviteId: objectId,
  offeringId: objectId,
  source: z.enum(['csv', 'copy']),
  rows: z.array(InviteRow).min(1).max(RUN_INVITE.rows),
});
export type RunInviteJob = z.infer<typeof RunInviteJob>;

// `compute/termClasses` (M24, UNI-10): what its run (`SyncRun`) says is done to a term's classes: they are made, those
// that were never opened taken away, or (UNI-09) those a marking policy counts for given its copy. `departments` is the
// part of the university that whoever asked looks after; null for all of it.
export const CLASS_RUNS = ['classes_make', 'classes_remove', 'policy_give'] as const;
export type ClassRunKind = (typeof CLASS_RUNS)[number];
export const TermClassesJob = z.object({
  runId: objectId,
  departments: z.array(objectId).nullable(),
  batches: z.array(z.object({ intakeId: objectId, semester: z.int().min(1).max(12) })).max(MAX_TERM_BATCHES),
});
export type TermClassesJob = z.infer<typeof TermClassesJob>;
// `compute/seatStudents` (M24, UNI-10): students whose batch or section `actorId` gave or changed, put into its classes
// and taken out of those that are no longer theirs.
export const SEATS_AT_ONCE = 500;
export const SeatStudentsJob = z.object({
  studentIds: z.array(objectId).min(1).max(SEATS_AT_ONCE),
  actorId: objectId,
});
export type SeatStudentsJob = z.infer<typeof SeatStudentsJob>;

// `compute/finalizeLiveSession` and the hourly `compute/liveSweep` (M03): derived attendance for a class.
export const FinalizeLiveJob = z.object({ sessionId: objectId });
export type FinalizeLiveJob = z.infer<typeof FinalizeLiveJob>;
export const LiveSweepJob = z.object({});
export type LiveSweepJob = z.infer<typeof LiveSweepJob>;

// `compute/liveControl` (M03c T2): a host control that reaches every student in the room — what students may
// do now, or "Mute everyone" (everyone but the host who asked).
export const LiveControlJob = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rights'), sessionId: objectId }),
  z.object({ op: z.literal('muteAll'), sessionId: objectId, byId: objectId, byName: z.string().min(1).max(120) }),
  // M03c T7: close the breakout rooms once their time is up (queued for then; a later close leaves it nothing to do).
  z.object({ op: z.literal('closeBreakouts'), sessionId: objectId }),
  // M03c T13: settle recordings still marked as running with the engine, after a stop or the room closing.
  z.object({ op: z.literal('settleRecordings'), sessionId: objectId }),
]);
export type LiveControlJob = z.infer<typeof LiveControlJob>;

// `compute/assessmentSweep` (M04): the hourly 24-hour reminders and the hand-in of expired attempts.
export const AssessmentSweepJob = z.object({});
export type AssessmentSweepJob = z.infer<typeof AssessmentSweepJob>;

// `compute/gradeCode` (M04b TP-09): run an attempt's code questions on every test and mark them.
export const GradeCodeJob = z.object({ submissionId: objectId });
export type GradeCodeJob = z.infer<typeof GradeCodeJob>;

// `compute/makeTestFile` (M04b TP-12): one PDF or Excel file made from a test's results.
export const MakeTestFileJob = z.object({ fileId: objectId });
export type MakeTestFileJob = z.infer<typeof MakeTestFileJob>;
// `compute/makeExport` (UNI-07): one file a university takes out.
export const MakeExportJob = z.object({ exportId: objectId });
export type MakeExportJob = z.infer<typeof MakeExportJob>;

// `compute/testStats` (M04b TP-11): a test's ranks, item analysis, histogram, similarity flags and leaderboard.
export const TestStatsJob = z.object({ assessmentId: objectId });

// `compute/remark` (M20b, TST-04): every hand-in of a test brought in line with its corrections. `actorId` put a
// question right or took that back, and is named in each changed attempt's audit row; `itemId` and `undone` say
// which and how, for the students' notice.
export const RemarkJob = z.object({
  assessmentId: objectId,
  actorId: objectId,
  itemId: objectId,
  undone: z.boolean().default(false),
});
export type RemarkJob = z.infer<typeof RemarkJob>;

// `compute/decideLate` (M27, EXM-09): what `actorId` decided at `at` for every hand-in of a test whose late answers
// waited then, after the first few.
export const DecideLateJob = z.object({
  assessmentId: objectId,
  actorId: objectId,
  counted: z.boolean(),
  at: z.int().min(0),
});
export type DecideLateJob = z.infer<typeof DecideLateJob>;

// `compute/packPaper` (M20c, EXM-01): a published test's paper packed for the edge, and its room told its rules.
export const PackPaperJob = z.object({ assessmentId: objectId });
export type PackPaperJob = z.infer<typeof PackPaperJob>;

// `compute/takenOut` (M20c, EXM-06): who may no longer take a test at the edge, told to its room: of these people, else
// of everyone here; for this test, else for all of them. `at` is when it was changed.
export const TakenOutJob = z.object({
  at: z.int().min(0),
  assessmentId: objectId.optional(),
  userIds: z.array(objectId).min(1).max(500).optional(),
});
export type TakenOutJob = z.infer<typeof TakenOutJob>;

// `compute/ingestSittings` (M20c, EXM-05): what was handed in at the edge, for every workspace; it carries nothing.

// `compute/seriesSummary` (M20b, TST-07): every student's standing in a series, from its tests whose results are out.
export const SeriesSummaryJob = z.object({ seriesId: objectId });
export type SeriesSummaryJob = z.infer<typeof SeriesSummaryJob>;
export type TestStatsJob = z.infer<typeof TestStatsJob>;

// `compute/moveRecords` (M19 T8): a student's records in this workspace given to another account; the membership says
// which and how far it got.
export const MoveRecordsJob = z.object({ membershipId: objectId });
export type MoveRecordsJob = z.infer<typeof MoveRecordsJob>;

// `compute/activityDay` (a sweep, per workspace) and `compute/platformDay` (M19 T9): the daily summaries charts read.
export const ActivityDayJob = z.object({});
export type ActivityDayJob = z.infer<typeof ActivityDayJob>;

// `compute/internalMarks` (M06): one credit offering's internal marks worked out again; and the
// nightly job that queues it for every active credit offering.
export const InternalMarksJob = z.object({ offeringId: objectId });
export type InternalMarksJob = z.infer<typeof InternalMarksJob>;
// `compute/courseCompletion` (M20, SMP-08): a course's completions worked out again after a step is taken away.
export const CourseCompletionJob = z.object({ offeringId: objectId });
export type CourseCompletionJob = z.infer<typeof CourseCompletionJob>;

// `compute/storeFulfil` (M21, STO-05): gives the learner what a paid order bought, after the gateway's webhook.
export const StoreFulfilJob = z.object({ orderId: objectId });
export type StoreFulfilJob = z.infer<typeof StoreFulfilJob>;
// `compute/storeSweep` (M21, STO-05): every quarter hour, the orders a confirmation never reached.
export const StoreSweepJob = z.object({});
export type StoreSweepJob = z.infer<typeof StoreSweepJob>;
// `compute/refundWorkspace` (M21, STO-17): a suspended workspace's running orders of six months, refunded fifty at a
// time, each run asking for the next until none is left.
export const RefundWorkspaceJob = z.object({ actorId: objectId, reason: z.string().min(1).max(500) });
export type RefundWorkspaceJob = z.infer<typeof RefundWorkspaceJob>;
// `compute/accessNotice` (M21, STO-16): each morning, tells whoever's paid access closes within a week, once.
export const AccessNoticeJob = z.object({});
export type AccessNoticeJob = z.infer<typeof AccessNoticeJob>;
// `compute/reminderCheck`, every five minutes, and `compute/reminderDigest`, each morning (M23, INS-06): what their own
// run, in no workspace, found due in this one.
export const ReminderJob = z.object({
  sessionIds: z.array(objectId).default([]),
  assessmentIds: z.array(objectId).default([]),
});
export type ReminderJob = z.infer<typeof ReminderJob>;
// `compute/storeInvoice` (M21, STO-06): numbers and draws the tax invoice of a sale, or the credit note of its refund,
// and sends the buyer its e-mail.
export const StoreInvoiceJob = z.object({ orderId: objectId, kind: z.enum(INVOICE_KINDS) });
export type StoreInvoiceJob = z.infer<typeof StoreInvoiceJob>;
// `compute/storeRefund` (M21, STO-09): asks the gateway to send back what an order's payment took.
export const StoreRefundJob = z.object({ orderId: objectId });
export type StoreRefundJob = z.infer<typeof StoreRefundJob>;
// `compute/storePayouts` (M21, STO-10): a run of payouts, the platform's own job: it works in each workspace that is
// due in turn, and writes one file for the bank.
export const StorePayoutsJob = z.object({ batch: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), actorId: objectId });
export type StorePayoutsJob = z.infer<typeof StorePayoutsJob>;
// `compute/courseCertificate` (M21, STO-12): the certificate of an enrolment whose course was finished, where the
// workspace sells.
export const CourseCertificateJob = z.object({ enrollmentId: objectId });
export type CourseCertificateJob = z.infer<typeof CourseCertificateJob>;
// `compute/attainment` (M09): one credit offering's attainment worked out again; `actorId` when someone
// pressed "Work it out again".
export const AttainmentJob = z.object({ offeringId: objectId, actorId: objectId.optional() });
export type AttainmentJob = z.infer<typeof AttainmentJob>;
export const InternalMarksNightlyJob = z.object({});
export type InternalMarksNightlyJob = z.infer<typeof InternalMarksNightlyJob>;

// `compute/engagementSnapshot` (M10): one offering's engagement written to its enrolments; and the
// nightly job that queues it for every active offering.
export const EngagementSnapshotJob = z.object({ offeringId: objectId });
export type EngagementSnapshotJob = z.infer<typeof EngagementSnapshotJob>;
export const EngagementNightlyJob = z.object({});
export type EngagementNightlyJob = z.infer<typeof EngagementNightlyJob>;

// `sync/githubProject` (M07): one project's new commits from its repository; and the nightly job that queues it
// for every active GitHub project with a repository.
export const GithubProjectJob = z.object({ projectId: objectId });
export type GithubProjectJob = z.infer<typeof GithubProjectJob>;
export const GithubNightlyJob = z.object({});
export type GithubNightlyJob = z.infer<typeof GithubNightlyJob>;

// `sync/checkDomain` (M25): a look at one workspace's own domain: its record at the domain's provider and, until it is
// connected, whether it answers. `sync/siteNightly`: each night, the connected domain of every workspace with the
// add-on is looked at again, and an Owner whose add-on is about to end is told.
// `at`: the moment the look was queued for, which the domain names as the one look it waits for.
export const CheckDomainJob = z.object({ domainId: objectId, at: z.number().int().positive().optional() });
export type CheckDomainJob = z.infer<typeof CheckDomainJob>;
export const SiteNightlyJob = z.object({});
export type SiteNightlyJob = z.infer<typeof SiteNightlyJob>;

// `compute/proctorRetention` (M04b; M27): the nightly deletion of a test's files that are past their time.
export const ProctorRetentionJob = z.object({});
export type ProctorRetentionJob = z.infer<typeof ProctorRetentionJob>;

// `compute/draftQuestions` (M04b TP-10): AI drafts into a bank — a course's, one person's or the workspace's shared
// one (M20b) — or straight into a draft test. `offeringId` is where the bank page was opened, for the notice's link.
export const DraftQuestionsJob = z.object({
  into: z.union([
    z.object({ courseId: objectId }),
    z.object({ ownerId: objectId }),
    z.object({ shared: z.literal(true) }),
    z.object({ assessmentId: objectId }),
  ]),
  offeringId: objectId.nullable(),
  requestedBy: objectId,
  topic: z.string().min(1).max(60),
  forClass: z.string().min(1).max(60),
  language: z.enum(LANGUAGE_CODES),
  count: z.number().int().min(1).max(20),
  type: z.enum(['mcq', 'msq', 'true_false', 'numeric', 'text']),
  level: z.enum(['mixed', 'easy', 'medium', 'hard']),
  coIds: z.array(objectId),
});
export type DraftQuestionsJob = z.infer<typeof DraftQuestionsJob>;

// `compute/lockOffering` (M08): one course of a "Lock the complete courses" run — worked out again, then
// locked only when every active student's internal marks are complete.
export const LockOfferingJob = z.object({ offeringId: objectId, syncRunId: objectId, actorId: objectId });
export type LockOfferingJob = z.infer<typeof LockOfferingJob>;

// `compute/gradeSheets` (M08): a batch's grade sheets for a term worked out again.
export const GradeSheetsJob = z.object({
  termId: objectId,
  intakeId: objectId,
  syncRunId: objectId,
  actorId: objectId,
});
export type GradeSheetsJob = z.infer<typeof GradeSheetsJob>;
