import 'server-only';
import mongoose, { Types, type ClientSession } from 'mongoose';
import { settleCompletion } from '@/lib/data/completion';
import { addEngagement } from '@/lib/data/engagement';
import { paperOf, type PaperItem, type PaperReader } from '@/lib/data/papers';
import { isLate, windowsFor, type TestWindow } from '@/lib/domain/attempts';
import { markWith, type Correction } from '@/lib/domain/corrections';
import { attemptTotal, autoGrade, type GivenAnswer, type GradableItem } from '@/lib/domain/grading';
import { isPermutation } from '@/lib/domain/order';
import { proctorPenalty, withPenalty } from '@/lib/domain/proctoring';
import { parseKey, sanitizeFileName } from '@/lib/domain/uploads';
import { AppError } from '@/lib/errors';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { queueGradeCode } from '@/lib/queue';
import type { Answer, CorrectionKind, ENDED_BY, ItemType } from '@/lib/schemas/assessment';

// A save sent just before 0:00 may arrive a moment after the deadline (M04 T5).
export const SAVE_GRACE_MS = 5_000;

const ids = (values: readonly Types.ObjectId[] | null | undefined) => (values ?? []).map(String);

type StoredAnswer = NonNullable<SubmissionDoc['answers']>[string];

// What marking reads of a question, wherever it is held: an attempt's paper, a test, a bank.
export type Markable = {
  type: ItemType;
  maxMarks: number;
  negativeMarks?: number | null;
  partialCredit?: boolean | null;
  answer?: StoredCorrection['answer'];
  blanks?: { accepted: string[] }[] | null;
  pairs?: { _id: Types.ObjectId; rightId: Types.ObjectId }[] | null;
};

// A question as the grading rules read it.
export function gradableOf(item: Markable): GradableItem {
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

// M20b (TST-06): the times in which someone may take a test: its own, and the second chances that name them or one of
// their groups (lib/domain/attempts.ts `windowsFor`, `standing`). `chanceOnly` is what `assessmentAccess` answered.
export function windowsOf(
  test: Pick<AssessmentDoc, 'opensAt' | 'closesAt' | 'lateUntil' | 'chances'>,
  person: { id: string; groupIds: readonly string[] },
  chanceOnly: boolean,
): TestWindow[] {
  return windowsFor(
    {
      opensAt: test.opensAt,
      closesAt: test.closesAt,
      lateUntil: test.lateUntil ?? null,
      chances: (test.chances ?? []).map((chance) => ({
        id: String(chance._id),
        userIds: ids(chance.userIds),
        groupIds: ids(chance.groupIds),
        opensAt: chance.opensAt,
        closesAt: chance.closesAt,
      })),
    },
    person,
    chanceOnly,
  );
}

// The extra minutes someone has: everyone's (M20c), and their own.
export const extraMinOf = (test: Pick<AssessmentDoc, 'minutes' | 'extraTime'>, userId: string): number =>
  (test.minutes ?? 0) + (test.extraTime.find((entry) => String(entry.userId) === userId)?.minutes ?? 0);

// --- Corrections (M20b, TST-04) ---

// A correction as a test keeps it (lib/models/assessment.ts): the question, what is done, and for another answer the
// new key by the ids of the question's own options and pairs.
export type StoredCorrection = {
  itemId: Types.ObjectId;
  kind: CorrectionKind;
  answer?: {
    optionId?: Types.ObjectId | null;
    optionIds?: Types.ObjectId[] | null;
    value?: number | null;
    tolerance?: number | null;
    truth?: boolean | null;
  } | null;
  blanks?: { accepted?: string[] | null }[] | null;
  pairs?: { id: Types.ObjectId; rightId: Types.ObjectId }[] | null;
  accept?: Types.ObjectId[] | null;
};

// A question's score as an attempt keeps it; `was` is what it had before a correction decided it.
export type Score = {
  marks: number;
  by: string;
  comment?: string | null;
  criteria?: { criterionId: Types.ObjectId; marks: number }[] | null;
  was?: { marks?: number | null; by?: string | null } | null;
};
type Plain = Omit<Score, 'was'>;

// The correction in force for a question an attempt was given: by the test's question, or the bank's for a drawn one.
export function correctionFor(
  item: { _id: Types.ObjectId; bankItemId?: Types.ObjectId | null },
  corrections: readonly StoredCorrection[] | null | undefined,
): Correction | null {
  const found = corrections?.find((c) => c.itemId.equals(item.bankItemId ?? item._id));
  if (!found) return null;
  const key = found.answer;
  return {
    kind: found.kind,
    answer: key
      ? {
          optionId: key.optionId ? String(key.optionId) : null,
          optionIds: ids(key.optionIds),
          value: key.value,
          tolerance: key.tolerance,
          truth: key.truth,
        }
      : null,
    blanks: found.blanks?.map((blank) => ({ accepted: blank.accepted ?? [] })) ?? null,
    pairs: found.pairs?.map((pair) => ({ id: String(pair.id), rightId: String(pair.rightId) })) ?? null,
    accept: found.accept ? ids(found.accept) : null,
  };
}

// What a question had before a correction touched it; undefined when it was not marked.
export function uncorrected(score: Score | undefined): Plain | undefined {
  if (!score?.was) return score;
  const { was, ...rest } = score;
  return was.marks === null || was.marks === undefined
    ? undefined
    : { ...rest, marks: was.marks, by: was.by ?? rest.by };
}

// The score to keep for a question, given what it has without a correction (`plain`): with one in force, the marks
// the correction gives (lib/domain/corrections.ts) and, beside them, what it had. Every writer of a score goes
// through here, so a correction holds whoever marks and whenever, and taking it back gives the plain score again.
export function settle(
  plain: Plain | undefined,
  item: Markable,
  correction: Correction | null,
  given: GivenAnswer | null,
): Score | undefined {
  if (!correction) return plain;
  const marks = markWith(gradableOf(item), correction, given, plain?.marks ?? null);
  if (marks === null) return plain;
  return { ...plain, marks, by: plain?.by ?? 'auto', was: { marks: plain?.marks ?? null, by: plain?.by ?? null } };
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

export const RELOAD = 'Reload the page and answer again.';

// An answer as it is kept, checked against the question it answers; null when it says nothing. A file must be the
// person's own upload for this assessment.
export function storedAnswer(
  item: PaperItem,
  answer: Answer,
  asker: { assessmentId: string; userId: string },
): Record<string, unknown> | null {
  const options = (item.options ?? []).map((o) => String(o._id));
  let value: Record<string, unknown> | null = null;
  switch (answer.type) {
    case 'mcq':
    case 'msq': {
      const chosen = answer.type === 'mcq' ? (answer.optionId ? [answer.optionId] : []) : answer.optionIds;
      if (chosen.some((id) => !options.includes(id))) throw new AppError('VALIDATION', RELOAD);
      if (chosen.length > 0)
        value = answer.type === 'mcq' ? { optionId: chosen[0] } : { optionIds: [...new Set(chosen)] };
      break;
    }
    case 'ordering':
      if (answer.optionIds.length > 0) {
        if (!isPermutation(options, answer.optionIds)) throw new AppError('VALIDATION', RELOAD);
        value = { optionIds: answer.optionIds };
      }
      break;
    case 'true_false':
      if (answer.truth !== null) value = { truth: answer.truth };
      break;
    case 'numeric':
      if (answer.value !== null) value = { value: answer.value };
      break;
    case 'fill_blank': {
      if (answer.texts.length > (item.blanks?.length ?? 0)) throw new AppError('VALIDATION', RELOAD);
      if (answer.texts.some((text) => text.trim() !== '')) value = { texts: answer.texts };
      break;
    }
    case 'matching': {
      const lefts = new Set((item.pairs ?? []).map((pair) => String(pair._id)));
      const rights = new Set((item.pairs ?? []).map((pair) => String(pair.rightId)));
      if (answer.matches.some((m) => !lefts.has(m.left) || !rights.has(m.right))) {
        throw new AppError('VALIDATION', RELOAD);
      }
      const unique = new Map(answer.matches.map((m) => [m.left, m.right]));
      if (unique.size > 0) value = { matches: [...unique].map(([left, right]) => ({ left, right })) };
      break;
    }
    case 'text':
      if (answer.text) value = { text: answer.text };
      break;
    case 'code':
      if (!item.code?.languages.includes(answer.language)) throw new AppError('VALIDATION', RELOAD);
      if (answer.source.trim() !== '') value = { code: { language: answer.language, source: answer.source } };
      break;
    case 'file': {
      // Only this student's uploads for this assessment.
      const files = answer.files.map((file) => {
        const owner = parseKey(file.key);
        if (
          !owner ||
          owner.purpose !== 'submission' ||
          owner.contextId !== asker.assessmentId ||
          owner.userId !== asker.userId
        ) {
          throw new AppError('VALIDATION', 'Upload the file again.');
        }
        return {
          key: file.key,
          fileName: sanitizeFileName(file.fileName),
          contentType: file.contentType,
          size: file.size,
        };
      });
      if (files.length > 0) value = { files };
      break;
    }
  }
  return value;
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

// The fields of a test that marking and the times of a hand-in read.
export const MARKED_BY = { closesAt: 1, extraTime: 1, proctoring: 1, corrections: 1, chances: 1 } as const;

// What handing in writes on an attempt, at our server and from the edge alike: its times, the marks of its objective
// questions, and its state. An attempt handed in at or after its deadline is the timer's: its time is the deadline, so a
// sweep that comes later does not make it late (A-104). Late means after the closing time plus the minutes this person
// was given (`extraMin`). When every question is marked the attempt is graded.
export function handedInWith(
  attempt: {
    deadlineAt: Date;
    chanceId?: Types.ObjectId | string | null;
    answers?: Readonly<Record<string, StoredAnswer>> | null;
    proctor?: { hard: number; waived: boolean };
  },
  paper: readonly PaperItem[],
  test: Pick<AssessmentDoc, 'closesAt' | 'proctoring' | 'corrections' | 'chances'>,
  extraMin: number,
  now: Date,
  endedBy: (typeof ENDED_BY)[number] | null,
) {
  const timeUp = now >= attempt.deadlineAt;
  const submittedAt = timeUp ? attempt.deadlineAt : now;
  // M20b (TST-06): an attempt made in a second chance is late by that chance's end, not the test's.
  const chance = attempt.chanceId && test.chances?.find((c) => String(c._id) === String(attempt.chanceId));
  const closesAt = chance ? chance.closesAt : test.closesAt;
  // M20b: an answer key put right before this hand-in marks it as it marks the others.
  const scores: Record<string, Score> = {};
  for (const item of paper) {
    const given = givenOf(attempt.answers?.[String(item._id)]);
    const marks = autoGrade(gradableOf(item), given);
    const score = settle(
      marks === null ? undefined : { marks, by: 'auto' },
      item,
      correctionFor(item, test.corrections),
      given,
    );
    if (score) scores[String(item._id)] = score;
  }
  const total = totalOf(paper, scores, test.proctoring, attempt.proctor);
  return {
    status: total === null ? ('submitted' as const) : ('graded' as const),
    submittedAt,
    late: isLate(submittedAt, new Date(closesAt.getTime() + extraMin * 60_000)),
    autoSubmitted: timeUp && !endedBy,
    endedBy,
    scores,
    total,
    ...(total === null ? {} : { gradedAt: now }),
  };
}

// What hand-ins at a course's test count for, written with them: the quiz between lessons that is now done, whatever
// its marks (M20, SMP-08), and the day's engagement (ENG-01), on the day each was handed in. A standalone test has no
// course to count in.
export async function countHandIns(
  offeringId: Types.ObjectId,
  stepId: Types.ObjectId | undefined,
  handIns: readonly { studentId: Types.ObjectId | string; submittedAt: Date; late: boolean }[],
  session: ClientSession,
): Promise<void> {
  if (stepId) {
    await LessonProgress.bulkWrite(
      handIns.map(({ studentId, submittedAt }) => ({
        updateOne: {
          filter: { lessonId: stepId, studentId },
          update: {
            $min: { completedAt: submittedAt },
            $set: { progressPct: 100 },
            $setOnInsert: { offeringId, ranges: [], watchedSec: 0 },
          },
          upsert: true,
        },
      })),
      { session },
    );
  }
  await addEngagement(
    handIns.map(({ studentId, submittedAt, late }) => ({
      offeringId: String(offeringId),
      studentId: String(studentId),
      at: submittedAt,
      inc: { submissions: 1, onTimeSubmissions: late ? 0 : 1 },
    })),
    session,
  );
}

// The one way an attempt at our server is handed in (M04 T5, T8): the student's Submit, a save after time ran out,
// resuming an expired attempt, publishResults and the hourly sweep — and, since M04b, the serious-warning limit and the
// live monitor's "End attempt" (`endedBy`). Objective questions are marked at once from the attempt's own paper
// (`handedInWith`); code questions are run and marked by the gradeCode job, queued once the hand-in is written (TP-09).
// The change is written only while the attempt is still in progress, together with its engagement counters, so a second
// run changes nothing. The worker calls this too, so the file imports nothing from next/* or the session. `read` gives
// the papers the attempts name: the database by default; a page's action passes the copy kept in memory, which need
// hold only what marking reads (M20b).
export async function handInAttempts(
  submissionIds: readonly string[],
  now: Date,
  endedBy: (typeof ENDED_BY)[number] | null = null,
  read?: PaperReader,
): Promise<number> {
  const attempts = await Submission.find(
    { _id: { $in: submissionIds }, status: 'in_progress' },
    {
      assessmentId: 1,
      offeringId: 1,
      studentId: 1,
      deadlineAt: 1,
      chanceId: 1,
      answers: 1,
      paperId: 1,
      paper: 1,
      proctor: 1,
    },
  ).lean();
  if (attempts.length === 0) return 0;
  const papers = await paperOf(attempts, read);
  const assessments = await Assessment.find(
    { _id: { $in: [...new Set(attempts.map((a) => String(a.assessmentId)))] } },
    MARKED_BY,
  ).lean();
  const assessmentOf = new Map(assessments.map((a) => [String(a._id), a]));
  const steps = await Lesson.find({ assessmentId: { $in: assessments.map((a) => a._id) } }, { assessmentId: 1 }).lean();
  const stepOf = new Map(steps.map((s) => [String(s.assessmentId), s._id]));
  let handedIn = 0;
  for (const [at, attempt] of attempts.entries()) {
    const paper = papers[at];
    const assessment = assessmentOf.get(String(attempt.assessmentId));
    if (!assessment) continue;
    const extraMin =
      (assessment.extraTime.find((entry) => entry.userId.equals(attempt.studentId))?.minutes ?? 0) +
      (attempt.proctor?.addedMin ?? 0);
    const handIn = handedInWith(attempt, paper, assessment, extraMin, now, endedBy);
    const stepId = stepOf.get(String(attempt.assessmentId));
    const { offeringId, studentId } = attempt;
    const changed = await mongoose.connection.transaction(async (session) => {
      const written = await Submission.updateOne(
        { _id: attempt._id, status: 'in_progress' },
        { $set: handIn },
        { session },
      );
      if (written.modifiedCount === 0) return false;
      if (offeringId) await countHandIns(offeringId, stepId, [{ studentId, ...handIn }], session);
      return true;
    });
    if (!changed) continue;
    handedIn++;
    if (offeringId && stepId) await settleCompletion(String(offeringId), String(studentId), now);
    if (paper.some((item) => item.type === 'code')) await queueGradeCode(String(attempt._id));
  }
  return handedIn;
}
