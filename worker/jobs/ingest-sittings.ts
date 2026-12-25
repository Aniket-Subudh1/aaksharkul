import mongoose, { type Types } from 'mongoose';
import { countHandIns, handedInWith, MARKED_BY, storedAnswer } from '@/lib/data/attempts';
import { settleCompletion } from '@/lib/data/completion';
import { addEngagement } from '@/lib/data/engagement';
import { paperFromPack, paperOf, readOnce, type PaperItem, type PaperPlan, type PaperReader } from '@/lib/data/papers';
import { countArrived, readPack } from '@/lib/data/sittings';
import { endedIn, lastClose } from '@/lib/domain/attempts';
import { sheetsOf } from '@/lib/domain/sitting';
import { AppError } from '@/lib/errors';
import { ackHandIns, pullHandIns, roomCounts, type PulledHandIn } from '@/lib/integrations/edge';
import { listObjects, readObject } from '@/lib/integrations/storage';
import { log } from '@/lib/log';
import { Assessment } from '@/lib/models/assessment';
import { Lesson } from '@/lib/models/lesson';
import { Submission } from '@/lib/models/submission';
import { redis } from '@/lib/queue';
import { Answer } from '@/lib/schemas/assessment';
import { SealedSheet, type HandIn } from '@/lib/schemas/sitting';
import { acrossWorkspaces, withWorkspace } from '@/lib/tenancy';

// `compute/ingestSittings` (M20c, EXM-05): what was handed in at the edge, made into attempts here. Its scheduler runs it
// every INGEST_MS, and it goes to the queue only while a test the edge takes has opened and is not settled. One queue
// serves every workspace, so the job runs in none and each hand-in is written in its own. An attempt keeps the id its
// ticket gave it, so a hand-in that comes twice is written once.
export const INGEST_MS = 5_000;

const MINUTE_MS = 60_000;
// Attempts written together, each with its sheet of up to 2 MB in memory.
const TOGETHER = 20;
// After a test's end: when its last sheets should be here, when those still missing are fetched from the bucket, and
// when a sitting that says it still runs is taken to have never begun (the device was gone before its clock started).
const SETTLE_MS = MINUTE_MS;
const FETCH_MS = 10 * MINUTE_MS;
const GIVE_UP_MS = 60 * MINUTE_MS;
const FETCHED = 1_000;

const AWAITED = { 'pack.sha256': { $gt: '' }, 'pack.settledAt': null };

type Sent = Pick<HandIn, 'submissionId' | 'sheetKey'>;
type Readers = { plans: Map<string, Promise<PaperPlan>>; papers: PaperReader };

export async function ingestSittings(now: Date): Promise<void> {
  if (!(await acrossWorkspaces(() => Assessment.exists({ ...AWAITED, opensAt: { $lte: now } })))) return;
  const readers: Readers = { plans: new Map(), papers: readOnce(true) };
  const until = now.getTime() + INGEST_MS;
  let pulled: PulledHandIn[];
  do {
    pulled = await pullHandIns();
    await ackHandIns(await bringIn(pulled, readers));
  } while (pulled.length > 0 && Date.now() < until);
  // Nothing waits, though an empty pull is no proof of it (§8.1): once a minute the rooms say who is still missing.
  if (pulled.length === 0 && (await redis().set('sittings-settle', 1, 'EX', 60, 'NX'))) await settle(now, readers);
}

// Writes what was pulled, and answers the leases of what is now kept here.
async function bringIn(pulled: readonly PulledHandIn[], readers: Readers): Promise<string[]> {
  const kept: string[] = [];
  for (const [assessmentId, ofTest] of Map.groupBy(pulled, ({ handIn }) => handIn.assessmentId)) {
    const { workspaceId } = ofTest[0].handIn;
    const written = await withWorkspace(workspaceId, () =>
      writeAll(
        { workspaceId, assessmentId },
        ofTest.map((p) => p.handIn),
        readers,
      ),
    );
    kept.push(...ofTest.filter(({ handIn }) => written.has(handIn.submissionId)).map(({ lease }) => lease));
  }
  return kept;
}

// The hand-ins of one test, a few together. When one of them cannot be written they are tried one by one, so it holds
// up no other: it stays on the queue, which gives it out again.
type InWorkspace = { workspaceId: string; assessmentId: string };
async function writeAll(test: InWorkspace, sent: readonly Sent[], readers: Readers): Promise<Set<string>> {
  const written = new Set<string>();
  const tried = async (some: readonly Sent[]) => {
    await write(test, some, readers);
    some.forEach(({ submissionId }) => written.add(submissionId));
  };
  for (let at = 0; at < sent.length; at += TOGETHER) {
    const some = sent.slice(at, at + TOGETHER);
    try {
      await tried(some);
    } catch {
      for (const one of some) {
        await tried([one]).catch((error: unknown) => log.error('a hand-in not brought in', { ...one, error }));
      }
    }
  }
  if (written.size > 0) log.info('hand-ins brought in', { assessmentId: test.assessmentId, count: written.size });
  return written;
}

const readTest = (id: string) =>
  Assessment.findById(id, { ...MARKED_BY, lateUntil: 1, endedAt: 1, offeringId: 1, mode: 1 }).lean();
type Test = NonNullable<Awaited<ReturnType<typeof readTest>>>;

async function write({ workspaceId, assessmentId }: InWorkspace, sent: readonly Sent[], readers: Readers) {
  const keyOf = new Map(sent.map(({ submissionId, sheetKey }) => [submissionId, sheetKey]));
  const known = await Submission.distinct('_id', { _id: { $in: [...keyOf.keys()] } });
  known.forEach((id) => keyOf.delete(String(id)));
  if (keyOf.size === 0) return;
  const [test, step] = await Promise.all([readTest(assessmentId), Lesson.findOne({ assessmentId }, { _id: 1 }).lean()]);
  if (!test) throw new Error(`No test ${assessmentId} for a hand-in.`);

  const sheets = await Promise.all(
    [...keyOf].map(async ([submissionId, sheetKey]) => {
      const sheet = SealedSheet.parse(JSON.parse(new TextDecoder().decode(await readObject(sheetKey))));
      if (sheet.submissionId !== submissionId || sheet.assessmentId !== assessmentId) {
        throw new Error(`The sheet ${sheetKey} is not of attempt ${submissionId}.`);
      }
      return { sheet, sheetKey };
    }),
  );
  sheets.sort((a, b) => a.sheet.startedAt - b.sheet.startedAt);
  const numbers = await numbersOf(test._id, sheets);
  const attempts = await Promise.all(
    sheets.map(async ({ sheet, sheetKey }, i) => {
      const name = `${sheet.paper.pack}:${String(sheet.paper.pool)}`;
      const plan = readers.plans.get(name) ?? readPack({ workspaceId, assessmentId }, sheet.paper);
      readers.plans.set(name, plan);
      const refs = await paperFromPack(await plan, sheet.submissionId, readers.papers);
      const [paper] = await paperOf([refs], readers.papers);
      return { ...refs, ...attemptOf(sheet, paper, test), attemptNo: numbers[i], sheetKey };
    }),
  );
  const { offeringId } = test;
  await mongoose.connection.transaction(async (session) => {
    await Submission.insertMany(attempts, { session });
    if (!offeringId) return;
    if (test.mode === 'quiz') {
      const started = attempts.map(({ studentId, startedAt }) => ({
        offeringId: String(offeringId),
        studentId,
        at: startedAt,
        inc: { quizAttempts: 1 },
      }));
      await addEngagement(started, session);
    }
    await countHandIns(offeringId, step?._id, attempts, session);
  });
  if (!offeringId || !step) return;
  for (const { studentId, handedInAt } of sheets.map(({ sheet }) => sheet)) {
    await settleCompletion(String(offeringId), studentId, new Date(handedInAt));
  }
}

// The number each attempt has among its student's. The ticket's, unless another attempt took it first: tickets for the
// test and for a second chance may both be given before either is handed in.
async function numbersOf(assessmentId: Types.ObjectId, sheets: readonly { sheet: SealedSheet }[]): Promise<number[]> {
  const studentIds = sheets.map(({ sheet }) => sheet.studentId);
  const made = await Submission.find(
    { assessmentId, studentId: { $in: studentIds } },
    { studentId: 1, attemptNo: 1 },
  ).lean();
  const takenBy = new Map(studentIds.map((id) => [id, [] as number[]]));
  for (const { studentId, attemptNo } of made) takenBy.get(String(studentId))?.push(attemptNo);
  return sheets.map(({ sheet }) => {
    const taken = takenBy.get(sheet.studentId) ?? [];
    const attemptNo = taken.includes(sheet.attemptNo) ? Math.max(...taken) + 1 : sheet.attemptNo;
    taken.push(attemptNo);
    return attemptNo;
  });
}

// The attempt a sheet is, as `startAttempt`, `saveAnswer` and `handInAttempts` would have left it. The service does not
// know the paper: an answer that is not one to its question, or was saved under another section than the question's, is
// left out here.
function attemptOf(sheet: SealedSheet, paper: readonly PaperItem[], test: Test) {
  const itemOf = new Map(paper.map((item) => [String(item._id), item]));
  const asker = { assessmentId: sheet.assessmentId, userId: sheet.studentId };
  const answers: Record<string, NonNullable<ReturnType<typeof storedAnswer>>> = {};
  const spent: Record<string, number> = {};
  const flags: string[] = [];
  const leftOut: string[] = [];
  for (const [itemId, held] of Object.entries(sheet.items)) {
    const item = itemOf.get(itemId);
    const answer = held.answer && Answer.parse(held.answer);
    if (!item || String(item.sectionId ?? null) !== String(held.sectionId) || (answer && answer.type !== item.type)) {
      leftOut.push(itemId);
      continue;
    }
    if (held.flagged) flags.push(itemId);
    if (held.spentSec > 0) spent[itemId] = held.spentSec;
    try {
      const stored = answer && storedAnswer(item, answer, asker);
      if (stored) answers[itemId] = stored;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      leftOut.push(itemId);
    }
  }
  if (leftOut.length > 0) log.warn('answers left out of a sheet', { submissionId: sheet.submissionId, items: leftOut });
  const { submissionId, studentId, chanceId, visits, currentSectionId } = sheet;
  const deadlineAt = new Date(sheet.deadlineAt);
  // Handed in by the student in the seconds before the end their teacher gave the test reached them: at that end.
  const chance = chanceId && test.chances?.find((c) => String(c._id) === chanceId);
  const endedAt = endedIn(chance ? chance.closesAt : (test.lateUntil ?? test.closesAt), test.endedAt);
  const at = new Date(Math.min(sheet.handedInAt, endedAt?.getTime() ?? Infinity));
  return {
    _id: submissionId,
    assessmentId: test._id,
    offeringId: test.offeringId ?? null,
    studentId,
    chanceId,
    via: 'edge' as const,
    startedAt: new Date(sheet.startedAt),
    answers,
    flags,
    spent,
    visits: visits.map((visit) => ({
      sectionId: visit.sectionId,
      startedAt: new Date(visit.startedAt),
      closedAt: visit.closedAt === null ? null : new Date(visit.closedAt),
    })),
    currentSectionId,
    deadlineAt,
    ...handedInWith(
      { deadlineAt, chanceId, answers },
      paper,
      test,
      sheet.extraMin,
      at,
      sheet.by === 'teacher' ? 'teacher' : null,
    ),
  };
}

// --- A test whose sheets are all in ---

async function settle(now: Date, readers: Readers): Promise<void> {
  const closed = await acrossWorkspaces(() =>
    Assessment.find({ ...AWAITED, opensAt: { $lte: now }, closesAt: { $lte: now } })
      .select({
        workspaceId: 1,
        closesAt: 1,
        lateUntil: 1,
        'chances.closesAt': 1,
        'extraTime.minutes': 1,
        minutes: 1,
        endedAt: 1,
      })
      .lean(),
  );
  for (const test of closed) {
    const since = now.getTime() - lastClose(test).getTime();
    if (since < SETTLE_MS) continue;
    await withWorkspace(String(test.workspaceId), () => settleTest(test, since, now, readers)).catch((error: unknown) =>
      log.error('a test not settled', { assessmentId: String(test._id), error }),
    );
  }
}

// Every sheet its room counts is an attempt here, so the test's results may go out.
async function settleTest(
  { _id, workspaceId }: { _id: Types.ObjectId; workspaceId: Types.ObjectId },
  since: number,
  now: Date,
  readers: Readers,
): Promise<void> {
  const test = { workspaceId: String(workspaceId), assessmentId: String(_id) };
  const { answering, handedIn } = await roomCounts(test.assessmentId);
  let missing = handedIn - (await countArrived(_id));
  // A notice the queue lost, or gave up on: the sheet itself is in the bucket.
  if (missing > 0 && since >= FETCH_MS) missing -= (await fetchMissing(test, readers)).size;
  if (missing > 0 || (answering > 0 && since < GIVE_UP_MS)) return;
  if (answering > 0) log.warn('sittings that never began', { ...test, count: answering });
  await Assessment.updateOne({ _id }, { $set: { 'pack.settledAt': now } }, { timestamps: false });
}

async function fetchMissing(test: InWorkspace, readers: Readers): Promise<Set<string>> {
  const folder = sheetsOf(test);
  const here = new Set(
    (await Submission.distinct('_id', { assessmentId: test.assessmentId, via: 'edge' })).map(String),
  );
  const sent = (await listObjects(folder, 'app'))
    .map(({ key }) => ({ submissionId: key.slice(folder.length, folder.length + 24), sheetKey: key }))
    .filter(({ submissionId }) => !here.has(submissionId));
  log.warn('sheets fetched from the bucket', { ...test, count: sent.length });
  return writeAll(test, sent.slice(0, FETCHED), readers);
}
