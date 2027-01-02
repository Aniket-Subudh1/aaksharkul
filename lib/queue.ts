import 'server-only';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import type { WorkerReading } from '@/lib/domain/health';
import { jobModules } from '@/lib/domain/modules';
import { istDayKey } from '@/lib/domain/time';
import { fileUuid } from '@/lib/domain/uploads';
import { env } from '@/lib/env';
import { hasEdge } from '@/lib/integrations/edge';
import { Workspace } from '@/lib/models/workspace';
import { SEATS_AT_ONCE } from '@/lib/schemas/jobs';
import { scopeOrNull, withWorkspace, workspaceInScope } from '@/lib/tenancy';
import type {
  AssessmentSweepJob,
  AttainmentJob,
  CourseCertificateJob,
  CourseCompletionJob,
  DeletePackageJob,
  DraftQuestionsJob,
  EngagementNightlyJob,
  EngagementSnapshotJob,
  ExpireTagsJob,
  FinalizeLiveJob,
  GithubNightlyJob,
  CheckDomainJob,
  GithubProjectJob,
  SiteNightlyJob,
  GradeCodeJob,
  GradeSheetsJob,
  InternalMarksJob,
  InternalMarksNightlyJob,
  LiveControlJob,
  LiveSweepJob,
  LockOfferingJob,
  MailJob,
  MakeExportJob,
  MakeTestFileJob,
  MailSend,
  MoveRecordsJob,
  ActivityDayJob,
  PackageLessonJob,
  PackageSweepJob,
  ProctorRetentionJob,
  PushJob,
  PushSend,
  PackPaperJob,
  ReleaseFilesJob,
  DecideLateJob,
  RemarkJob,
  ReminderJob,
  RunInviteJob,
  SeatStudentsJob,
  SeriesSummaryJob,
  StoreFulfilJob,
  StoreInvoiceJob,
  StorePayoutsJob,
  RefundWorkspaceJob,
  StoreRefundJob,
  StoreSweepJob,
  TakenOutJob,
  TermClassesJob,
  TestStatsJob,
  JOB_NAMES,
  JobName,
  UploadSweepJob,
} from '@/lib/schemas/jobs';

// MOB-08: the mail queue carries every message that leaves the LMS, push to the student app included.
export type MailData = MailSend | MailJob | PushJob | PushSend;
export type MailName = (typeof JOB_NAMES.mail)[number];
// M19 (02 §11): a job added inside a workspace carries it as `workspaceId`, and the worker runs it there
// (inJobWorkspace). A job added outside one (a sign-in code, a scheduler's run) carries none. Job ids are built from
// record ids, which are unique on the platform, so they need no workspace of their own.
async function stamped<D>(data: D): Promise<D> {
  const scope = await scopeOrNull();
  return scope && scope !== 'across' ? { ...data, workspaceId: scope.workspaceId } : data;
}

// M19: a scheduler's run carries no workspace; it becomes one job per active workspace, added (and so run) there.
// M20: only the workspaces that store a module listing the job; a job of the workspace's own (`core`) goes to all.
export async function forEachWorkspace(job: JobName, add: (workspaceId: string) => Promise<unknown>): Promise<void> {
  const modules = jobModules(job);
  const everywhere = modules.length === 0 || modules.includes('core');
  const filter = { status: 'active' as const, ...(everywhere ? {} : { modules: { $in: modules } }) };
  for await (const workspace of Workspace.find(filter, { _id: 1 }).lean().cursor()) {
    const workspaceId = String(workspace._id);
    await withWorkspace(workspaceId, () => add(workspaceId));
  }
}

class TenantQueue<D, N extends string> extends Queue<D, void, N> {
  override async add(...[name, data, opts]: Parameters<Queue<D, void, N>['add']>) {
    return super.add(name, await stamped(data), opts);
  }

  override async addBulk(...[jobs]: Parameters<Queue<D, void, N>['addBulk']>) {
    return super.addBulk(await Promise.all(jobs.map(async (job) => ({ ...job, data: await stamped(job.data) }))));
  }
}

type MailQueue = TenantQueue<MailData, MailName>;
export type MediaName = (typeof JOB_NAMES.media)[number];
export type MediaData = PackageLessonJob | DeletePackageJob;
type MediaQueue = TenantQueue<MediaData, MediaName>;
type SyncData = GithubProjectJob | GithubNightlyJob | CheckDomainJob | SiteNightlyJob;
type SyncName = (typeof JOB_NAMES.sync)[number];
type SyncQueue = TenantQueue<SyncData, SyncName>;
type ComputeData =
  | FinalizeLiveJob
  | LiveSweepJob
  | LiveControlJob
  | AssessmentSweepJob
  | ProctorRetentionJob
  | GradeCodeJob
  | TestStatsJob
  | RemarkJob
  | DecideLateJob
  | PackPaperJob
  | TakenOutJob
  | SeriesSummaryJob
  | MoveRecordsJob
  | ActivityDayJob
  | MakeTestFileJob
  | MakeExportJob
  | DraftQuestionsJob
  | InternalMarksJob
  | InternalMarksNightlyJob
  | LockOfferingJob
  | GradeSheetsJob
  | AttainmentJob
  | EngagementSnapshotJob
  | EngagementNightlyJob
  | CourseCompletionJob
  | PackageSweepJob
  | ExpireTagsJob
  | ReleaseFilesJob
  | UploadSweepJob
  | RunInviteJob
  | TermClassesJob
  | SeatStudentsJob
  | StoreFulfilJob
  | StoreSweepJob
  | StoreInvoiceJob
  | StoreRefundJob
  | StorePayoutsJob
  | CourseCertificateJob
  | RefundWorkspaceJob
  | ReminderJob;
export type ComputeName = (typeof JOB_NAMES.compute)[number];
type ComputeQueue = TenantQueue<ComputeData, ComputeName>;
const globalForQueue = globalThis as typeof globalThis & {
  redis?: Redis;
  near?: Redis;
  mail?: MailQueue;
  media?: MediaQueue;
  sync?: SyncQueue;
  compute?: ComputeQueue;
};

export function redis(): Redis {
  globalForQueue.redis ??= new Redis(env().REDIS_URL, { maxRetriesPerRequest: null });
  return globalForQueue.redis;
}

// M18b (SPD-05): the Redis a click waits for. The queues' Redis may be a managed one some milliseconds away; a rate
// limit, a cache mark, a spent link and an app sign-out are asked on the request's own path, so they go to the one
// beside the server (`REDIS_FAST_URL`). A command is tried twice and then fails: a limit that cannot count refuses, and
// no action hangs on a Redis that is gone.
export function nearRedis(): Redis {
  globalForQueue.near ??= new Redis(env().REDIS_FAST_URL ?? env().REDIS_URL, { maxRetriesPerRequest: 2 });
  return globalForQueue.near;
}

// M26 (LCH-03): what each server's worker says of itself every minute, by the server's name. BullMQ's own count of
// workers takes in every database of the store, and the live queues' store is shared with other apps.
const WORKERS_KEY = 'ops:workers';
const Report = z.object({ queues: z.array(z.string()), usedPct: z.number(), at: z.coerce.date() });
export async function reportWorker(host: string, report: z.input<typeof Report>): Promise<void> {
  await redis().hset(WORKERS_KEY, host, JSON.stringify(report));
}
export async function workerReports(): Promise<WorkerReading[]> {
  const told = await redis().hgetall(WORKERS_KEY);
  return Object.entries(told).map(([host, report]) => ({ host, ...Report.parse(JSON.parse(report)) }));
}

// M19 T7b (02 §11): every mail job waits behind the codes and password links, which are added with `CODE_FIRST`:
// BullMQ runs a job with no priority before any that has one, so a code never waits behind a notice to 10,000 people.
export const CODE_FIRST = { priority: 0 } as const;

export function mailQueue(): MailQueue {
  globalForQueue.mail ??= new TenantQueue<MailData, MailName>('mail', {
    connection: redis(),
    defaultJobOptions: {
      priority: 10,
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
  return globalForQueue.mail;
}

export function mediaQueue(): MediaQueue {
  globalForQueue.media ??= new TenantQueue<MediaData, MediaName>('media', {
    connection: redis(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
  return globalForQueue.media;
}

// M22 (VID-01, VID-07): one job for a file and a ladder, however many lessons hold the file. The one for a lesson just made
// goes before every one the sweep adds (`behind`). An id that is known already adds nothing, so a job that ended while
// a lesson waits makes way first; one that failed for a video that plays by another ladder stays failed.
export async function queuePackage(job: PackageLessonJob, behind?: { waiting: boolean }): Promise<void> {
  const jobId = `pack-${fileUuid(job.fileKey)}-${job.ladder}`;
  const known = await mediaQueue().getJob(jobId);
  const again = behind?.waiting ?? true;
  if (known && ((await known.isCompleted()) || (again && (await known.isFailed())))) await known.remove();
  await mediaQueue().add('packageLesson', job, { jobId, ...(behind && { priority: 10 }) });
}

// The packages of a file a lesson no longer plays, after twelve hours: by then every link handed out has run out.
export async function queuePackageCleanup(file: string): Promise<void> {
  await mediaQueue().add(
    'deletePackage',
    { fileKey: file },
    { jobId: `unpack-${fileUuid(file)}-${Date.now()}`, delay: 12 * 60 * 60 * 1000 },
  );
}

// `expireTags` for the machine that makes videos, which cannot reach the marks of the site's cache.
export async function queueExpireTags(tags: string[]): Promise<void> {
  if (tags.length > 0) await computeQueue().add('expireTags', { tags });
}

// Reads from other systems: GitHub (M07).
export function syncQueue(): SyncQueue {
  globalForQueue.sync ??= new TenantQueue<SyncData, SyncName>('sync', {
    connection: redis(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 2000,
      removeOnFail: 5000,
    },
  });
  return globalForQueue.sync;
}

// Recomputations over a class's records: live-class attendance now; internal marks and attainment later. Also
// the live-room controls that reach every student (M03c).
export function computeQueue(): ComputeQueue {
  globalForQueue.compute ??= new TenantQueue<ComputeData, ComputeName>('compute', {
    connection: redis(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
  return globalForQueue.compute;
}

// M23 (INS-02): the files a lesson let go, ten minutes later. Batches share files, so only those that no lesson holds by
// then are deleted, and a copy being made from the lesson as it let them go holds them by then.
export async function queueRelease(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const jobId = `release-${fileUuid(keys[0])}-${Date.now()}`;
  await computeQueue().add('releaseFiles', { keys }, { jobId, delay: 10 * 60_000 });
}

// M23 (INS-03): a list of students into a run. Its rows name people, so the job goes as soon as it has ended, either way.
export async function queueRunInvite(job: RunInviteJob): Promise<void> {
  await computeQueue().add('runInvite', job, {
    jobId: `invite-${job.inviteId}`,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

// M24 (UNI-10): a term's classes made or taken away.
export async function queueTermClasses(job: TermClassesJob): Promise<void> {
  await computeQueue().add('termClasses', job, { jobId: `classes-${job.runId}` });
}

// M24 (UNI-10): students whose batch or section `actorId` just gave or changed take their seats in its classes.
export async function queueSeats(studentIds: readonly string[], actorId: string): Promise<void> {
  const jobs = [];
  for (let start = 0; start < studentIds.length; start += SEATS_AT_ONCE) {
    const data = { studentIds: studentIds.slice(start, start + SEATS_AT_ONCE), actorId };
    jobs.push({ name: 'seatStudents' as const, data });
  }
  if (jobs.length > 0) await computeQueue().addBulk(jobs);
}

// Finalize a class once it has ended. A failed job keeps its id and BullMQ ignores a new job with that id, so a
// failed one is retried instead.
export async function queueLiveFinalize(sessionId: string): Promise<void> {
  const jobId = `live-final-${sessionId}`;
  const existing = await computeQueue().getJob(jobId);
  if (existing && (await existing.isFailed())) {
    await existing.retry('failed');
    return;
  }
  await computeQueue().add('finalizeLiveSession', { sessionId }, { jobId });
}

// (TP-09): mark an attempt's code questions once it is handed in. The id makes a second hand-in path add
// nothing; asked `again` (a grader's "Run the tests again"), a finished job is removed and added anew and a failed one
// retried.
export async function queueGradeCode(submissionId: string, again = false): Promise<void> {
  const jobId = `code-${submissionId}`;
  const existing = again ? await computeQueue().getJob(jobId) : undefined;
  if (existing && (await existing.isFailed())) {
    await existing.retry('failed');
    return;
  }
  if (existing && (await existing.isCompleted())) await existing.remove();
  await computeQueue().add('gradeCode', { submissionId }, { jobId });
}

// A job that works something out again from what is stored. A job still waiting reads the change when it runs,
// so nothing is added; a finished one is removed and added anew; one already running may have read too early, so
// another follows it. The short delay gathers a burst of changes into one run.
async function queueRecompute(
  add: (jobId: string, delay: number) => Promise<unknown>,
  queue: ComputeQueue | SyncQueue,
  jobId: string,
): Promise<void> {
  const existing = await queue.getJob(jobId);
  const state = existing ? await existing.getState() : null;
  if (state === 'waiting' || state === 'delayed' || state === 'prioritized') return;
  if (existing && state !== 'active') await existing.remove();
  await add(state === 'active' ? `${jobId}-${Date.now()}` : jobId, 5_000);
}

// TP-11: a test's ranks, item analysis and leaderboard.
export async function queueTestStats(assessmentId: string): Promise<void> {
  const data: TestStatsJob = { assessmentId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('testStats', data, { jobId, delay }),
    computeQueue(),
    `stats-${assessmentId}`,
  );
}

// M20b (TST-07): a series' standings, after the results of one of its tests, its tests or who takes it changed.
export async function queueSeriesSummary(seriesId: string): Promise<void> {
  const data: SeriesSummaryJob = { seriesId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('seriesSummary', data, { jobId, delay }),
    computeQueue(),
    `series-${seriesId}`,
  );
}

// M19 T8 (WSP-17): a student's records to another account. Added inside the transaction that says so, and run once it has
// committed.
export async function queueMoveRecords(membershipId: string): Promise<void> {
  const data: MoveRecordsJob = { membershipId };
  await computeQueue().add('moveRecords', data, { jobId: `move-${membershipId}-${Date.now()}`, delay: 3_000 });
}

// M06: a credit offering's internal marks.
export async function queueInternalMarks(offeringId: string): Promise<void> {
  const data: InternalMarksJob = { offeringId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('internalMarks', data, { jobId, delay }),
    computeQueue(),
    `ce-${offeringId}`,
  );
}

// M09: a credit offering's attainment, after its marks, its end-semester marks or its course's map change.
export async function queueAttainment(offeringId: string, actorId?: string): Promise<void> {
  const data: AttainmentJob = { offeringId, actorId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('attainment', data, { jobId, delay }),
    computeQueue(),
    `att-${offeringId}`,
  );
}

// M24 (UNI-04): and once its survey is over, by its day. Where that day was changed or someone closed it before, the job
// only works out once more what is there.
export async function queueAttainmentAfter(offeringId: string, closesAt: Date): Promise<void> {
  const data: AttainmentJob = { offeringId };
  await computeQueue().add('attainment', data, {
    jobId: `att-${offeringId}-survey-${closesAt.getTime()}`,
    // An answer may be on its way at that moment.
    delay: closesAt.getTime() - Date.now() + 5_000,
  });
}

// M20 (SMP-08): a course's completions, after a step was unpublished or deleted: the students it was the last missing
// step for have finished.
export async function queueCourseCompletion(offeringId: string): Promise<void> {
  const data: CourseCompletionJob = { offeringId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('courseCompletion', data, { jobId, delay }),
    computeQueue(),
    `completion-${offeringId}`,
  );
}

// M21 (STO-05): gives a paid order to its learner, off the gateway's webhook, which must be answered in seconds.
// Giving happens once however often this is asked (`fulfilOrder`); the sweep gives what a failed job left.
export async function queueFulfil(orderId: string): Promise<void> {
  const data: StoreFulfilJob = { orderId };
  await computeQueue().add('storeFulfil', data, { jobId: `fulfil-${await workspaceInScope()}-${orderId}` });
}

// M21 (STO-06): the invoice of a sale, or the credit note of its refund. A job that failed for good keeps its id, and
// BullMQ ignores a new one with that id, so it is tried again instead (the sweep asks for an invoice still missing).
export async function queueInvoice(orderId: string, kind: StoreInvoiceJob['kind']): Promise<void> {
  const jobId = `${kind === 'invoice' ? 'invoice' : 'credit'}-${await workspaceInScope()}-${orderId}`;
  const existing = await computeQueue().getJob(jobId);
  if (existing && (await existing.isFailed())) {
    await existing.retry('failed');
    return;
  }
  await computeQueue().add('storeInvoice', { orderId, kind }, { jobId });
}

// M21 (STO-17): gives back what the students of a suspended workspace paid, in runs of fifty. `run` numbers them, so
// each asks for the next under a name of its own.
export async function queueRefundWorkspace(job: RefundWorkspaceJob, run = 0): Promise<void> {
  await computeQueue().add('refundWorkspace', job, {
    jobId: `refundWorkspace-${await workspaceInScope()}-${run}-${Date.now()}`,
  });
}

// M21 (STO-09): the gateway's side of a refund. A job that failed for good is tried again when it is asked for again.
export async function queueRefund(orderId: string): Promise<void> {
  const jobId = `refund-${await workspaceInScope()}-${orderId}`;
  const existing = await computeQueue().getJob(jobId);
  // One that has run its tries, or was answered with a refund that failed later, makes way for a new one.
  if (existing && ((await existing.isFailed()) || (await existing.isCompleted()))) await existing.remove();
  const data: StoreRefundJob = { orderId };
  await computeQueue().add('storeRefund', data, { jobId });
}

// M21 (STO-10): a run of payouts, one a day at most at a time. Answers false while that day's run is still waiting
// or working; one that has finished, or failed, makes way for another pass, which takes only what the first did not.
export async function queuePayouts(job: StorePayoutsJob): Promise<boolean> {
  const jobId = `payouts-${job.batch}`;
  const existing = await computeQueue().getJob(jobId);
  if (existing) {
    if (!(await existing.isCompleted()) && !(await existing.isFailed())) return false;
    await existing.remove();
  }
  await computeQueue().add('storePayouts', job, { jobId, attempts: 1 });
  return true;
}

// How a day's run of payouts stands in the queue: still being prepared, failed, or neither (done, or never asked for).
export async function payoutRun(batch: string): Promise<'running' | 'failed' | null> {
  const job = await computeQueue().getJob(`payouts-${batch}`);
  if (!job || (await job.isCompleted())) return null;
  return (await job.isFailed()) ? 'failed' : 'running';
}

// M21 (STO-12): the certificate of each enrolment whose course was just finished. An enrolment finishes once, so its
// job is asked for once; one that failed for good stays among the failed jobs, where the console tries it again.
export async function queueCertificates(enrollmentIds: readonly string[]): Promise<void> {
  const workspaceId = await workspaceInScope();
  await computeQueue().addBulk(
    enrollmentIds.map((enrollmentId) => ({
      name: 'courseCertificate' as const,
      data: { enrollmentId },
      opts: { jobId: `cert-${workspaceId}-${enrollmentId}` },
    })),
  );
}

// Whether a run of payouts is waiting or working now.
export async function payoutsRunning(batch: string): Promise<boolean> {
  const job = await computeQueue().getJob(`payouts-${batch}`);
  return job !== undefined && !(await job.isCompleted()) && !(await job.isFailed());
}

// M10: an offering's engagement snapshot, `eng-<offeringId>-<IST day>`. The nightly run adds it once a day;
// a teacher's "Work it out again" (`again`) also replaces one that has finished, and follows one that is running.
export async function queueEngagementSnapshot(offeringId: string, now: Date, again = false): Promise<void> {
  const data: EngagementSnapshotJob = { offeringId };
  const jobId = `eng-${offeringId}-${istDayKey(now)}`;
  if (!again) {
    await computeQueue().add('engagementSnapshot', data, { jobId });
    return;
  }
  await queueRecompute(
    (id, delay) => computeQueue().add('engagementSnapshot', data, { jobId: id, delay }),
    computeQueue(),
    jobId,
  );
}

// M25 (SIT-02): a look at a workspace's own domain, at the moment the domain was told to wait for (`lookAt`). The
// moment is the job's name: asked for twice, the same look is one job.
export async function queueCheckDomain(domainId: string, at: Date): Promise<void> {
  const data: CheckDomainJob = { domainId, at: at.getTime() };
  await syncQueue().add('checkDomain', data, {
    jobId: `dom-${domainId}-${at.getTime()}`,
    delay: Math.max(0, at.getTime() - Date.now()),
  });
}

// M07: a GitHub project's new commits, after a push, a link or "Sync now".
export async function queueGithubSync(projectId: string): Promise<void> {
  const data: GithubProjectJob = { projectId };
  await queueRecompute(
    (jobId, delay) => syncQueue().add('githubProject', data, { jobId, delay }),
    syncQueue(),
    `gh-${projectId}`,
  );
}

// (TP-12): make one file asked for from a test's results. Each request is its own job; asking again while one
// is being made adds the newer request, which is the one that finishes the file. Someone is waiting, so it retries soon.
export async function queueTestFile(fileId: string, requestedAt: Date): Promise<void> {
  await computeQueue().add(
    'makeTestFile',
    { fileId },
    { jobId: `file-${fileId}-${requestedAt.getTime()}`, attempts: 3, backoff: { type: 'fixed', delay: 10_000 } },
  );
}

// (UNI-07): make a file somebody waits for, by its record.
export async function queueExport(exportId: string): Promise<void> {
  await computeQueue().add(
    'makeExport',
    { exportId },
    { jobId: `export-${exportId}`, attempts: 3, backoff: { type: 'fixed', delay: 10_000 } },
  );
}

// (TP-10): AI drafts into a bank. One try only: a retry after the drafts were saved would save them twice, so a
// failure tells the teacher, who asks again.
export async function queueDraftQuestions(job: DraftQuestionsJob): Promise<void> {
  await computeQueue().add('draftQuestions', job, { jobId: `draft-${job.requestedBy}-${Date.now()}`, attempts: 1 });
}

// M20b (TST-04): mark a test's hand-ins again by its corrections. One run a test at a time: a change made while one
// runs gets a run of its own after it (`queueRecompute`).
export async function queueRemark(job: RemarkJob): Promise<void> {
  await queueRecompute(
    (jobId, delay) => computeQueue().add('remark', job, { jobId, delay }),
    computeQueue(),
    `remark-${job.assessmentId}`,
  );
}

// M27 (EXM-09): decide the late answers of a test's other hand-ins as the first few were.
export async function queueDecideLate(job: DecideLateJob): Promise<void> {
  await computeQueue().add('decideLate', job, { jobId: `late-${job.assessmentId}-${job.at}` });
}

// M20c (EXM-01): pack a test's paper for the edge and tell its room the rules, at publishing and after each change to a
// published test's questions, sections, times or minutes. Nothing where there is no edge service. `now`: people are
// writing and wait for it.
export async function queuePack(assessmentId: string, status?: string, now = false): Promise<void> {
  if (status === 'draft' || !hasEdge()) return;
  const data: PackPaperJob = { assessmentId };
  await queueRecompute(
    (jobId, delay) => computeQueue().add('packPaper', data, { jobId, delay: now ? 0 : delay }),
    computeQueue(),
    `pack-${assessmentId}`,
  );
}

// A test that draws from a bank is packed once more shortly before it opens, so a bank question put right after it
// was published is drawn as it is then.
const REPACK_MS = 10 * 60_000;
export async function queuePackBefore(assessmentId: string, opensAt: Date): Promise<void> {
  const data: PackPaperJob = { assessmentId };
  const delay = opensAt.getTime() - REPACK_MS - Date.now();
  if (delay <= 0) return;
  await computeQueue().add('packPaper', data, { jobId: `pack-${assessmentId}-${opensAt.getTime()}`, delay });
}

// M20c (EXM-06): the ticket on someone's device outlives their place in a test, so the rooms are told who lost it: after
// a change to who takes a test, or to someone's group, course or place in the workspace.
export async function queueTakenOut(what: { assessmentIds: readonly string[] } | { userIds: readonly string[] }) {
  if (!hasEdge()) return;
  const at = Date.now();
  const jobs: TakenOutJob[] =
    'assessmentIds' in what
      ? what.assessmentIds.map((assessmentId) => ({ at, assessmentId }))
      : Array.from({ length: Math.ceil(what.userIds.length / 500) }, (_, i) => ({
          at,
          userIds: what.userIds.slice(500 * i, 500 * (i + 1)),
        }));
  await computeQueue().addBulk(jobs.map((data) => ({ name: 'takenOut' as const, data })));
}

// COM-03, M23: tell a course's students of a published assessment, or whoever took a test of its results: once each, as
// neither is published twice.
export async function queuePublished(
  kind: 'assessmentPublished' | 'resultsPublished',
  assessmentId: string,
): Promise<void> {
  await mailQueue().add('fanout', { kind, assessmentId }, { jobId: `${kind}-${assessmentId}` });
}

// M20b (TST-02): tell those a published standalone test is given to. Whoever was told before is not told again
// (the worker looks for their notice), so it is asked for at publishing and after every change to who takes it.
export async function queueTestGiven(assessmentId: string): Promise<void> {
  await mailQueue().add(
    'fanout',
    { kind: 'testGiven', assessmentId },
    { jobId: `test-given-${assessmentId}-${Date.now()}` },
  );
}

// M20b (TST-06): tell the people and groups a second chance names.
export async function queueTestChance(assessmentId: string, chanceId: string): Promise<void> {
  await mailQueue().add('fanout', { kind: 'testChance', assessmentId, chanceId }, { jobId: `test-chance-${chanceId}` });
}

// M20b (TST-08): the notice of the day before, once for a test: the sweep claims the test first.
export async function queueTestTomorrow(assessmentId: string): Promise<void> {
  await mailQueue().add('fanout', { kind: 'testTomorrow', assessmentId }, { jobId: `test-tomorrow-${assessmentId}` });
}

// M08: one course of a "Lock the complete courses" run.
export async function queueLockOffering(job: LockOfferingJob): Promise<void> {
  await computeQueue().add('lockOffering', job, { jobId: `lock-${job.syncRunId}-${job.offeringId}` });
}

// M08: a batch's grade sheets; one run at a time per batch and term (the action checks), so the run names it.
export async function queueGradeSheets(job: GradeSheetsJob): Promise<void> {
  await computeQueue().add('gradeSheets', job, { jobId: `gs-${job.syncRunId}` });
}

// M03c T2: each control is its own job (no id), and the job reads the class as it is when it runs.
export async function queueLiveControl(job: LiveControlJob, delayMs = 0): Promise<void> {
  await computeQueue().add('liveControl', job, {
    attempts: 3,
    backoff: { type: 'fixed', delay: 2_000 },
    delay: delayMs,
  });
}
