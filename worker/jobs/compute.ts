import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import mongoose, { type Types } from 'mongoose';
import {
  correctionFor,
  gradableOf,
  handInAttempts,
  settle,
  totalOf,
  uncorrected,
  type Score,
} from '@/lib/data/attempts';
import { expireTags } from '@/lib/cache-tags';
import { rollUpPlatformDay, rollUpWorkspaceDay } from '@/lib/data/activity';
import { recomputeAttainment } from '@/lib/data/attainment';
import { recomputeCompletion } from '@/lib/data/completion';
import { workOutGradeSheets } from '@/lib/data/grade-sheets';
import { recomputeInternalMarks } from '@/lib/data/internal-marks';
import { settleRecordings } from '@/lib/data/recordings';
import { lockForRun } from '@/lib/data/locks';
import { addEngagement, snapshotEngagement, type EngagementRow } from '@/lib/data/engagement';
import { notify } from '@/lib/data/notify';
import { csvItem, fits, paragraph, recountMarks, storedItem } from '@/lib/data/questions';
import { releaseResults } from '@/lib/data/results';
import { modulesOf } from '@/lib/data/workspaces';
import { countedAttempt, lastClose, windowState } from '@/lib/domain/attempts';
import { tomorrowFromEvening } from '@/lib/domain/time';
import { deriveAttendance } from '@/lib/domain/attendance';
import { codeItemMarks, testStatus } from '@/lib/domain/code';
import { withCorrection } from '@/lib/domain/corrections';
import { histogram, itemAnalysis, rankAll, type ItemRow } from '@/lib/domain/results';
import { plainText } from '@/lib/domain/rich-text';
import { roundHalfUp } from '@/lib/domain/round';
import { similarPairs } from '@/lib/domain/similarity';
import { assessmentPath } from '@/lib/domain/test-links';
import { filesToDelete } from '@/lib/domain/uploads';
import { ladderNow } from '@/lib/domain/video';
import { draftQuestions } from '@/lib/integrations/ai';
import { closeRoom, muteMicrophone, roomPeople, setRights, tell } from '@/lib/integrations/live';
import { runProgram } from '@/lib/integrations/code-runner';
import { paperOf, readOnce } from '@/lib/data/papers';
import { awaitsSittings } from '@/lib/data/sittings';
import { deleteObjects, dropParts, headSize } from '@/lib/integrations/storage';
import { formatDateTime } from '@/lib/format';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { Attendance } from '@/lib/models/attendance';
import { BankItem } from '@/lib/models/bank-item';
import { Course } from '@/lib/models/course';
import { Enrollment } from '@/lib/models/enrollment';
import { Lesson } from '@/lib/models/lesson';
import { LiveSession } from '@/lib/models/live-session';
import { Offering } from '@/lib/models/offering';
import { Setting } from '@/lib/models/setting';
import { Submission } from '@/lib/models/submission';
import { NO_ID } from '@/lib/models/tenant';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { TestStats } from '@/lib/models/test-stats';
import { Upload } from '@/lib/models/upload';
import { User } from '@/lib/models/user';
import {
  computeQueue,
  forEachWorkspace,
  queueAttainment,
  queueEngagementSnapshot,
  queuePackage,
  queueInternalMarks,
  queueLiveFinalize,
  queueRelease,
  queueSeriesSummary,
  queueTestTomorrow,
  queueTestStats,
  type ComputeName,
} from '@/lib/queue';
import { ASSESSMENT_LIMITS, RESULT_LIMITS, type RunStatus } from '@/lib/schemas/assessment';
import { BANK_LIMITS, BankCsvRow } from '@/lib/schemas/bank';
import { RichTextDoc } from '@/lib/schemas/common';
import {
  AssessmentSweepJob,
  AttainmentJob,
  DraftQuestionsJob,
  EngagementNightlyJob,
  EngagementSnapshotJob,
  ExpireTagsJob,
  FinalizeLiveJob,
  GradeCodeJob,
  GradeSheetsJob,
  InternalMarksJob,
  InternalMarksNightlyJob,
  LiveControlJob,
  LiveSweepJob,
  LockOfferingJob,
  MakeExportJob,
  MakeTestFileJob,
  PackageSweepJob,
  ProctorRetentionJob,
  ReleaseFilesJob,
  RunInviteJob,
  TermClassesJob,
  SeatStudentsJob,
  MoveRecordsJob,
  ActivityDayJob,
  PackPaperJob,
  TakenOutJob,
  DecideLateJob,
  RemarkJob,
  ReminderJob,
  SeriesSummaryJob,
  TestStatsJob,
  CourseCertificateJob,
  CourseCompletionJob,
  StoreFulfilJob,
  StoreInvoiceJob,
  StorePayoutsJob,
  StoreRefundJob,
  StoreSweepJob,
  AccessNoticeJob,
  RefundWorkspaceJob,
  UploadSweepJob,
} from '@/lib/schemas/jobs';
import { ALL_RIGHTS, breakoutRoomName } from '@/lib/schemas/live';
import { SETTINGS } from '@/lib/schemas/settings';
import { jobWorkspace, workspaceInScope } from '@/lib/tenancy';
import { runInWorkspace } from '@/worker/gate';
import { clearExports, makeExport } from '@/worker/jobs/exports';
import { ingestSittings } from '@/worker/jobs/ingest-sittings';
import {
  courseCertificate,
  storeFulfil,
  storeInvoice,
  storePayouts,
  storeRefund,
  accessNotice,
  accessNoticeAll,
  refundWorkspace,
  storeSweep,
  storeSweepAll,
} from '@/worker/jobs/store';
import { moveRecords } from '@/worker/jobs/move-records';
import { runInvite } from '@/worker/jobs/run-invite';
import { seatStudents, termClasses } from '@/worker/jobs/classes';
import { packPaper } from '@/worker/jobs/pack-paper';
import { takenOut } from '@/worker/jobs/taken-out';
import { decideLateJob } from '@/worker/jobs/late-answers';
import { remark } from '@/worker/jobs/remark';
import { findReminders, reminderCheck, reminderDigest } from '@/worker/jobs/reminders';
import { seriesSummary } from '@/worker/jobs/series-summary';
import { makeTestFile } from '@/worker/jobs/test-files';

type ComputeData =
  | FinalizeLiveJob
  | LiveSweepJob
  | LiveControlJob
  | AssessmentSweepJob
  | PackageSweepJob
  | UploadSweepJob
  | ExpireTagsJob
  | ProctorRetentionJob
  | GradeCodeJob
  | TestStatsJob
  | RemarkJob
  | DecideLateJob
  | SeriesSummaryJob
  | MoveRecordsJob
  | ActivityDayJob
  | MakeExportJob
  | MakeTestFileJob
  | DraftQuestionsJob
  | InternalMarksJob
  | InternalMarksNightlyJob
  | LockOfferingJob
  | GradeSheetsJob
  | AttainmentJob
  | EngagementSnapshotJob
  | EngagementNightlyJob;
type Ops = Parameters<typeof Attendance.bulkWrite>[0];

const MINUTE_MS = 60_000;

// (ATT-03, LIV-04). The claim and every write commit together: a crash rolls the claim back so the retry
// redoes the work, and a second run finds nothing to claim.
async function finalizeLiveSession({ sessionId }: FinalizeLiveJob): Promise<void> {
  // getSettings is cached for the web process; the worker reads the key itself.
  const stored = await Setting.findOne({ key: 'attendance' }, { value: 1 }).lean();
  const { liveThresholdPct } = SETTINGS.attendance.schema.parse(stored?.value ?? {});
  const { students, offeringId } = await mongoose.connection.transaction(async (session) => {
    const live = await LiveSession.findOneAndUpdate(
      { _id: sessionId, status: 'ended', finalizedAt: null },
      { $set: { finalizedAt: new Date() } },
      { session, projection: { offeringId: 1, kind: 1, startedAt: 1, endedAt: 1, attendanceMode: 1 } },
    ).lean();
    // Already finalized, or a class that never started: no attendance. A project review's class (M07) is one team's, so
    // it is finalized without attendance rows that would count against the rest of the class; a meeting (M03c T4) takes
    // none.
    if (!live?.startedAt || !live.endedAt || !live.offeringId || live.kind !== 'class') {
      return { students: 0, offeringId: null };
    }
    const { startedAt, endedAt, offeringId, attendanceMode } = live;
    const [enrolled, rows] = await Promise.all([
      Enrollment.distinct('studentId', { offeringId, status: 'active' }).session(session),
      Attendance.find({ sessionId }, { studentId: 1, presence: 1 }).session(session).lean(),
    ]);
    const presence = new Map(
      rows.map((row) => [
        String(row.studentId),
        row.presence.map(({ joinedAt, leftAt }) => ({ joinedAt, leftAt: leftAt ?? null })),
      ]),
    );
    const ops: Ops = [];
    const engagement: EngagementRow[] = [];
    for (const studentId of enrolled) {
      const key = { sessionId, studentId };
      const derived = deriveAttendance(presence.get(String(studentId)) ?? [], startedAt, endedAt, liveThresholdPct);
      ops.push({
        updateOne: {
          filter: key,
          update: {
            $set: { presenceSec: derived.presenceSec },
            $setOnInsert: { offeringId, source: 'derived', presence: [], focusedSec: 0 },
          },
          upsert: true,
        },
      });
      // AC-M03-03: a teacher's mark is never overwritten. In a manual class only unmarked students get a status.
      ops.push({
        updateOne:
          attendanceMode === 'derived'
            ? { filter: { ...key, source: { $ne: 'manual' } }, update: { $set: { status: derived.status } } }
            : { filter: { ...key, status: { $exists: false } }, update: { $set: { status: 'absent' } } },
      });
      engagement.push({
        offeringId: String(offeringId),
        studentId: String(studentId),
        at: startedAt,
        inc: { liveSec: derived.presenceSec },
      });
    }
    // Ordered, so each student's row exists before its status is set.
    if (ops.length > 0) await Attendance.bulkWrite(ops, { session });
    await addEngagement(engagement, session);
    return { students: enrolled.length, offeringId };
  });
  log.info('live session finalized', { sessionId, students });
  // The theory attendance part follows the finalized classes.
  if (offeringId) await queueInternalMarks(String(offeringId));
}

// The hourly scheduler `liveSweep`: classes nobody ended, and ended classes whose finalize never ran.
async function liveSweep(now: Date): Promise<void> {
  const overdue = await LiveSession.find(
    { status: 'live', scheduledEnd: { $lt: new Date(now.getTime() - 30 * MINUTE_MS) } },
    { roomName: 1, scheduledEnd: 1 },
  )
    .limit(100)
    .lean();
  for (const { _id, roomName, scheduledEnd } of overdue) {
    await closeRoom(roomName);
    await LiveSession.updateOne({ _id, status: 'live' }, { $set: { status: 'ended', endedAt: scheduledEnd } });
  }
  const unfinalized = await LiveSession.find(
    { status: 'ended', finalizedAt: null, endedAt: { $lt: new Date(now.getTime() - 10 * MINUTE_MS) } },
    { _id: 1 },
  )
    .limit(100)
    .lean();
  for (const { _id } of [...overdue, ...unfinalized]) await queueLiveFinalize(String(_id));
  log.info('live sweep', { ended: overdue.length, finalizing: unfinalized.length });
}

// M03c T7: the breakout rooms close once everyone was due back. A job queued for an earlier time limit that a host
// cut shorter, or one that comes twice, finds them closed.
async function closeBreakouts(sessionId: string, now: Date): Promise<void> {
  const live = await LiveSession.findOne(
    { _id: sessionId, 'breakout.closedAt': null, 'breakout.closesAt': { $lte: now } },
    { roomName: 1, breakout: 1 },
  ).lean();
  if (!live?.breakout) return;
  for (let room = 1; room <= live.breakout.rooms; room++) await closeRoom(breakoutRoomName(live.roomName, room));
  await LiveSession.updateOne({ _id: sessionId, 'breakout.closedAt': null }, { $set: { 'breakout.closedAt': now } });
}

// M03c T2: once the class has ended there is no room to change.
async function liveControl(job: LiveControlJob): Promise<void> {
  if (job.op === 'closeBreakouts') return closeBreakouts(job.sessionId, new Date());
  if (job.op === 'settleRecordings') return settleRecordings(job.sessionId, new Date());
  const live = await LiveSession.findOne(
    { _id: job.sessionId, status: 'live' },
    { roomName: 1, studentsMay: 1 },
  ).lean();
  if (!live) return;
  const people = await roomPeople(live.roomName);
  if (job.op === 'rights') {
    const rights = { ...ALL_RIGHTS, ...live.studentsMay };
    await Promise.all(people.filter((p) => !p.host).map((p) => setRights(live.roomName, p.identity, rights)));
    return;
  }
  const others = people.filter((p) => p.identity !== job.byId);
  await Promise.all(others.map((p) => muteMicrophone(live.roomName, p.identity, p.microphones)));
  if (others.length > 0) {
    await tell(
      live.roomName,
      'notice',
      `${job.byName} muted everyone`,
      others.map((p) => p.identity),
    );
  }
}

// The hourly scheduler `assessmentSweep` (M04 T8): the 24-hour reminder (COM-03) to students who have not
// handed in (for a standalone test, those its links let in, M04b), claimed once per assessment by `dueNotifiedAt`; then every attempt whose deadline passed more than five
// minutes ago (a closed tab) is handed in, in batches, through the same path as the student's Submit.
async function assessmentSweep(now: Date): Promise<void> {
  const due = await Assessment.find(
    {
      status: 'published',
      closesAt: { $gt: now, $lte: new Date(now.getTime() + 24 * 60 * MINUTE_MS) },
      dueNotifiedAt: null,
    },
    { offeringId: 1, title: 1, closesAt: 1 },
  )
    .limit(100)
    .lean();
  let reminded = 0;
  for (const assessment of due) {
    const claimed = await Assessment.updateOne(
      { _id: assessment._id, dueNotifiedAt: null },
      { $set: { dueNotifiedAt: now } },
    );
    if (claimed.modifiedCount === 0) continue;
    const offeringId = assessment.offeringId ? String(assessment.offeringId) : null;
    const [takers, handedIn, offering] = await Promise.all([
      offeringId
        ? Enrollment.distinct('studentId', { offeringId, status: 'active' })
        : TestGrant.distinct('userId', { assessmentId: assessment._id }),
      Submission.distinct('studentId', { assessmentId: assessment._id, status: { $in: ['submitted', 'graded'] } }),
      offeringId ? Offering.findById(offeringId, { title: 1 }).lean() : null,
    ]);
    const done = new Set(handedIn.map(String));
    const title = `Due ${formatDateTime(assessment.closesAt)}: ${assessment.title}${offering ? ` (${offering.title})` : ''}`;
    await notify(
      takers.map(String).filter((id) => !done.has(id)),
      {
        kind: 'assessment.dueSoon',
        title,
        href: assessmentPath(offeringId, String(assessment._id)),
      },
    );
    reminded++;
  }
  // M20b (TST-08): from six in the evening, the standalone tests that open tomorrow, each claimed once: everyone who
  // can take one is told to sign in today. Not where tests are off.
  const tomorrow = tomorrowFromEvening(now);
  let toldOf = 0;
  if (tomorrow && (await modulesOf(await workspaceInScope())).includes('tests')) {
    const opening = await Assessment.find(
      {
        offeringId: null,
        status: 'published',
        closesAt: { $gt: tomorrow.from },
        opensAt: { $gte: tomorrow.from, $lt: tomorrow.to },
        reminderSentAt: null,
      },
      { _id: 1 },
    )
      .limit(100)
      .lean();
    for (const test of opening) {
      const claimed = await Assessment.updateOne(
        { _id: test._id, reminderSentAt: null },
        { $set: { reminderSentAt: now } },
        { timestamps: false },
      );
      if (claimed.modifiedCount === 0) continue;
      await queueTestTomorrow(String(test._id));
      toldOf++;
    }
  }
  let handedIn = 0;
  for (let batch = 0; batch < 20; batch++) {
    const expired = await Submission.find(
      { status: 'in_progress', deadlineAt: { $lt: new Date(now.getTime() - 5 * MINUTE_MS) } },
      { _id: 1 },
    )
      .limit(500)
      .lean();
    if (expired.length === 0) break;
    handedIn += await handInAttempts(
      expired.map((s) => String(s._id)),
      now,
    );
    if (expired.length < 500) break;
  }
  // TP-11: a test whose rule publishes its results does so once it has closed, nobody is writing and every hand-in
  // is marked; the audit log names whoever chose the rule. At most 100 tests are looked at a run. M08: a locked
  // course's results wait for an unlock; its tests are passed over and do not count toward the 100.
  const closed = Assessment.find({ 'results.release': 'on_close', status: 'published', closesAt: { $lte: now } })
    .select({
      title: 1,
      offeringId: 1,
      opensAt: 1,
      closesAt: 1,
      lateUntil: 1,
      results: 1,
      createdBy: 1,
      pack: 1,
      'chances.closesAt': 1,
      'extraTime.minutes': 1,
      minutes: 1,
      endedAt: 1,
    })
    .lean()
    .cursor();
  const locked = new Map<string, boolean>();
  let looked = 0;
  let released = 0;
  for await (const test of closed) {
    const offeringId = test.offeringId ? String(test.offeringId) : null;
    if (offeringId && !locked.has(offeringId)) {
      locked.set(offeringId, Boolean(await Offering.exists({ _id: offeringId, lockedAt: { $ne: null } })));
    }
    if (offeringId && locked.get(offeringId)) continue;
    if (++looked > 100) break;
    const state = windowState({
      now,
      opensAt: test.opensAt,
      closesAt: test.closesAt,
      lateUntil: test.lateUntil ?? null,
    });
    if (state !== 'closed') continue;
    // M20b (TST-06): not while a second chance is still to be taken: its student would see the answers first.
    const last = lastClose(test);
    // M20c: nor while a sheet handed in at the edge is still on its way.
    if (last > now || awaitsSittings(test)) continue;
    if (await Submission.exists({ assessmentId: test._id, status: { $in: ['in_progress', 'submitted'] } })) continue;
    const actor = String(test.results?.setBy ?? test.createdBy);
    if (await releaseResults(test, actor, now, 'Published by its release rule')) released++;
  }
  log.info('assessment sweep', { reminded, toldOf, handedIn, released });
}

// The daily scheduler `proctorRetention` (M04b TP-08): the camera snapshots of tests whose results went out
// more than `snapshotRetentionDays` ago are deleted from storage, then from their attempts, and the test is marked
// done. Storage goes first, so a crash between the two only repeats a deletion.
async function proctorRetention(now: Date): Promise<void> {
  const stored = await Setting.findOne({ key: 'proctoring' }, { value: 1 }).lean();
  const { snapshotRetentionDays } = SETTINGS.proctoring.schema.parse(stored?.value ?? {});
  const tests = await Assessment.find(
    {
      'proctoring.camera': true,
      snapshotsDeletedAt: null,
      resultsPublishedAt: { $lt: new Date(now.getTime() - snapshotRetentionDays * 24 * 60 * MINUTE_MS) },
    },
    { _id: 1 },
  )
    .limit(50)
    .lean();
  let deleted = 0;
  for (const test of tests) {
    // At most PROCTOR_LIMITS.snapshots keys per attempt, so a batch of 100 attempts is at most 24,000 keys.
    for (let batch = 0; batch < 1000; batch++) {
      const attempts = await Submission.find(
        { assessmentId: test._id, 'proctor.snapshots.0': { $exists: true } },
        { proctor: 1 },
      )
        .limit(100)
        .lean();
      if (attempts.length === 0) break;
      const keys = attempts.flatMap((attempt) => attempt.proctor?.snapshots.map((snapshot) => snapshot.key) ?? []);
      await deleteObjects(keys);
      await Submission.updateMany(
        { _id: { $in: attempts.map((attempt) => attempt._id) } },
        { $set: { 'proctor.snapshots': [] } },
      );
      deleted += keys.length;
    }
    await Assessment.updateOne({ _id: test._id }, { $set: { snapshotsDeletedAt: now } });
  }
  log.info('proctor retention', { tests: tests.length, deleted });
}

// `compute/gradeCode` (TP-09, LAB-05): each answered code question of a handed-in attempt is run on all its
// tests, hidden ones too, as one program (M20d: compiled once), and marked by the weight of the tests it passed; an
// unanswered one scores 0, and one in a language the setting no longer has fails every test. A mark a grader gave stays. Results and marks replace the
// last run's, so a repeat changes nothing; the write is guarded by the attempt's `updatedAt`, so a grader saving at the
// same moment makes this read again. A runner failure throws, and BullMQ retries.
async function gradeCode({ submissionId }: GradeCodeJob): Promise<void> {
  const stored = await Setting.findOne({ key: 'codeRunner' }, { value: 1 }).lean();
  const { languages } = SETTINGS.codeRunner.schema.parse(stored?.value ?? {});
  const attempt = await Submission.findById(submissionId, { status: 1, paperId: 1, paper: 1, answers: 1 }).lean();
  if (!attempt || attempt.status === 'in_progress') return;
  const [paper] = await paperOf([attempt]);
  // One program for each answered code question, with every test of it as an input; four at a time at most.
  const asked = paper.flatMap((item) => {
    const answer = item.type === 'code' && item.code ? attempt.answers?.[String(item._id)]?.code : undefined;
    if (item.type !== 'code' || !item.code || !answer || answer.source.trim() === '') return [];
    const language = item.code.languages.includes(answer.language)
      ? languages.find((key) => key === answer.language)
      : undefined;
    return [{ item, code: item.code, source: answer.source, language }];
  });
  const results: {
    itemId: Types.ObjectId;
    testCaseId: Types.ObjectId;
    status: RunStatus;
    timeMs: number | null;
    memoryKb: number | null;
  }[] = [];
  for (let at = 0; at < asked.length; at += 4) {
    const round = await Promise.all(
      asked.slice(at, at + 4).map(async ({ item, code, source, language }) => {
        // A language no longer offered is not run.
        const result = language
          ? await runProgram({
              language,
              source,
              timeLimitSec: code.timeLimitSec,
              memoryKb: code.memoryKb,
              inputs: code.testCases.map((test) => test.input),
              urgency: 'later',
            })
          : null;
        const rows = language === 'sql' ? { ordered: code.rowOrder ?? false } : undefined;
        return code.testCases.map((test, i) => {
          const run = result?.compiled ? result.runs[i] : undefined;
          const status: RunStatus = run
            ? testStatus(run.status, run.stdout, test.expected, rows)
            : result
              ? 'compile_error'
              : 'internal_error';
          return {
            itemId: item._id,
            testCaseId: test._id,
            status,
            timeMs: run?.timeMs ?? null,
            memoryKb: run?.memoryKb ?? null,
          };
        });
      }),
    );
    results.push(...round.flat());
  }
  const codeMarks = new Map(
    paper.flatMap((item) =>
      item.type === 'code' && item.code
        ? [
            [
              String(item._id),
              codeItemMarks(
                item.maxMarks,
                item.code.testCases.map((test) => ({
                  weight: test.weight,
                  passed: results.some(
                    (r) => r.itemId.equals(item._id) && r.testCaseId.equals(test._id) && r.status === 'accepted',
                  ),
                })),
              ),
            ] as const,
          ]
        : [],
    ),
  );
  for (let round = 0; round < 3; round++) {
    const current = await Submission.findById(submissionId, {
      assessmentId: 1,
      offeringId: 1,
      status: 1,
      paper: 1,
      scores: 1,
      proctor: 1,
      updatedAt: 1,
    }).lean();
    if (!current || current.status === 'in_progress') return;
    const rules = await Assessment.findById(current.assessmentId, { proctoring: 1, corrections: 1 }).lean();
    const scores: Record<string, Score> = { ...current.scores };
    for (const [itemId, marks] of codeMarks) {
      // A mark a grader gave stays. M20b: a correction of the test still decides what the question is worth.
      const kept = uncorrected(scores[itemId]);
      const item = paper.find((i) => String(i._id) === itemId);
      if (!item || (kept && kept.by !== 'auto')) continue;
      const score = settle({ marks, by: 'auto' }, item, correctionFor(item, rules?.corrections), null);
      if (score) scores[itemId] = score;
    }
    const total = totalOf(current.paper, scores, rules?.proctoring, current.proctor);
    const now = new Date();
    const written = await Submission.updateOne(
      { _id: submissionId, status: { $ne: 'in_progress' }, updatedAt: current.updatedAt },
      {
        $set: {
          results,
          scores,
          total,
          status: total === null ? 'submitted' : 'graded',
          codeGradedAt: now,
          ...(total === null ? {} : { gradedAt: now }),
        },
      },
    );
    if (written.matchedCount > 0) {
      log.info('code graded', { submissionId, tests: results.length });
      // Marks changed after the results went out: ranks follow.
      const test = await Assessment.findById(current.assessmentId, { status: 1 }).lean();
      if (test?.status === 'results_published') {
        await queueTestStats(String(current.assessmentId));
        if (current.offeringId) {
          await queueInternalMarks(String(current.offeringId));
          await queueAttainment(String(current.offeringId));
        }
      }
      return;
    }
  }
  throw new Error('The attempt kept changing while its code was marked; the job will try again.');
}

const plainOf = (value: unknown) => {
  const doc = RichTextDoc.safeParse(value);
  return doc.success ? plainText(doc.data) : '';
};
const titleOf = (prompt: unknown) => {
  const text = plainOf(prompt).replace(/\s+/g, ' ').trim();
  return (text.length > 117 ? `${text.slice(0, 116)}…` : text) || 'Question';
};

type StatsRow = {
  _id: Types.ObjectId;
  scores: Record<string, { marks: number } | undefined>;
  paperId: Types.ObjectId | null;
  paper: Parameters<typeof paperOf>[0][number]['paper'];
  picks: { k: string; optionId?: Types.ObjectId; truth?: boolean }[];
};

// `compute/testStats` (TP-11): a test's results over each taker's counted attempt — rank and percentile
// on those attempts (cleared on the others), the histogram, item analysis (a drawn question by its bank id, across
// papers), alike written and code answers, and the leaderboard — into `testStats`, rebuilt whole, so a repeat writes
// the same. Attempts are read slim and in batches, and the papers they name once for the job (M20b); no sheet is held
// longer than its batch and what is written goes 1,000 at a time, so 50,000 takers fit (M23, INS-05). It also counts how
// often each bank question was drawn and adds the change to the bank's "Used" count, which starting an attempt no longer
// writes (TST-08).
async function testStats({ assessmentId }: TestStatsJob): Promise<void> {
  const test = await Assessment.findById(assessmentId, {
    offeringId: 1,
    attemptPolicy: 1,
    maxMarks: 1,
    items: 1,
    sections: 1,
    corrections: 1,
  }).lean();
  if (!test) return;
  const attempts = await Submission.find(
    { assessmentId: test._id, status: { $ne: 'in_progress' } },
    { studentId: 1, attemptNo: 1, status: 1, total: 1 },
  ).lean();
  const byStudent = Map.groupBy(attempts, (attempt) => String(attempt.studentId));
  // From the highest total down, as the item analysis and the leaderboard take them.
  const counted = [...byStudent.values()]
    .flatMap((mine) => countedAttempt(mine, test.attemptPolicy) ?? [])
    .sort((a, b) => b.total - a.total);
  const pctOf = (total: number) => (test.maxMarks > 0 ? roundHalfUp((100 * total) / test.maxMarks, 2) : 0);

  const ranks = rankAll(counted.map((attempt) => ({ id: String(attempt._id), total: attempt.total })));
  // What this job writes on attempts is worked out from them, so it leaves their `updatedAt` alone: a scorecard made
  // since stays current until the marks change (TP-12), and `computedAt` dates the ranks.
  const derived = { timestamps: false };
  await Submission.updateMany(
    { assessmentId: test._id, rank: { $ne: null } },
    { $set: { rank: null, percentile: null } },
    derived,
  );
  for (let at = 0; at < counted.length; at += 1_000) {
    await Submission.bulkWrite(
      counted.slice(at, at + 1_000).map((attempt) => ({
        updateOne: { filter: { _id: attempt._id }, update: { $set: { ...ranks.get(String(attempt._id)) } } },
      })),
      derived,
    );
  }

  const analysis = itemAnalysis();
  const meta = new Map<
    string,
    {
      type: string;
      sectionId: Types.ObjectId | null;
      coIds: Types.ObjectId[];
      right: string | null;
      options: Map<string, string>;
    }
  >();
  const read = readOnce();
  for (let at = 0; at < counted.length; at += 500) {
    const ids = counted.slice(at, at + 500).map((attempt) => attempt._id);
    const found = await Submission.aggregate<StatsRow>([
      { $match: { _id: { $in: ids } } },
      {
        $project: {
          scores: 1,
          paperId: 1,
          paper: 1,
          picks: {
            $map: {
              input: { $objectToArray: { $ifNull: ['$answers', {}] } },
              as: 'a',
              in: { k: '$$a.k', optionId: '$$a.v.optionId', truth: '$$a.v.truth' },
            },
          },
        },
      },
    ]);
    const sheetOf = new Map(found.map((doc) => [String(doc._id), doc]));
    const docs = ids.flatMap((id) => sheetOf.get(String(id)) ?? []);
    const papers = await paperOf(docs, read);
    for (const [n, doc] of docs.entries()) {
      const picks = new Map(doc.picks.map((pick) => [pick.k, pick]));
      const items: Record<string, ItemRow[string]> = {};
      for (const item of papers[n]) {
        const score = doc.scores?.[String(item._id)];
        // M20b (TST-04): a question left out is no part of the analysis; one put right is judged by the key that
        // now holds, and by none when more than one option is right.
        const correction = correctionFor(item, test.corrections);
        if (!score || correction?.kind === 'leave_out') continue;
        const keyed = withCorrection(gradableOf(item), correction);
        const key = String(item.bankItemId ?? item._id);
        const pick = picks.get(String(item._id));
        const picked =
          item.type === 'mcq' && pick?.optionId
            ? String(pick.optionId)
            : item.type === 'true_false' && typeof pick?.truth === 'boolean'
              ? String(pick.truth)
              : null;
        items[key] = { earned: item.maxMarks > 0 ? Math.min(1, Math.max(0, score.marks / item.maxMarks)) : 0, picked };
        if (!meta.has(key)) {
          meta.set(key, {
            type: item.type,
            sectionId: item.sectionId ?? null,
            coIds: item.coIds,
            right:
              item.type === 'mcq' && keyed.answer?.optionId && !keyed.accept?.length
                ? keyed.answer.optionId
                : item.type === 'true_false' && typeof keyed.answer?.truth === 'boolean'
                  ? String(keyed.answer.truth)
                  : null,
            options: new Map([
              ...(item.options ?? []).map((option): [string, string] => [String(option._id), option.text]),
              ['true', 'True'],
              ['false', 'False'],
            ]),
          });
        }
      }
      analysis.add(items);
    }
  }
  const analysed = analysis.stats((key) => meta.get(key)?.right ?? null);
  const fixed = new Map(test.items.map((item) => [String(item._id), item.prompt]));
  const drawn = await BankItem.find(
    { _id: { $in: [...meta.keys()].filter((key) => !fixed.has(key)) } },
    { prompt: 1 },
  ).lean();
  const prompts = new Map([...fixed, ...drawn.map((doc): [string, unknown] => [String(doc._id), doc.prompt])]);
  const sectionTitle = new Map(test.sections.map((section) => [String(section._id), section.title]));

  // Alike answers to the test's own written and code questions (drawn ones are all marked automatically), at most
  // 600 answers a question.
  const alike = new Map<string, { submissionId: Types.ObjectId; itemId: Types.ObjectId; score: number }[]>();
  const countedIds = counted.map((attempt) => attempt._id);
  for (const item of test.items) {
    if (item.type !== 'text' && item.type !== 'code') continue;
    const path = `answers.${String(item._id)}`;
    const answered = await Submission.aggregate<{
      _id: Types.ObjectId;
      answer: { code?: { source?: string }; text?: unknown };
    }>([
      { $match: { _id: { $in: countedIds }, [path]: { $exists: true } } },
      { $limit: 600 },
      { $project: { answer: `$${path}` } },
    ]);
    const texts = answered.flatMap((doc) => {
      const text = item.type === 'code' ? (doc.answer.code?.source ?? '') : plainOf(doc.answer.text);
      return text ? [{ id: String(doc._id), text }] : [];
    });
    for (const pair of similarPairs(texts)) {
      for (const [one, other] of [
        [pair.a, pair.b],
        [pair.b, pair.a],
      ]) {
        const list = alike.get(one) ?? [];
        list.push({ submissionId: new mongoose.Types.ObjectId(other), itemId: item._id, score: pair.score });
        alike.set(one, list);
      }
    }
  }
  await Submission.updateMany(
    { assessmentId: test._id, 'similar.0': { $exists: true } },
    { $set: { similar: [] } },
    derived,
  );
  if (alike.size > 0) {
    await Submission.bulkWrite(
      [...alike].map(([id, list]) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: { similar: list.sort((a, b) => b.score - a.score).slice(0, RESULT_LIMITS.similar) } },
        },
      })),
      derived,
    );
  }

  const top = counted
    .slice(0, RESULT_LIMITS.leaderboard)
    .map((attempt) => ({ attempt, rank: ranks.get(String(attempt._id))?.rank ?? 0 }));
  const people = await User.find({ _id: { $in: top.map((t) => t.attempt.studentId) } }, { name: 1 }).lean();
  const nameOf = new Map(people.map((person) => [String(person._id), person.name]));
  const pcts = counted.map((attempt) => pctOf(attempt.total));
  // Every attempt counts here, not only the counted ones: a question drawn is a question used.
  const drawnNow = test.sections.some((section) => section.draw)
    ? await Submission.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { assessmentId: test._id } },
        { $unwind: '$paper' },
        { $match: { 'paper.paperId': { $gt: NO_ID } } },
        { $group: { _id: '$paper._id', n: { $sum: 1 } } },
      ])
    : [];
  const before = await TestStats.findById(test._id, { drawn: 1 }).lean();
  const was = new Map((before?.drawn ?? []).map((row) => [String(row.bankItemId), row.n]));
  const moved = drawnNow.flatMap((row) => {
    const by = row.n - (was.get(String(row._id)) ?? 0);
    return by === 0 ? [] : [{ updateOne: { filter: { _id: row._id }, update: { $inc: { usedCount: by } } } }];
  });
  const stats = {
    _id: test._id,
    computedAt: new Date(),
    takers: counted.length,
    averagePct: pcts.length > 0 ? roundHalfUp(pcts.reduce((sum, pct) => sum + pct, 0) / pcts.length, 2) : null,
    highestPct: pcts[0] ?? null,
    histogram: histogram(pcts),
    items: [...analysed].slice(0, RESULT_LIMITS.statsItems).map(([key, stat]) => {
      const about = meta.get(key);
      return {
        key: new mongoose.Types.ObjectId(key),
        type: about?.type ?? 'text',
        title: titleOf(prompts.get(key)),
        sectionTitle: about?.sectionId ? (sectionTitle.get(String(about.sectionId)) ?? null) : null,
        coIds: about?.coIds ?? [],
        n: stat.n,
        correctPct: stat.correctPct,
        discrimination: stat.discrimination,
        wrongPick: stat.wrongPick
          ? { text: about?.options.get(stat.wrongPick.optionId) ?? 'Another option', pct: stat.wrongPick.pct }
          : null,
      };
    }),
    flagged: alike.size,
    leaderboard: top.map(({ attempt, rank }) => ({
      studentId: attempt.studentId,
      name: nameOf.get(String(attempt.studentId)) ?? 'Unknown',
      total: attempt.total,
      rank,
    })),
    drawn: drawnNow.map((row) => ({ bankItemId: row._id, n: row.n })),
  };
  // The bank's counts and the numbers they were worked out from are written together, or neither.
  await mongoose.connection.transaction(async (session) => {
    if (moved.length > 0) await BankItem.bulkWrite(moved, { session, timestamps: false });
    await TestStats.replaceOne({ _id: test._id }, stats, { upsert: true, session });
  });
  // M20b (TST-07): the percentiles are written, so the series that hold this test are summed up again.
  if (!test.offeringId) {
    const series = await TestSeries.find({ testIds: test._id, status: 'published' }, { _id: 1 }).limit(100).lean();
    for (const one of series) await queueSeriesSummary(String(one._id));
  }
  log.info('test stats', { assessmentId, takers: counted.length, flagged: alike.size });
}

// `compute/draftQuestions` (TP-10): the AI's drafts into a bank, each checked as an imported CSV row is (one that
// fails is dropped) and kept as an AI draft until a teacher reviews it. Only the topic, the class, the language, the
// chosen outcomes' statements and the level are sent. The teacher is told how it went, a failure included.
// TP-10: drafts into a bank, or straight into a test that is still a draft (each marked until a teacher accepts it).
async function draftBankQuestions(job: DraftQuestionsJob): Promise<void> {
  const { into } = job;
  const test =
    'assessmentId' in into
      ? await Assessment.findById(into.assessmentId, { offeringId: 1, title: 1, items: 1, 'sections._id': 1 }).lean()
      : null;
  const courseId =
    'courseId' in into
      ? into.courseId
      : test?.offeringId
        ? (await Offering.findById(test.offeringId, { courseId: 1 }).lean())?.courseId
        : null;
  const course = courseId ? await Course.findById(courseId, { cos: 1 }).lean() : null;
  const cos = (course?.cos ?? []).filter((co) => job.coIds.includes(String(co._id)));
  const tellTeacher = (title: string) =>
    notify([job.requestedBy], {
      kind: 'bank.drafted',
      title,
      href: test
        ? `${assessmentPath(test.offeringId ? String(test.offeringId) : null, String(test._id))}/edit`
        : job.offeringId
          ? `/courses/${job.offeringId}/bank`
          : 'shared' in into
            ? '/tests/bank?bank=shared'
            : '/tests/bank',
    });
  if ('assessmentId' in into && !test) {
    await tellTeacher(`The test for the AI’s drafts on “${job.topic}” was deleted.`);
    return;
  }
  let drafts;
  try {
    drafts = await draftQuestions({
      topic: job.topic,
      forClass: job.forClass,
      language: job.language,
      count: job.count,
      type: job.type,
      level: job.level,
      cos: cos.map((co) => ({ code: co.code, statement: co.statement })),
    });
  } catch (error) {
    await tellTeacher(`The AI could not draft questions on “${job.topic}” just now. Try again in a few minutes.`);
    throw error;
  }
  const idOf = new Map(cos.map((co) => [co.code, String(co._id)]));
  const items = (drafts ?? []).slice(0, job.count).flatMap((draft) => {
    const row = BankCsvRow.safeParse({
      type: job.type,
      question: draft.question.trim(),
      options: draft.options.map((option) => option.replaceAll('|', '/')).join('|'),
      answer: draft.answer,
      marks: 1,
      negative: 0,
      difficulty: draft.difficulty,
      topic: job.topic,
      bloom: draft.bloom,
      cos: '',
    });
    if (!row.success) return [];
    const coIds = [...new Set(draft.outcomes.flatMap((code) => idOf.get(code.trim().toUpperCase()) ?? []))];
    const explanation = draft.explanation.trim();
    return [storedItem({ ...csvItem(row.data, coIds), explanation: explanation ? paragraph(explanation) : null })];
  });
  let kept: typeof items = [];
  if (test) {
    kept = items.slice(0, Math.max(0, ASSESSMENT_LIMITS.items - test.items.length));
    // M20b: drafts that would make the test too long to keep are not added; the teacher is told none could be used.
    if (!fits(test.items, kept)) kept = [];
    const sectionId = test.sections[0]?._id ?? null;
    // Only while it is a draft, and only with room left: the filter holds both, against a publish or an add meanwhile.
    const written =
      kept.length === 0
        ? null
        : await Assessment.updateOne(
            { _id: test._id, status: 'draft', [`items.${ASSESSMENT_LIMITS.items - kept.length}`]: { $exists: false } },
            { $push: { items: { $each: kept.map((item) => ({ ...item, sectionId, aiDraft: true })) } } },
          );
    if (!written || written.matchedCount === 0) kept = [];
    else await recountMarks(String(test._id));
  } else if (!('assessmentId' in into)) {
    const bank =
      'courseId' in into
        ? { courseId: new mongoose.Types.ObjectId(into.courseId) }
        : 'ownerId' in into
          ? { ownerId: new mongoose.Types.ObjectId(into.ownerId) }
          : { shared: true };
    const room = Math.max(0, BANK_LIMITS.perBank - (await BankItem.countDocuments(bank)));
    kept = items.slice(0, room);
    if (kept.length > 0) {
      await BankItem.insertMany(kept.map((item) => ({ ...bank, ...item, aiDraft: true, createdBy: job.requestedBy })));
    }
  }
  const drafted = `${kept.length} AI draft${kept.length === 1 ? '' : 's'} on “${job.topic}”`;
  await tellTeacher(
    kept.length > 0
      ? test
        ? `${drafted} added to “${test.title}” — review them before publishing`
        : `${drafted} ready to review`
      : items.length > 0 && test
        ? `The AI’s drafts on “${job.topic}” were not added: “${test.title}” was published or is full.`
        : `The AI’s drafts on “${job.topic}” could not be used. Try again, perhaps with a narrower topic.`,
  );
  log.info('ai drafts', {
    into: test ? 'test' : 'bank',
    requested: job.count,
    returned: drafts?.length ?? 0,
    kept: kept.length,
  });
}

// The nightly scheduler `internalMarksNightly`: a safety net under the recomputes that changes queue.
async function internalMarksNightly(): Promise<void> {
  const offerings = Offering.find({ category: 'ugc', status: 'active', lockedAt: null }, { _id: 1 }).lean().cursor();
  let queued = 0;
  for await (const offering of offerings) {
    await queueInternalMarks(String(offering._id));
    queued += 1;
  }
  log.info('internal marks queued', { offerings: queued });
}

// M10: the nightly scheduler `engagementNightly` queues one snapshot a day for every active offering.
async function engagementNightly(now: Date): Promise<void> {
  const offerings = Offering.find({ status: 'active' }, { _id: 1 }).lean().cursor();
  let queued = 0;
  for await (const offering of offerings) {
    await queueEngagementSnapshot(String(offering._id), now);
    queued += 1;
  }
  log.info('engagement snapshots queued', { offerings: queued });
}

// The hourly scheduler `packageSweep` (M22, VID-07): videos that wait with no job to make them, and, where 720p was
// turned on, those made without it, which play as they are until the new ones are whole.
async function packageSweep(): Promise<void> {
  const stored = await Setting.findOne({ key: 'video' }, { value: 1 }).lean();
  const { hd } = SETTINGS.video.schema.parse(stored?.value ?? {});
  const ladder = ladderNow(hd);
  const waiting = { 'stream.status': 'pending' } as const;
  const without = { 'stream.status': 'ready', 'stream.ladder': { $ne: ladder } } as const;
  const lessons = Lesson.find({ kind: 'video', $or: hd ? [waiting, without] : [waiting] }, { fileKey: 1, stream: 1 })
    .lean()
    .cursor();
  for await (const { fileKey, stream } of lessons) {
    if (!fileKey || !stream) continue;
    const first = stream.status === 'pending';
    await queuePackage({ fileKey, ladder: first ? stream.ladder : ladder }, { waiting: first });
  }
}

// `compute/releaseFiles` (M23, INS-02): of the files a lesson let go, those that no lesson of the workspace holds any
// more. A video's pieces go by `media/deletePackage`, which asks the same. M22b: a video goes with its record, and only
// if no lesson took it since the lessons were asked.
async function releaseFiles({ keys }: ReleaseFilesJob): Promise<void> {
  const videos = await Upload.find({ key: { $in: keys } }, { key: 1, takenAt: 1 }).lean();
  const held = await Promise.all([
    Lesson.distinct('fileKey', { fileKey: { $in: keys } }),
    Lesson.distinct('thumbKey', { thumbKey: { $in: keys } }),
    Lesson.distinct('attachments.key', { 'attachments.key': { $in: keys } }),
  ]);
  const free = filesToDelete(keys, held.flat());
  const taken: string[] = [];
  for (const { _id, key, takenAt } of videos.filter((video) => free.includes(video.key))) {
    const { deletedCount } = await Upload.deleteOne({ _id, takenAt });
    if (deletedCount === 0) taken.push(key);
  }
  await deleteObjects(filesToDelete(free, taken));
}

// The daily scheduler `uploadSweep` (M22b, VID-13): the videos that no lesson took. What is not whole after a week goes
// with its record, as the store lets go of its parts by then; if the file is there after all, joined with our own note of
// that lost, it is whole from now on. A whole one goes after two days, by `releaseFiles`, which asks the lessons too: a
// record that is wrong deletes nothing.
async function uploadSweep(now: Date): Promise<void> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);
  const unused = Upload.find(
    { takenAt: null, startedAt: { $lt: daysAgo(2) } },
    { key: 1, uploadId: 1, startedAt: 1, wholeAt: 1 },
  )
    .lean()
    .cursor();
  for await (const { _id, key, uploadId, startedAt, wholeAt } of unused) {
    if (wholeAt) {
      if (wholeAt < daysAgo(2)) await queueRelease([key]);
    } else if (startedAt < daysAgo(7)) {
      if (uploadId) await dropParts(key, uploadId);
      const still = { _id, uploadId, wholeAt: null };
      if ((await headSize(key)) === null) await Upload.deleteOne(still);
      else await Upload.updateOne(still, { $set: { uploadId: null, wholeAt: now } });
    }
  }
}

// M19: the scheduled sweeps run once per active workspace; a scheduler's own run (no workspace) adds those jobs.
const SWEEPS: ReadonlySet<ComputeName> = new Set([
  'liveSweep',
  'assessmentSweep',
  'proctorRetention',
  'internalMarksNightly',
  'engagementNightly',
  'activityDay',
  'packageSweep',
  'uploadSweep',
]);

async function run(job: Job<ComputeData, void, ComputeName>): Promise<void> {
  if (SWEEPS.has(job.name) && !jobWorkspace(job.data)) {
    return forEachWorkspace(job.name, (workspaceId) =>
      computeQueue().add(job.name, {}, { jobId: `${job.name}-${workspaceId}-${job.timestamp}` }),
    );
  }
  // T9: the platform's day reads every workspace's summary; it runs in none. Nor do the hand-ins from the edge (M20c).
  if (job.name === 'platformDay') return rollUpPlatformDay(new Date());
  if (job.name === 'ingestSittings') return ingestSittings(new Date());
  // M21: a run of payouts is the platform's own job: it names no workspace, and works in each that is due in turn.
  if (job.name === 'storePayouts') return storePayouts(StorePayoutsJob.parse(job.data), new Date());
  // M21: the store's sweep visits only the workspaces that have an order waiting.
  if (job.name === 'storeSweep' && !jobWorkspace(job.data)) return storeSweepAll(new Date());
  // M21: the morning's notice of access that ends visits only the workspaces where some does.
  if (job.name === 'accessNotice' && !jobWorkspace(job.data)) return accessNoticeAll(new Date());
  // M23: reminders visit only the workspaces where something is due.
  if ((job.name === 'reminderCheck' || job.name === 'reminderDigest') && !jobWorkspace(job.data)) {
    return findReminders(job.name, new Date());
  }
  return runInWorkspace(job.name, job.data, () => runIn(job));
}

async function runIn(job: Job<ComputeData, void, ComputeName>): Promise<void> {
  if (job.name === 'finalizeLiveSession') return finalizeLiveSession(FinalizeLiveJob.parse(job.data));
  if (job.name === 'liveControl') return liveControl(LiveControlJob.parse(job.data));
  if (job.name === 'assessmentSweep') {
    AssessmentSweepJob.parse(job.data);
    return assessmentSweep(new Date());
  }
  if (job.name === 'gradeCode') return gradeCode(GradeCodeJob.parse(job.data));
  if (job.name === 'testStats') return testStats(TestStatsJob.parse(job.data));
  if (job.name === 'remark') return remark(RemarkJob.parse(job.data), new Date());
  if (job.name === 'decideLate') return decideLateJob(DecideLateJob.parse(job.data));
  if (job.name === 'packPaper') return packPaper(PackPaperJob.parse(job.data));
  if (job.name === 'takenOut') return takenOut(TakenOutJob.parse(job.data));
  if (job.name === 'seriesSummary') return seriesSummary(SeriesSummaryJob.parse(job.data), new Date());
  if (job.name === 'storeFulfil') return storeFulfil(StoreFulfilJob.parse(job.data), new Date());
  if (job.name === 'storeInvoice') return storeInvoice(StoreInvoiceJob.parse(job.data), new Date());
  if (job.name === 'storeRefund') {
    return storeRefund(StoreRefundJob.parse(job.data), new Date(), job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
  if (job.name === 'storeSweep') {
    StoreSweepJob.parse(job.data);
    return storeSweep(new Date());
  }
  if (job.name === 'courseCertificate') return courseCertificate(CourseCertificateJob.parse(job.data), new Date());
  if (job.name === 'accessNotice') {
    AccessNoticeJob.parse(job.data);
    return accessNotice(new Date());
  }
  if (job.name === 'reminderCheck') return reminderCheck(ReminderJob.parse(job.data), new Date());
  if (job.name === 'reminderDigest') return reminderDigest(ReminderJob.parse(job.data), new Date());
  if (job.name === 'refundWorkspace') return refundWorkspace(RefundWorkspaceJob.parse(job.data), new Date());
  if (job.name === 'courseCompletion') {
    const finished = await recomputeCompletion(CourseCompletionJob.parse(job.data).offeringId, new Date());
    if (finished > 0) log.info('course completions settled', { finished });
    return;
  }
  if (job.name === 'activityDay') {
    ActivityDayJob.parse(job.data);
    return rollUpWorkspaceDay(new Date());
  }
  if (job.name === 'moveRecords') return moveRecords(MoveRecordsJob.parse(job.data), new Date());
  if (job.name === 'draftQuestions') return draftBankQuestions(DraftQuestionsJob.parse(job.data));
  if (job.name === 'makeTestFile') {
    return makeTestFile(MakeTestFileJob.parse(job.data), job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
  if (job.name === 'makeExport') {
    return makeExport(MakeExportJob.parse(job.data), job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
  if (job.name === 'proctorRetention') {
    ProctorRetentionJob.parse(job.data);
    return proctorRetention(new Date());
  }
  if (job.name === 'internalMarks') {
    const { offeringId } = InternalMarksJob.parse(job.data);
    const result = await recomputeInternalMarks(offeringId, new Date());
    log.info('internal marks', { offeringId, ...result });
    return;
  }
  if (job.name === 'attainment') {
    const { offeringId, actorId } = AttainmentJob.parse(job.data);
    const result = await recomputeAttainment(offeringId, new Date(), actorId);
    log.info('attainment', { offeringId, ...result });
    return;
  }
  if (job.name === 'internalMarksNightly') {
    InternalMarksNightlyJob.parse(job.data);
    return internalMarksNightly();
  }
  if (job.name === 'engagementSnapshot') {
    const { offeringId } = EngagementSnapshotJob.parse(job.data);
    const result = await snapshotEngagement(offeringId, new Date());
    log.info('engagement snapshot', { offeringId, ...result });
    return;
  }
  if (job.name === 'engagementNightly') {
    EngagementNightlyJob.parse(job.data);
    return engagementNightly(new Date());
  }
  if (job.name === 'lockOffering') return lockForRun(LockOfferingJob.parse(job.data), new Date());
  if (job.name === 'gradeSheets') {
    return workOutGradeSheets(
      GradeSheetsJob.parse(job.data),
      new Date(),
      job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
    );
  }
  if (job.name === 'packageSweep') {
    PackageSweepJob.parse(job.data);
    return packageSweep();
  }
  if (job.name === 'expireTags') return expireTags(ExpireTagsJob.parse(job.data).tags);
  if (job.name === 'releaseFiles') return releaseFiles(ReleaseFilesJob.parse(job.data));
  if (job.name === 'uploadSweep') {
    UploadSweepJob.parse(job.data);
    await clearExports(new Date());
    return uploadSweep(new Date());
  }
  if (job.name === 'runInvite') {
    return runInvite(RunInviteJob.parse(job.data), job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
  if (job.name === 'termClasses') {
    return termClasses(TermClassesJob.parse(job.data), job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  }
  if (job.name === 'seatStudents') return seatStudents(SeatStudentsJob.parse(job.data), new Date());
  LiveSweepJob.parse(job.data);
  return liveSweep(new Date());
}

export function startComputeWorker(redisUrl: string): Worker<ComputeData, void, ComputeName> {
  const worker = new Worker<ComputeData, void, ComputeName>('compute', run, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
    concurrency: 4,
  });
  worker.on('failed', (job, error) =>
    log.error('job failed', { queue: 'compute', id: job?.id, attemptsMade: job?.attemptsMade, error }),
  );
  return worker;
}
