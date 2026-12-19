import mongoose, { type ClientSession, type Types } from 'mongoose';
import { writeAudit } from '@/lib/audit';
import { correctionFor, givenOf, settle, totalOf, uncorrected, type Score } from '@/lib/data/attempts';
import { notify } from '@/lib/data/notify';
import { paperOf, readOnce, type PaperItem } from '@/lib/data/papers';
import { countedAttempt } from '@/lib/domain/attempts';
import { assessmentPath } from '@/lib/domain/test-links';
import { formatMarks } from '@/lib/format';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { queueAttainment, queueInternalMarks, queueTestStats } from '@/lib/queue';
import type { RemarkJob } from '@/lib/schemas/jobs';

// `compute/remark` (M20b, TST-04): every hand-in of a test brought in line with its corrections as they are now: a
// question put right is marked by its correction, one whose correction was taken back as it was before (`settle`).
// 500 at a time. An attempt is written only when a mark of it differs, guarded by its `updatedAt`, so a grader saving
// at the same moment is not overwritten: that attempt is read and tried again. Each changed attempt has its audit row
// in the same transaction. Run again, it changes nothing and tells nobody. Then, once results are out, the ranks, and
// for a course its internal marks and attainment, follow (the maximum may have changed even where no mark did), and
// each student whose counted total changed is told.

const PAGE = 500;
const FIELDS = ['studentId', 'attemptNo', 'status', 'total', 'paperId', 'paper', 'scores', 'proctor', 'updatedAt'];

type Test = NonNullable<Awaited<ReturnType<typeof readTest>>>;
const readTest = (id: string) =>
  Assessment.findById(id, {
    title: 1,
    offeringId: 1,
    status: 1,
    attemptPolicy: 1,
    proctoring: 1,
    corrections: 1,
    'items._id': 1,
  }).lean();

// The attempts of a page, or the one to try again, with the answers to the corrected questions only.
const readAttempts = (filter: object, test: Test) =>
  Submission.find(filter)
    .select([...FIELDS, ...(test.corrections ?? []).map((c) => `answers.${String(c.itemId)}`)])
    .sort({ _id: 1 })
    .limit(PAGE)
    .lean();
type Attempt = Awaited<ReturnType<typeof readAttempts>>[number];
type Outcome = { status: Attempt['status']; total: number | null };

// One attempt's scores by the corrections in force, with the questions whose marks change; null when none does.
function remarked(attempt: Attempt, paper: readonly PaperItem[], test: Test) {
  const scores: Record<string, Score> = { ...attempt.scores };
  const changed: string[] = [];
  for (const item of paper) {
    const id = String(item._id);
    const correction = correctionFor(item, test.corrections);
    const stored = scores[id];
    if (!correction && !stored?.was) continue;
    const next = settle(uncorrected(stored), item, correction, givenOf(attempt.answers?.[id]));
    if ((next?.marks ?? null) === (stored?.marks ?? null)) continue;
    if (next) scores[id] = next;
    else delete scores[id];
    changed.push(id);
  }
  if (changed.length === 0) return null;
  return { scores, changed, total: totalOf(paper, scores, test.proctoring, attempt.proctor) };
}

// Written only while the attempt is as it was read; with it, its line in the activity log: the questions' marks and
// the total, before and after.
async function write(
  attempt: Attempt,
  next: NonNullable<ReturnType<typeof remarked>>,
  test: Test,
  job: RemarkJob,
  now: Date,
  session: ClientSession,
): Promise<boolean> {
  const written = await Submission.updateOne(
    { _id: attempt._id, status: { $ne: 'in_progress' }, updatedAt: attempt.updatedAt },
    {
      $set: {
        scores: next.scores,
        total: next.total,
        status: next.total === null ? 'submitted' : 'graded',
        ...(next.total !== null && attempt.status !== 'graded' ? { gradedAt: now } : {}),
      },
    },
    { session },
  );
  if (written.matchedCount === 0) return false;
  const marks = (scores: Record<string, Score> | null | undefined) =>
    Object.fromEntries(next.changed.map((id) => [id, scores?.[id]?.marks ?? null]));
  await writeAudit(
    {
      actorId: job.actorId,
      action: 'submission.corrected',
      entity: 'submission',
      entityId: String(attempt._id),
      offeringId: test.offeringId ? String(test.offeringId) : undefined,
      before: { marks: marks(attempt.scores), total: attempt.total ?? null },
      after: { marks: marks(next.scores), total: next.total },
    },
    session,
  );
  return true;
}

export async function remark(job: RemarkJob, now: Date): Promise<void> {
  const test = await readTest(job.assessmentId);
  if (!test) return;
  const read = readOnce(true);
  const handedIn = { assessmentId: test._id, status: { $ne: 'in_progress' } };
  // Every attempt's standing before and after, by student, for whose counted total changed.
  const standings = new Map<string, { attemptNo: number; before: Outcome; after: Outcome }[]>();
  let changed = 0;
  let after: Types.ObjectId | null = null;
  for (;;) {
    const page: Attempt[] = await readAttempts({ ...handedIn, ...(after ? { _id: { $gt: after } } : {}) }, test);
    if (page.length === 0) break;
    after = page[page.length - 1]._id;
    const papers = await paperOf(page, read);
    for (const [n, first] of page.entries()) {
      let attempt: Attempt | undefined = first;
      let paper = papers[n];
      let outcome: Outcome = { status: first.status, total: first.total ?? null };
      // Read again and tried again when a grader's save came between the read and the write.
      for (let round = 0; attempt && round < 3; round++) {
        const current: Attempt = attempt;
        const next = remarked(current, paper, test);
        if (!next) break;
        const done = await mongoose.connection.transaction((session) => write(current, next, test, job, now, session));
        if (done) {
          outcome = { status: next.total === null ? 'submitted' : 'graded', total: next.total };
          changed += 1;
          break;
        }
        [attempt] = await readAttempts({ ...handedIn, _id: current._id }, test);
        if (attempt) [paper] = await paperOf([attempt], read);
      }
      const mine = standings.get(String(first.studentId)) ?? [];
      mine.push({
        attemptNo: first.attemptNo,
        before: { status: first.status, total: first.total ?? null },
        after: outcome,
      });
      standings.set(String(first.studentId), mine);
    }
  }
  log.info('remarked', { assessmentId: job.assessmentId, changed });
  if (test.status !== 'results_published') return;
  await queueTestStats(job.assessmentId);
  if (test.offeringId) {
    await queueInternalMarks(String(test.offeringId));
    await queueAttainment(String(test.offeringId));
  }
  // The same words go to everyone whose marks moved between the same two numbers, in one notice.
  const number = test.items.findIndex((item) => String(item._id) === job.itemId) + 1;
  const question = number > 0 ? `question ${number}` : 'a question';
  const why = job.undone
    ? `The change to ${question} was taken back.`
    : `${question.charAt(0).toUpperCase()}${question.slice(1)} was put right.`;
  const told = new Map<string, string[]>();
  for (const [studentId, mine] of standings) {
    const counted = (side: 'before' | 'after') =>
      countedAttempt(
        mine.map((a) => ({ attemptNo: a.attemptNo, ...a[side] })),
        test.attemptPolicy,
      )?.total ?? null;
    const [was, is] = [counted('before'), counted('after')];
    if (was === null || is === null || was === is) continue;
    const words = `${test.title}: your marks changed from ${formatMarks(was)} to ${formatMarks(is)}. ${why}`;
    told.set(words, [...(told.get(words) ?? []), studentId]);
  }
  const href = assessmentPath(test.offeringId ? String(test.offeringId) : null, job.assessmentId);
  for (const [words, studentIds] of told) {
    await notify(studentIds, {
      kind: 'test.corrected',
      title: words.length > 160 ? `${words.slice(0, 159)}…` : words,
      href,
    });
  }
}
