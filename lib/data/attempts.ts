import 'server-only';
import mongoose, { Types } from 'mongoose';
import { settleCompletion } from '@/lib/data/completion';
import { addEngagement } from '@/lib/data/engagement';
import { paperOf, type PaperItem, type PaperReader } from '@/lib/data/papers';
import { isLate } from '@/lib/domain/attempts';
import { attemptTotal, autoGrade, type GivenAnswer, type GradableItem } from '@/lib/domain/grading';
import { proctorPenalty, withPenalty } from '@/lib/domain/proctoring';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { queueGradeCode } from '@/lib/queue';
import type { ENDED_BY } from '@/lib/schemas/assessment';

// A save sent just before 0:00 may arrive a moment after the deadline (M04 T5).
export const SAVE_GRACE_MS = 5_000;

const ids = (values: readonly Types.ObjectId[] | null | undefined) => (values ?? []).map(String);

type StoredAnswer = NonNullable<SubmissionDoc['answers']>[string];

// A paper question as the grading rules read it.
export function gradableOf(item: PaperItem): GradableItem {
  const key = item.answer;
  return {
    type: item.type,
    maxMarks: item.maxMarks,
    negativeMarks: item.negativeMarks,
    partialCredit: item.partialCredit,
    answer: key
      ? {
          optionId: key.optionId ? String(key.optionId) : null,
          optionIds: ids(key.optionIds),
          value: key.value,
          tolerance: key.tolerance,
          truth: key.truth,
        }
      : null,
    blanks: item.blanks?.map((blank) => ({ accepted: blank.accepted })) ?? null,
    pairs: item.pairs?.map((pair) => ({ id: String(pair._id), rightId: String(pair.rightId) })) ?? null,
  };
}

export function givenOf(answer: StoredAnswer | undefined): GivenAnswer | null {
  if (!answer) return null;
  return {
    optionId: answer.optionId ? String(answer.optionId) : null,
    optionIds: ids(answer.optionIds),
    value: answer.value,
    truth: answer.truth,
    texts: answer.texts,
    matches: answer.matches?.map((m) => ({ left: String(m.left), right: String(m.right) })),
  };
}

// The attempt's total with the penalty for its serious warnings taken off (TP-08), or null while anything is
// unmarked. Every writer of `total` goes through here: handing in, grading and waiving.
export function totalOf(
  paper: readonly { _id: Types.ObjectId }[],
  scores: Readonly<Record<string, { marks: number } | undefined>>,
  proctoring: AssessmentDoc['proctoring'] | undefined,
  proctor: { hard: number; waived: boolean } | undefined,
): number | null {
  const total = attemptTotal(
    paper.map((item) => String(item._id)),
    scores,
  );
  return withPenalty(total, proctorPenalty(proctor?.hard ?? 0, proctoring?.penaltyEach ?? 0, proctor?.waived ?? false));
}

// The one way an attempt is handed in (M04 T5, T8): the student's Submit, a save after time ran out, resuming an
// expired attempt, publishResults and the hourly sweep — and, since M04b, the serious-warning limit and the live
// monitor's "End attempt" (`endedBy`). Objective questions are marked at once from the attempt's own paper;
// when every question is marked the attempt is graded. Code questions are run and marked by the gradeCode job, queued
// once the hand-in is written (TP-09). An attempt handed in at or after its deadline is the timer's:
// its time is the deadline, so a sweep that comes later does not make it late (A-104). Late means after the closing
// time plus the person's extra time and the minutes the monitor added. The change is written only while the attempt
// is still in progress, together with its engagement counters, so a second run changes nothing. The worker calls this
// too, so the file imports nothing from next/* or the session. `read` gives the papers the attempts name: the database
// by default; a page's action passes the copy kept in memory, which need hold only what marking reads (M20b).
export async function handInAttempts(
  submissionIds: readonly string[],
  now: Date,
  endedBy: (typeof ENDED_BY)[number] | null = null,
  read?: PaperReader,
): Promise<number> {
  const attempts = await Submission.find(
    { _id: { $in: submissionIds }, status: 'in_progress' },
    { assessmentId: 1, offeringId: 1, studentId: 1, deadlineAt: 1, answers: 1, paperId: 1, paper: 1, proctor: 1 },
  ).lean();
  if (attempts.length === 0) return 0;
  const papers = await paperOf(attempts, read);
  const assessments = await Assessment.find(
    { _id: { $in: [...new Set(attempts.map((a) => String(a.assessmentId)))] } },
    { closesAt: 1, extraTime: 1, proctoring: 1 },
  ).lean();
  const assessmentOf = new Map(assessments.map((a) => [String(a._id), a]));
  // M20 (SMP-08): a quiz between lessons is done once handed in, whatever its marks.
  const steps = await Lesson.find({ assessmentId: { $in: assessments.map((a) => a._id) } }, { assessmentId: 1 }).lean();
  const stepOf = new Map(steps.map((s) => [String(s.assessmentId), s._id]));
  let handedIn = 0;
  for (const [at, attempt] of attempts.entries()) {
    const paper = papers[at];
    const assessment = assessmentOf.get(String(attempt.assessmentId));
    if (!assessment) continue;
    const timeUp = now >= attempt.deadlineAt;
    const submittedAt = timeUp ? attempt.deadlineAt : now;
    const allowedMin =
      (assessment.extraTime.find((entry) => entry.userId.equals(attempt.studentId))?.minutes ?? 0) +
      (attempt.proctor?.addedMin ?? 0);
    const late = isLate(submittedAt, new Date(assessment.closesAt.getTime() + allowedMin * 60_000));
    const scores: Record<string, { marks: number; by: string }> = {};
    for (const item of paper) {
      const marks = autoGrade(gradableOf(item), givenOf(attempt.answers?.[String(item._id)]));
      if (marks !== null) scores[String(item._id)] = { marks, by: 'auto' };
    }
    const total = totalOf(paper, scores, assessment.proctoring, attempt.proctor);
    const changed = await mongoose.connection.transaction(async (session) => {
      const written = await Submission.updateOne(
        { _id: attempt._id, status: 'in_progress' },
        {
          $set: {
            status: total === null ? 'submitted' : 'graded',
            submittedAt,
            late,
            autoSubmitted: timeUp && !endedBy,
            endedBy,
            scores,
            total,
            ...(total === null ? {} : { gradedAt: now }),
          },
        },
        { session },
      );
      if (written.modifiedCount === 0) return false;
      // ENG-01 signals, counted on the day it was handed in; a standalone test has no course to count in.
      if (!attempt.offeringId) return true;
      const step = stepOf.get(String(attempt.assessmentId));
      if (step) {
        await LessonProgress.updateOne(
          { lessonId: step, studentId: attempt.studentId },
          {
            $min: { completedAt: submittedAt },
            $set: { progressPct: 100 },
            $setOnInsert: { offeringId: attempt.offeringId, ranges: [], watchedSec: 0 },
          },
          { upsert: true, session },
        );
      }
      await addEngagement(
        [
          {
            offeringId: String(attempt.offeringId),
            studentId: String(attempt.studentId),
            at: submittedAt,
            inc: { submissions: 1, onTimeSubmissions: late ? 0 : 1 },
          },
        ],
        session,
      );
      return true;
    });
    if (!changed) continue;
    handedIn++;
    if (attempt.offeringId && stepOf.has(String(attempt.assessmentId))) {
      await settleCompletion(String(attempt.offeringId), String(attempt.studentId), now);
    }
    if (paper.some((item) => item.type === 'code')) await queueGradeCode(String(attempt._id));
  }
  return handedIn;
}
