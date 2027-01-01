'use server';

import { redirect } from 'next/navigation';
import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { action } from '@/lib/action';
import { assessmentAccess, requireManage } from '@/lib/auth/access';
import { session, signOut, type Viewer } from '@/lib/auth/session';
import { ownPaperId, packInMemory, papersInMemory } from '@/lib/data/assessments';
import {
  givenOf,
  gradableOf,
  extraMinOf,
  handInAttempts,
  RELOAD,
  SAVE_GRACE_MS,
  storedAnswer,
  windowsOf,
} from '@/lib/data/attempts';
import { addEngagement } from '@/lib/data/engagement';
import { runSamples } from '@/lib/data/code';
import { decideByRule, keepLate } from '@/lib/data/late-answers';
import { buildPaper, paperOf, type PaperItem } from '@/lib/data/papers';
import { getSettings } from '@/lib/data/settings';
import { rulesOf } from '@/lib/data/results';
import { AFTER_MS, giveTicket } from '@/lib/data/sittings';
import { db, isDuplicateKey } from '@/lib/db';
import {
  deadlineAt,
  lengthened,
  planSectionMove,
  sectionOpen,
  standing,
  type SectionRule,
  type Standing,
} from '@/lib/domain/attempts';
import { autoGrade } from '@/lib/domain/grading';
import { sameAnswer } from '@/lib/domain/late-answers';
import { connectionGap, recordEvent, sessionCheck } from '@/lib/domain/proctoring';
import { assessmentPath } from '@/lib/domain/test-links';
import { parseKey } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';
import { hasEdge } from '@/lib/integrations/edge';
import { Assessment } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { limit } from '@/lib/rate-limit';
import {
  AddSnapshot,
  TicketRequest,
  EnterSection,
  FlagItem,
  GradePreview,
  PROCTOR_LIMITS,
  ProctorBeat,
  RunCode,
  SaveAnswer,
  SendLateAnswers,
  StartAttempt,
  SubmitAttempt,
  type ProctorEvent,
} from '@/lib/schemas/assessment';
import { objectId } from '@/lib/schemas/common';
import { workspaceInScope } from '@/lib/tenancy';

// A course's students, and the candidates and LMS users a share link let into a standalone test (M04b).
async function requireTake(viewer: Viewer, assessmentId: string) {
  const found = await assessmentAccess(viewer, assessmentId);
  if (found.access !== 'take') throw new AppError('FORBIDDEN', 'Only the people this test was set for take it.');
  await db();
  return found;
}

const isExpired = (attempt: { deadlineAt: Date }, now: Date) =>
  now.getTime() > attempt.deadlineAt.getTime() + SAVE_GRACE_MS;

// What a start goes by, at our server and for a ticket to the edge: the test, the attempts this person has made, one
// left running past its deadline handed in first, and the times in which they may take it.
async function startOf(viewer: Viewer, assessmentId: string) {
  const { offeringId, given, chanceOnly, ended } = await requireTake(viewer, assessmentId);
  const assessment = await Assessment.findOne(
    { _id: assessmentId, status: { $ne: 'draft' } },
    {
      title: 1,
      offeringId: 1,
      ownerIds: 1,
      mode: 1,
      opensAt: 1,
      closesAt: 1,
      lateUntil: 1,
      durationMin: 1,
      attemptsAllowed: 1,
      shuffleItems: 1,
      shuffleOptions: 1,
      sections: 1,
      extraTime: 1,
      minutes: 1,
      chances: 1,
      results: 1,
      lateAnswers: 1,
      pack: 1,
      snapshotsDeletedAt: 1,
      updatedAt: 1,
    },
  ).lean();
  if (!assessment) throw new AppError('NOT_FOUND', 'Assessment not found.');
  const now = new Date();
  const mine = await Submission.find(
    { assessmentId, studentId: viewer.id },
    { status: 1, deadlineAt: 1, chanceId: 1 },
  ).lean();
  const expired = mine.filter((s) => s.status === 'in_progress' && isExpired(s, now));
  if (expired.length > 0)
    await handInAttempts(
      expired.map((s) => String(s._id)),
      now,
      null,
      papersInMemory(true),
    );
  return {
    offeringId,
    given,
    ended,
    assessment,
    now,
    made: mine.map((s) => ({ chanceId: s.chanceId ? String(s.chanceId) : null })),
    running: mine.some((s) => s.status === 'in_progress' && !isExpired(s, now)),
    extraMin: extraMinOf(assessment, viewer.id),
    // M20b (TST-06): the test's own time, or a second chance that names this person or one of their groups.
    windows: windowsOf(assessment, { id: viewer.id, groupIds: viewer.membership?.groupIds ?? [] }, chanceOnly),
  };
}
type Start = Awaited<ReturnType<typeof startOf>>;

// Why someone may not start: the test has closed for them, or they have used their attempts, or (M20b, TST-02) they were
// taken out of who the test is given to: they keep what they did, and start nothing more. M21 (STO-16): or the access
// they paid for has run out; an attempt that runs at that minute is not a start, and is finished.
function requireStart(
  { assessment, windows, given, ended }: Start,
  where: Standing,
): asserts where is Extract<Standing, { state: 'open' | 'upcoming' }> {
  if (where.state === 'closed') {
    const last = Math.max(assessment.closesAt.getTime(), ...windows.map((w) => (w.lateUntil ?? w.closesAt).getTime()));
    throw new AppError('CLOSED', `This closed on ${formatDateTime(new Date(last))}.`);
  }
  if (where.state === 'used') throw new AppError('CONFLICT', 'You have used all your attempts.');
  if (ended) throw new AppError('CLOSED', `Your access ended on ${formatDate(ended)}.`);
  if (!given) throw new AppError('FORBIDDEN', 'You are no longer in this test. Ask your teacher.');
}

// T5. A second tab starting at the same moment finds the unique attempt number taken and resumes the first one. M04b:
// the attempt keeps its own paper (drawn from the bank where sections say so), opens the first section, and gets the
// person's extra time. M20b (TST-05, TST-08): the paper is the test's, kept once and read from memory; the attempt names
// its questions, and nothing is written that two students share. It answers where the attempt runs: the lobby opens it
// in a tab of its own (M20b Q10).
export const startAttempt = action({ input: StartAttempt, can: 'member' }, async ({ assessmentId, agree }, viewer) => {
  const start = await startOf(viewer, assessmentId);
  const { offeringId, assessment, now, made, running, extraMin, windows } = start;
  const runner = `${assessmentPath(offeringId, assessmentId)}/attempt`;
  if (!running) {
    const where = standing(windows, now, made, assessment.attemptsAllowed);
    if (where.state === 'upcoming') {
      throw new AppError('CLOSED', `This opens on ${formatDateTime(where.window.opensAt)}.`);
    }
    requireStart(start, where);
    // M20c: one test is never taken both ways. A page opened before this test was packed still has the old Start.
    if (assessment.pack && hasEdge()) throw new AppError('CONFLICT', 'Reload the page, then start.');
    if (!agree) throw new AppError('VALIDATION', 'Tick that you have read the rules, then start.');
    const { window } = where;
    const _id = new Types.ObjectId();
    const paperId = await ownPaperId(assessmentId, assessment.updatedAt);
    const [own] = paperId ? await papersInMemory()([paperId]) : [];
    const paper = await buildPaper(assessment, own ?? null, String(_id));
    const first = assessment.sections[0];
    // M27: opened again after its pictures were deleted, a test is looked at each night once more.
    if (assessment.snapshotsDeletedAt) {
      await Assessment.updateOne({ _id: assessmentId }, { $set: { snapshotsDeletedAt: null } }, { timestamps: false });
    }
    const attempt = {
      _id,
      assessmentId,
      offeringId,
      studentId: viewer.id,
      attemptNo: where.attemptNo,
      chanceId: window.chanceId,
      startedAt: now,
      deadlineAt: deadlineAt({
        startedAt: now,
        durationMin: assessment.durationMin ?? null,
        closesAt: window.closesAt,
        lateUntil: window.lateUntil,
        extraMin,
      }),
      paperId,
      paper,
      visits: first ? [{ sectionId: first._id, startedAt: now, closedAt: null }] : [],
      currentSectionId: first?._id ?? null,
    };
    try {
      // SKL-02, ENG-01: a quiz attempt counts once, when it starts (a course's quizzes only), with the attempt.
      if (offeringId && assessment.mode === 'quiz') {
        await mongoose.connection.transaction(async (session) => {
          await Submission.create([attempt], { session });
          await addEngagement([{ offeringId, studentId: viewer.id, at: now, inc: { quizAttempts: 1 } }], session);
        });
      } else await Submission.create(attempt);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }
  return { next: runner };
});

// M20c (EXM-02): what a device needs to sit this test at the edge, before it opens or while it runs, by the checks of a
// start; the rules are agreed to there. Asked again, by this device or another, it is for the same sitting. A person's
// extra minutes count here, so one who is still writing after the close can go on with another device; the test's room
// begins nothing new by then. Null when the test, or an attempt of theirs that runs, is taken through our server.
export const sittingTicket = action({ input: TicketRequest, can: 'member' }, async ({ assessmentId, gzip }, viewer) => {
  const start = await startOf(viewer, assessmentId);
  const { offeringId, assessment, now, made, running, extraMin, windows } = start;
  if (running || !assessment.pack) return null;
  const where = standing(lengthened(windows, extraMin), now, made, assessment.attemptsAllowed);
  requireStart(start, where);
  const { chanceId, closesAt } = where.window;
  return giveTicket(
    { workspaceId: await workspaceInScope(), assessmentId, pack: assessment.pack },
    { studentId: viewer.id, attemptNo: made.length + 1, chanceId, closesAt: closesAt.getTime(), gzip },
    {
      title: assessment.title,
      path: assessmentPath(offeringId, assessmentId),
      takerName: viewer.name,
      timed: typeof assessment.durationMin === 'number',
      shared: (await session()).shared === true,
      atOnce: rulesOf(assessment).release === 'instant',
      countsLate: assessment.lateAnswers === 'count',
    },
    now,
    packInMemory,
    papersInMemory(true),
  );
});

// The running attempt of this viewer: handed in instead when its time is up (AC-M04-03).
async function runningAttempt(viewer: Viewer, submissionId: string) {
  await db();
  const attempt = await Submission.findOne(
    { _id: submissionId, studentId: viewer.id },
    {
      assessmentId: 1,
      offeringId: 1,
      status: 1,
      deadlineAt: 1,
      paperId: 1,
      paper: 1,
      visits: 1,
      currentSectionId: 1,
      runs: 1,
    },
  ).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Attempt not found.');
  await requireTake(viewer, String(attempt.assessmentId));
  if (attempt.status !== 'in_progress') throw new AppError('CLOSED', 'These answers were already handed in.');
  const now = new Date();
  if (isExpired(attempt, now)) {
    await handInAttempts([String(attempt._id)], now, null, papersInMemory(true));
    throw new AppError('CLOSED', 'Time is up — your answers were submitted.');
  }
  // One question of the attempt, from the paper in memory: `light` for what checking an answer reads, else in full.
  const question = async (itemId: string, light: boolean): Promise<PaperItem | undefined> => {
    const ref = attempt.paper.find((r) => String(r._id) === itemId);
    if (!ref) return undefined;
    const [[item]] = await paperOf([{ paperId: attempt.paperId, paper: [ref] }], papersInMemory(light));
    return item;
  };
  const assessment = await Assessment.findById(attempt.assessmentId, { sections: 1 }).lean();
  const rules: SectionRule[] = (assessment?.sections ?? []).map((section) => ({
    id: String(section._id),
    durationMin: section.durationMin ?? null,
    locked: section.locked,
  }));
  const visits = attempt.visits.map((visit) => ({
    sectionId: String(visit.sectionId),
    startedAt: visit.startedAt,
    closedAt: visit.closedAt ?? null,
  }));
  // A section that closed (left for good, or out of time) takes no more answers (TP-06).
  const requireOpen = (item: { sectionId?: Types.ObjectId | null }) => {
    if (!item.sectionId) return;
    const rule = rules.find((r) => r.id === String(item.sectionId));
    const visit = visits.find((v) => v.sectionId === String(item.sectionId));
    if (!rule || !sectionOpen(rule, visit, now, attempt.deadlineAt)) {
      throw new AppError('CLOSED', 'This section is closed; its answers can no longer change.');
    }
  };
  return { attempt, now, rules, visits, requireOpen, question };
}

// T5: one question's answer, an atomic $set on its key, checked against the question on this attempt's
// paper. M04b: a section that closed (left for good, or out of time) takes no more answers; the seconds spent on the
// question add up (TP-07). 60 saves a minute.
export const saveAnswer = action({ input: SaveAnswer, can: 'member' }, async (input, viewer) => {
  const { attempt, now, requireOpen, question } = await runningAttempt(viewer, input.submissionId);
  await limit('autosave', viewer.id, 60, 60_000);
  const item = await question(input.itemId, true);
  const { answer } = input;
  if (!item || item.type !== answer.type) throw new AppError('VALIDATION', RELOAD);
  requireOpen(item);
  const value = storedAnswer(item, answer, { assessmentId: String(attempt.assessmentId), userId: viewer.id });
  const path = `answers.${input.itemId}`;
  const spent = input.spentSec > 0 ? { $inc: { [`spent.${input.itemId}`]: input.spentSec } } : {};
  const written = await Submission.updateOne(
    { _id: attempt._id, status: 'in_progress' },
    value ? { $set: { [path]: value }, ...spent } : { $unset: { [path]: 1 }, ...spent },
  );
  if (written.matchedCount === 0) throw new AppError('CLOSED', 'These answers were already handed in.');
  return { savedAt: now };
});

// TP-09 (LAB-02, LAB-03): "Run sample tests". The code as it stands is saved as the answer, then run on the
// question's visible tests only, so the reply names no hidden test. A question allows `runLimit` runs an
// attempt; a person one run every `runCooldownSec` and 200 an hour. Each run is kept for the grader (`runs`)
// and counted in the course's engagement (ENG-01).
export const runCode = action({ input: RunCode, can: 'member' }, async (input, viewer) => {
  const { attempt, now, requireOpen, question } = await runningAttempt(viewer, input.submissionId);
  const item = await question(input.itemId, false);
  if (!item || item.type !== 'code' || !item.code) throw new AppError('VALIDATION', RELOAD);
  requireOpen(item);
  const code = item.code;
  const { languages, runCooldownSec } = await getSettings('codeRunner');
  const language = code.languages.includes(input.language)
    ? languages.find((key) => key === input.language)
    : undefined;
  if (!language) throw new AppError('VALIDATION', 'Pick one of the languages this question offers.');
  const used = attempt.runs.filter((run) => run.itemId.equals(item._id)).length;
  if (used >= code.runLimit) {
    throw new AppError(
      'CONFLICT',
      `You have used all ${code.runLimit} runs of this question. Your code is saved and is tested in full when you hand in.`,
    );
  }
  await limit('code-run-wait', viewer.id, 1, runCooldownSec * 1000);
  await limit('code-run', viewer.id, 200, 60 * 60_000);
  const path = `answers.${input.itemId}`;
  await Submission.updateOne(
    { _id: attempt._id, status: 'in_progress' },
    input.source.trim() === ''
      ? { $unset: { [path]: 1 } }
      : { $set: { [path]: { code: { language: input.language, source: input.source } } } },
  );
  const samples = code.testCases.filter((test) => !test.hidden);
  const results = await runSamples(
    samples,
    { language, timeLimitSec: code.timeLimitSec, memoryKb: code.memoryKb, rowOrder: code.rowOrder ?? false },
    input.source,
  );
  const passed = results.filter((result) => result.status === 'accepted').length;
  await mongoose.connection.transaction(async (session) => {
    await Submission.updateOne(
      { _id: attempt._id },
      { $push: { runs: { $each: [{ itemId: item._id, at: now, passed, total: samples.length }], $slice: -200 } } },
      { session },
    );
    if (attempt.offeringId) {
      await addEngagement(
        [{ offeringId: String(attempt.offeringId), studentId: viewer.id, at: now, inc: { codeRuns: 1 } }],
        session,
      );
    }
  });
  return { results, runsLeft: code.runLimit - used - 1 };
});

// TP-07: "Flag for review", kept with the attempt so it survives a reload.
export const flagItem = action({ input: FlagItem, can: 'member' }, async (input, viewer) => {
  const { attempt } = await runningAttempt(viewer, input.submissionId);
  if (!attempt.paper.some((item) => String(item._id) === input.itemId)) throw new AppError('VALIDATION', RELOAD);
  await Submission.updateOne(
    { _id: attempt._id, status: 'in_progress' },
    input.flagged ? { $addToSet: { flags: input.itemId } } : { $pull: { flags: input.itemId } },
  );
});

// TP-06: opening a section (a tab, or the runner's move on). A "no going back" section left closes for good, and a
// closed or gated section stays shut; the server, not the page, decides.
export const enterSection = action({ input: EnterSection, can: 'member' }, async (input, viewer) => {
  const { attempt, now, rules, visits } = await runningAttempt(viewer, input.submissionId);
  const from = attempt.currentSectionId ? String(attempt.currentSectionId) : null;
  const move = planSectionMove(rules, visits, from, input.sectionId, now, attempt.deadlineAt);
  if (!move.ok) {
    throw new AppError(
      'CLOSED',
      move.reason === 'closed'
        ? 'That section is closed.'
        : 'Finish the section before it first; it has no going back.',
    );
  }
  // At most ASSESSMENT_LIMITS.sections visits: the list is written whole, and only over the one read (two tabs).
  const next = [
    ...visits.map((visit) => (move.close.includes(visit.sectionId) ? { ...visit, closedAt: now } : visit)),
    ...(visits.some((visit) => visit.sectionId === input.sectionId)
      ? []
      : [{ sectionId: input.sectionId, startedAt: now, closedAt: null }]),
  ];
  const written = await Submission.updateOne(
    { _id: attempt._id, status: 'in_progress', visits: { $size: visits.length } },
    { $set: { currentSectionId: input.sectionId, visits: next } },
  );
  if (written.matchedCount === 0) throw new AppError('CONFLICT', 'Your test changed in another tab. Reload the page.');
});

// A count read as 0 matches an attempt that has none yet.
const asRead = (count: number) => (count === 0 ? { $in: [0, null] } : count);

// TP-08: the runner's beat, every BEAT_MS and at once with what it noticed. A proctored attempt stays on one
// tab or device: another one still beating is refused, and recorded once as a serious warning. It records the events
// and any lost connection, hands the attempt in at the serious-warning limit, and answers with the deadline (the
// monitor may have added time), the serious warnings so far and the monitor's messages. Unproctored attempts beat too,
// for the monitor's "last seen", time and messages. 30 a minute.
export const proctorBeat = action({ input: ProctorBeat, can: 'member' }, async (input, viewer) => {
  await db();
  const found = await Submission.findOne({ _id: input.submissionId, studentId: viewer.id }, { assessmentId: 1 }).lean();
  if (!found) throw new AppError('NOT_FOUND', 'Attempt not found.');
  await requireTake(viewer, String(found.assessmentId));
  await limit('proctor', viewer.id, 30, 60_000);
  const rules = (await Assessment.findById(found.assessmentId, { proctoring: 1 }).lean())?.proctoring ?? null;
  // A warning sent just as the clock beats arrives twice at once: each write is guarded by the tally it read, and
  // the one that loses reads again.
  for (let round = 0; round < 3; round++) {
    const attempt = await Submission.findById(found._id, { status: 1, deadlineAt: 1, endedBy: 1, proctor: 1 }).lean();
    if (!attempt) throw new AppError('NOT_FOUND', 'Attempt not found.');
    if (attempt.status !== 'in_progress') return { state: 'ended' as const, endedBy: attempt.endedBy ?? null };
    const now = new Date();
    if (isExpired(attempt, now)) {
      await handInAttempts([String(attempt._id)], now);
      return { state: 'ended' as const, endedBy: null };
    }
    const held = {
      hard: attempt.proctor?.hard ?? 0,
      soft: attempt.proctor?.soft ?? 0,
      lastHardAt: attempt.proctor?.lastHardAt ?? null,
      sessionId: attempt.proctor?.sessionId ?? null,
      lastBeatAt: attempt.proctor?.lastBeatAt ?? null,
    };
    const blocked = rules !== null && sessionCheck(held, input.sessionId, now) === 'clash';
    let tally = { hard: held.hard, soft: held.soft, lastHardAt: held.lastHardAt };
    let end = false;
    const events: { type: ProctorEvent; at: Date; counted: boolean; detail?: string }[] = [];
    const note = (type: ProctorEvent, detail?: string) => {
      if (!rules) return;
      const result = recordEvent(tally, type, now, rules.hardLimit);
      tally = result.tally;
      end ||= result.end;
      events.push({ type, at: now, counted: result.counted, ...(detail ? { detail } : {}) });
    };
    const tab = input.sessionId.slice(0, 8);
    if (blocked) {
      if (!attempt.proctor?.events.some((e) => e.type === 'second_device' && e.detail === tab))
        note('second_device', tab);
    } else {
      const gap = connectionGap(held.lastBeatAt, now);
      if (gap !== null) note('connection_gap', `${gap} s`);
      for (const type of input.events) note(type);
    }
    const written = await Submission.updateOne(
      {
        _id: attempt._id,
        status: 'in_progress',
        'proctor.hard': asRead(held.hard),
        'proctor.soft': asRead(held.soft),
        'proctor.lastBeatAt': held.lastBeatAt,
      },
      {
        $set: {
          ...(blocked ? {} : { 'proctor.sessionId': input.sessionId, 'proctor.lastBeatAt': now }),
          'proctor.hard': tally.hard,
          'proctor.soft': tally.soft,
          'proctor.lastHardAt': tally.lastHardAt,
        },
        ...(events.length > 0
          ? { $push: { 'proctor.events': { $each: events, $slice: -PROCTOR_LIMITS.events } } }
          : {}),
      },
    );
    if (written.matchedCount === 0) continue;
    if (end) {
      await handInAttempts([String(attempt._id)], now, 'warnings');
      return { state: 'ended' as const, endedBy: 'warnings' as const };
    }
    return {
      state: blocked ? ('blocked' as const) : ('live' as const),
      hard: tally.hard,
      deadlineAt: attempt.deadlineAt,
      messages: (attempt.proctor?.messages ?? []).map((m) => ({ id: String(m._id), text: m.text, at: m.at })),
    };
  }
  throw new AppError('CONFLICT', 'Your test changed in another tab. Reload the page.');
});

// TP-08: a camera snapshot the runner uploaded (createUpload checked the attempt, the test's camera rule and the
// limit), recorded while the attempt runs. Only staff see it.
export const addSnapshot = action({ input: AddSnapshot, can: 'member' }, async (input, viewer) => {
  const { attempt, now } = await runningAttempt(viewer, input.submissionId);
  const owner = parseKey(input.key);
  if (
    !owner ||
    owner.purpose !== 'proctor-snapshot' ||
    owner.contextId !== input.submissionId ||
    owner.userId !== viewer.id
  ) {
    throw new AppError('VALIDATION', 'That snapshot is not from this attempt.');
  }
  const written = await Submission.updateOne(
    {
      _id: attempt._id,
      status: 'in_progress',
      [`proctor.snapshots.${PROCTOR_LIMITS.snapshots - 1}`]: { $exists: false },
      'proctor.snapshots.key': { $ne: input.key },
    },
    { $push: { 'proctor.snapshots': { key: input.key, at: now } } },
  );
  if (written.matchedCount === 0) throw new AppError('CONFLICT', 'No more snapshots are kept for this attempt.');
});

// T5: the student's Submit, or the runner's at 0:00 (handInAttempts marks that one as the timer's). M27 (J1): a page
// whose clock ran out without a connection has not heard of minutes given since: it is opened again, with them.
export const submitAttempt = action({ input: SubmitAttempt, can: 'member' }, async (input, viewer) => {
  const { submissionId, timeUp } = input;
  await db();
  const attempt = await Submission.findOne(
    { _id: submissionId, studentId: viewer.id },
    { assessmentId: 1, status: 1, deadlineAt: 1 },
  ).lean();
  if (!attempt) throw new AppError('NOT_FOUND', 'Attempt not found.');
  const { offeringId } = await requireTake(viewer, String(attempt.assessmentId));
  const handedAt = new Date();
  const left = attempt.deadlineAt.getTime() - handedAt.getTime();
  if (timeUp && attempt.status === 'in_progress' && left > SAVE_GRACE_MS) {
    return { next: `${assessmentPath(offeringId, String(attempt.assessmentId))}/attempt` };
  }
  await handInAttempts([submissionId], handedAt, null, papersInMemory(true));
  // T7b (§8.9, J13): on a shared computer handing in signs the browser out, so the next student signs in as
  // themselves; the sign-in page, which says the answers are in, opens as a page load.
  if ((await session()).shared) {
    await signOut();
    return { next: `/login?handed=${handedAt.getTime()}` };
  }
  redirect(assessmentPath(offeringId, String(attempt.assessmentId)));
});

// M27 (EXM-09): whether a device's late answers are of whoever is signed in there, who alone is told that they arrived.
export const isMe = action({ input: z.object({ userId: objectId }), can: 'account' }, ({ userId }, viewer) =>
  Promise.resolve(userId === viewer.id),
);

// M27 (EXM-09): what a page could not save in time, for the teacher to decide on: after the hand-in, or while the
// attempt runs for a section whose own time is over. A section its student left for good stays as they left it. Nobody's
// beat says when the last save came, so `heardAt` is when the page was last heard from. Sent twice it changes nothing.
export const sendLateAnswers = action({ input: SendLateAnswers, can: 'member' }, async (input, viewer) => {
  const mine = { _id: input.submissionId, studentId: viewer.id, via: 'server' as const };
  await db();
  const found = await Submission.findOne(mine, { assessmentId: 1, status: 1, deadlineAt: 1 }).lean();
  if (!found) throw new AppError('NOT_FOUND', 'Attempt not found.');
  const assessmentId = String(found.assessmentId);
  await requireTake(viewer, assessmentId);
  await limit('late-answers', viewer.id, 60, 60_000);
  const now = new Date();
  if (found.status === 'in_progress' && isExpired(found, now)) {
    await handInAttempts([input.submissionId], now, null, papersInMemory(true));
  }
  const [attempt, test] = await Promise.all([
    Submission.findOne(mine, {
      status: 1,
      startedAt: 1,
      submittedAt: 1,
      deadlineAt: 1,
      endedBy: 1,
      paperId: 1,
      paper: 1,
      answers: 1,
      visits: 1,
      lateAnswers: 1,
      'proctor.lastBeatAt': 1,
    }).lean(),
    Assessment.findById(assessmentId, { sections: 1, lateAnswers: 1 }).lean(),
  ]);
  if (!attempt || !test) throw new AppError('NOT_FOUND', 'Attempt not found.');
  const handedInAt = attempt.status === 'in_progress' ? null : (attempt.submittedAt ?? now);
  if (attempt.endedBy === 'warnings') throw new AppError('CLOSED', 'These answers were already handed in.');
  if (handedInAt && now.getTime() > handedInAt.getTime() + AFTER_MS) {
    throw new AppError('CLOSED', 'Your last answers came too late to be kept. Tell your teacher.');
  }
  const timedOut = new Set(
    attempt.visits
      .filter(({ sectionId, startedAt, closedAt }) => {
        const section = test.sections.find((s) => s._id.equals(sectionId));
        const rule = section && {
          id: String(section._id),
          durationMin: section.durationMin ?? null,
          locked: section.locked,
        };
        const visit = { sectionId: String(sectionId), startedAt, closedAt: closedAt ?? null };
        return rule && !visit.closedAt && !sectionOpen(rule, visit, now, attempt.deadlineAt);
      })
      .map((visit) => String(visit.sectionId)),
  );
  const [paper] = await paperOf([attempt], papersInMemory(true));
  const old = attempt.lateAnswers;
  const late = Object.fromEntries(Object.entries(old?.answers ?? {}).map(([id, { answer }]) => [id, { answer }]));
  let taken = 0;
  for (const { itemId, answer } of input.answers) {
    const item = paper.find((one) => String(one._id) === itemId);
    if (item?.type !== answer.type || !(handedInAt || timedOut.has(String(item.sectionId)))) continue;
    const stored = storedAnswer(item, answer, { assessmentId, userId: viewer.id });
    const before = old?.before?.[itemId];
    taken += 1;
    if (sameAnswer(stored, before ? before.answer : attempt.answers?.[itemId])) delete late[itemId];
    else late[itemId] = { answer: stored };
  }
  const answers = Object.keys(late).length;
  const arrivedAt = old?.arrivedAt ?? now;
  if (taken > 0 && (answers > 0 || old)) {
    const heardAt = old?.heardAt ?? attempt.proctor?.lastBeatAt ?? attempt.startedAt;
    const heard = handedInAt && handedInAt < heardAt ? handedInAt : heardAt;
    await keepLate(attempt, answers > 0 ? { heardAt: heard, arrivedAt, newestAt: now, answers: late } : undefined);
    if (handedInAt) await decideByRule(assessmentId, [input.submissionId], now, papersInMemory(true));
  }
  return {
    handedInAt: handedInAt?.getTime() ?? null,
    // None while the attempt runs: every section named is still open, or was left for good.
    taken,
    late: answers > 0 ? { at: arrivedAt.getTime(), answers } : null,
    countsLate: test.lateAnswers === 'count',
  };
});

// M20c: the same for a test handed in at the edge, which our server hears of later than the device does.
export const leaveSharedComputer = action({ input: z.object({}), can: 'member' }, async () => {
  if ((await session()).shared) await signOut();
});

// M20 (SMP-13): whoever manages a test tries it as a student would and sees the marks their answers would get, from
// the same rules as a hand-in. Nothing is kept: no attempt, no answer, no mark. Questions a person marks are counted
// as waiting for marking.
export const gradePreview = action(
  { input: GradePreview, can: 'member' },
  async ({ assessmentId, answers }, viewer) => {
    await requireManage(viewer, assessmentId);
    await db();
    // A hand-in's paper is a copy of the test's own questions, so they are read as paper items.
    const test = await Assessment.findById(assessmentId, { items: 1, maxMarks: 1 }).lean<{
      items: PaperItem[];
      maxMarks: number;
    }>();
    if (!test) throw new AppError('NOT_FOUND', 'Assessment not found.');
    const given = new Map(answers.map((a) => [a.itemId, a.answer]));
    const scores = test.items.map((item) => {
      const answer = given.get(String(item._id));
      const stored =
        answer && answer.type === item.type ? storedAnswer(item, answer, { assessmentId, userId: viewer.id }) : null;
      return { itemId: String(item._id), marks: autoGrade(gradableOf(item), givenOf(stored ?? undefined)) };
    });
    return {
      scores,
      marks: scores.reduce((sum, s) => sum + (s.marks ?? 0), 0),
      maxMarks: test.maxMarks,
      toMark: scores.filter((s) => s.marks === null).length,
    };
  },
);
