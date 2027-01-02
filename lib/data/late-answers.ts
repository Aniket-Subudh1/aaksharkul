import 'server-only';
import mongoose, { type ClientSession, type QueryFilter, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { correctionFor, givenOf, gradableOf, settle, totalOf, uncorrected, type Score } from '@/lib/data/attempts';
import { notify } from '@/lib/data/notify';
import { paperOf, type PaperItem, type PaperReader } from '@/lib/data/papers';
import { rulesOf } from '@/lib/data/results';
import { autoGrade } from '@/lib/domain/grading';
import { countLate, lateRule, leaveLate, sameAnswer } from '@/lib/domain/late-answers';
import { assessmentPath } from '@/lib/domain/test-links';
import { AppError } from '@/lib/errors';
import { formatMarks } from '@/lib/format';
import { log } from '@/lib/log';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Offering } from '@/lib/models/offering';
import { Submission, type SubmissionDoc } from '@/lib/models/submission';
import { queueAttainment, queueGradeCode, queueInternalMarks, queueTestStats } from '@/lib/queue';

// M27 (EXM-09): answers that came after the end of a test, or of their section's time: counted, or left out. The worker
// uses this too, so it imports nothing from next/* or the session.

// Hand-ins decided in one go: a button's answer waits for these, and the worker takes as many at a time.
export const LATE_PAGE = 50;

type StoredAnswer = NonNullable<SubmissionDoc['answers']>[string];

// What came late of an attempt, all of it, as it is kept until somebody decides, also when they had decided before; what
// was decided stands until then. Undefined when none of it says anything else than what was handed in. Written only
// while nobody decides at the same moment. `also` goes with it.
export type Late = { heardAt: Date; arrivedAt: Date; newestAt: Date; answers: Record<string, { answer: unknown }> };
export async function keepLate(
  { _id, lateAnswers: old }: Pick<SubmissionDoc, 'lateAnswers'> & { _id: Types.ObjectId },
  late: Late | undefined,
  also: { sheetKey?: string } = {},
): Promise<void> {
  let change: object = { $set: also };
  if (late) {
    const isSame = (itemId: string, answer: unknown) =>
      Boolean(old && itemId in old.answers) && sameAnswer(old?.answers[itemId].answer, answer);
    const all = Object.entries(late.answers);
    const nothingNew =
      all.length === Object.keys(old?.answers ?? {}).length && all.every(([id, one]) => isSame(id, one.answer));
    // What a person gave a late answer goes with that answer, and not with one that took its place.
    const answers = Object.fromEntries(
      all.map(([id, { answer }]) => [id, { answer, ...(isSame(id, answer) && { score: old?.answers[id].score }) }]),
    );
    change = { $set: { ...also, lateAnswers: { ...old, ...late, answers, open: nothingNew ? old?.open : true } } };
  } else if (old && !old.decision) change = { $set: also, $unset: { lateAnswers: 1 } };
  const written = await Submission.updateOne(
    { _id, 'lateAnswers.newestAt': old?.newestAt ?? null, 'lateAnswers.decision.at': old?.decision?.at ?? null },
    change,
  );
  if (written.matchedCount === 0) throw new AppError('CONFLICT', 'This hand-in changed meanwhile. Try again.');
}

// The hand-ins somebody must still decide on.
export const WAITING = { 'lateAnswers.open': true } as const;

const readTest = (id: string) =>
  Assessment.findById(id, {
    title: 1,
    offeringId: 1,
    status: 1,
    opensAt: 1,
    results: 1,
    resultsPublishedAt: 1,
    lateAnswers: 1,
    proctoring: 1,
    corrections: 1,
    createdBy: 1,
  }).lean();
type Test = NonNullable<Awaited<ReturnType<typeof readTest>>>;

const readAttempts = (filter: QueryFilter<SubmissionDoc>, limit: number) =>
  Submission.find(filter, {
    studentId: 1,
    status: 1,
    total: 1,
    paperId: 1,
    paper: 1,
    answers: 1,
    scores: 1,
    proctor: 1,
    lateAnswers: 1,
    updatedAt: 1,
  })
    .sort({ _id: 1 })
    .limit(limit)
    .lean();
type Attempt = Awaited<ReturnType<typeof readAttempts>>[number];

// When anybody could first see right answers or explanations of a test (`lateRule`).
function answersFrom(test: Pick<AssessmentDoc, 'results' | 'opensAt' | 'resultsPublishedAt'>): Date | null {
  const { release, showAnswers, showExplanations } = rulesOf(test);
  if (!showAnswers && !showExplanations) return null;
  return release === 'instant' ? test.opensAt : (test.resultsPublishedAt ?? null);
}

// An attempt's answers and marks with its late answers counted, or left out. A correction of the test stands over what
// either gives: it is taken off first and laid on again.
export function withLate(
  attempt: Pick<SubmissionDoc, 'answers' | 'scores' | 'proctor'>,
  late: NonNullable<SubmissionDoc['lateAnswers']>,
  paper: readonly PaperItem[],
  test: Pick<AssessmentDoc, 'proctoring' | 'corrections'>,
  counted: boolean,
) {
  const itemOf = new Map(paper.map((item) => [String(item._id), item]));
  const touched = [...new Set([...Object.keys(late.answers), ...Object.keys(late.before ?? {})])];
  const plain: Record<string, Score> = { ...attempt.scores };
  for (const id of touched) {
    const score = uncorrected(plain[id]);
    if (score) plain[id] = score;
    else delete plain[id];
  }
  const kept = { answers: attempt.answers ?? {}, scores: plain };
  const next = counted
    ? countLate<StoredAnswer, Score>(kept, late, (id, answer) => {
        const item = itemOf.get(id);
        const marks = item ? autoGrade(gradableOf(item), givenOf(answer ?? undefined)) : null;
        return marks === null ? undefined : { marks, by: 'auto' };
      })
    : leaveLate<StoredAnswer, Score>(kept, late);
  const { answers, scores } = next.kept;
  for (const id of touched) {
    const item = itemOf.get(id);
    const score = item && settle(scores[id], item, correctionFor(item, test.corrections), givenOf(answers[id]));
    if (score) scores[id] = score;
  }
  return { answers, scores, late: next.late, total: totalOf(paper, scores, test.proctoring, attempt.proctor) };
}

// `by`: who decided; null when the test's own rule did.
type Decision = { counted: boolean; by: string | null; reason: string };

// Written only while the attempt is as it was read; with it, its line in the activity log. A rule has no account of its
// own there: the line names whoever made the test, and says that the rule decided.
async function write(
  attempt: Attempt,
  next: ReturnType<typeof withLate>,
  test: Test,
  { counted, by, reason }: Decision,
  now: Date,
  session: ClientSession,
): Promise<boolean> {
  const { answers, scores, total, late } = next;
  const written = await Submission.updateOne(
    { _id: attempt._id, status: { $ne: 'in_progress' }, updatedAt: attempt.updatedAt },
    {
      $set: {
        answers,
        scores,
        total,
        status: total === null ? 'submitted' : 'graded',
        ...(total !== null && attempt.status !== 'graded' ? { gradedAt: now } : {}),
        lateAnswers: { ...attempt.lateAnswers, ...late, open: false, decision: { counted, at: now, by, reason } },
      },
    },
    { session },
  );
  if (written.matchedCount === 0) return false;
  await writeAudit(
    {
      actorId: by ?? String(test.createdBy),
      action: counted ? 'submission.late_counted' : 'submission.late_left',
      entity: 'submission',
      entityId: String(attempt._id),
      offeringId: test.offeringId ? String(test.offeringId) : undefined,
      reason: reason || undefined,
      before: { total: attempt.total ?? null, counted: attempt.lateAnswers?.decision?.counted ?? null },
      after: { total, counted, answers: Object.keys(late.answers).length, byRule: by === null },
    },
    session,
  );
  return true;
}

// What a student is told. Their marks only where the results are out.
function wordsFor(test: Test, { counted }: Decision, answers: number, was: number | null, is: number | null): string {
  const one = answers === 1;
  const count = `${one ? 'It' : 'They'} ${counted ? (one ? 'counts' : 'count') : one ? 'does not count' : 'do not count'}`;
  const out = test.status === 'results_published' || rulesOf(test).release === 'instant';
  const moved = out && was !== null && is !== null && was !== is;
  return `${answers} of your answers came late. ${count}${
    moved ? `, and your marks went from ${formatMarks(was)} to ${formatMarks(is)}` : ''
  }: ${test.title}`;
}

// Decides the hand-ins of a page that `which` names, each in a transaction of its own, read again and tried again when
// a marker saved meanwhile. Then the code questions are run again, and once results are out, the ranks, and for a
// course its internal marks and attainment, follow. Answers how many were decided and the last one looked at.
async function decide(
  test: Test,
  filter: QueryFilter<SubmissionDoc>,
  decision: Decision,
  now: Date,
  which: (attempt: Attempt) => boolean = () => true,
  read?: PaperReader,
): Promise<{ decided: number; missed: number; last: Attempt['_id'] | null }> {
  const mine: QueryFilter<SubmissionDoc> = { ...filter, assessmentId: test._id, status: { $ne: 'in_progress' } };
  const page = await readAttempts(mine, LATE_PAGE);
  const told = new Map<string, string[]>();
  let decided = 0;
  let missed = 0;
  for (const first of page.filter(which)) {
    let attempt: Attempt | undefined = first;
    let done = false;
    for (let round = 0; attempt?.lateAnswers && !done && round < 3; round++) {
      const current: Attempt = attempt;
      const [paper] = await paperOf([current], read);
      const next = withLate(current, attempt.lateAnswers, paper, test, decision.counted);
      done = await mongoose.connection.transaction((session) => write(current, next, test, decision, now, session));
      if (!done) {
        [attempt] = await readAttempts({ ...mine, _id: current._id }, 1);
        continue;
      }
      const ids = new Set([...Object.keys(next.late.answers), ...Object.keys(current.lateAnswers?.before ?? {})]);
      if (paper.some((item) => item.type === 'code' && ids.has(String(item._id)))) {
        await queueGradeCode(String(current._id), true);
      }
      const words = wordsFor(test, decision, Object.keys(next.late.answers).length, current.total ?? null, next.total);
      told.set(words, [...(told.get(words) ?? []), String(current.studentId)]);
    }
    if (done) decided += 1;
    else if (attempt) missed += 1;
  }
  const last = page.at(-1)?._id ?? null;
  if (decided === 0) return { decided, missed, last };
  const published = test.status === 'results_published';
  if (published) {
    await queueTestStats(String(test._id));
    if (test.offeringId) {
      await queueInternalMarks(String(test.offeringId));
      await queueAttainment(String(test.offeringId));
    }
  }
  // A rule that counts them told the student so when they handed in; only marks they have seen are news.
  if (decision.by !== null || published) {
    const href = assessmentPath(test.offeringId ? String(test.offeringId) : null, String(test._id));
    for (const [title, studentIds] of told) await notify(studentIds, { kind: 'test.late', title, href });
  }
  return { decided, missed, last };
}

const TEST_GONE = 'This test is no longer here.';

// One hand-in, by a person. `seen`: the newest late answer and the last decision they decided from.
export async function decideLate(
  assessmentId: string,
  submissionId: string,
  seen: { newestAt: Date; decidedAt: Date | null },
  decision: Decision,
  now: Date,
): Promise<void> {
  const test = await readTest(assessmentId);
  if (!test) throw new AppError('NOT_FOUND', TEST_GONE);
  const asSeen = { 'lateAnswers.newestAt': seen.newestAt, 'lateAnswers.decision.at': seen.decidedAt };
  const { decided } = await decide(test, { _id: submissionId, ...asSeen }, decision, now);
  if (decided === 0)
    throw new AppError('CONFLICT', 'This hand-in changed meanwhile. Reload the page and decide again.');
}

// The next page of everyone who waited at `now`. Answers where the one after it begins; null when there is none.
export async function decideWaiting(
  assessmentId: string,
  decision: Decision,
  now: Date,
  after: Attempt['_id'] | null = null,
  read?: PaperReader,
): Promise<Attempt['_id'] | null> {
  const test = await readTest(assessmentId);
  if (!test) throw new AppError('NOT_FOUND', TEST_GONE);
  const waiting = { ...WAITING, 'lateAnswers.newestAt': { $lte: now }, ...(after ? { _id: { $gt: after } } : {}) };
  const { missed, last } = await decide(test, waiting, decision, now, undefined, read);
  if (missed > 0) log.warn('late answers still undecided', { assessmentId, count: missed });
  return last;
}

// Whether a class's marks are locked: then nobody decides, the test's own rule neither (law 7).
export const marksLocked = async (offeringId: AssessmentDoc['offeringId']) =>
  Boolean(offeringId && (await Offering.exists({ _id: offeringId, lockedAt: { $ne: null } })));

// What the test's own rule says of these hand-ins. A person's decision stands, also when more came after it.
export async function decideByRule(
  assessmentId: string,
  submissionIds: readonly string[],
  now: Date,
  read?: PaperReader,
): Promise<void> {
  const test = await readTest(assessmentId);
  if (!test || (test.lateAnswers ?? 'ask') === 'ask' || (await marksLocked(test.offeringId))) return;
  const from = answersFrom(test);
  const counts = ({ lateAnswers: late }: Attempt) =>
    Boolean(late && lateRule(test.lateAnswers, late.newestAt, from) === 'count');
  await decide(
    test,
    { _id: { $in: submissionIds }, ...WAITING, 'lateAnswers.decision.by': null },
    { counted: true, by: null, reason: '' },
    now,
    counts,
    read,
  );
}
