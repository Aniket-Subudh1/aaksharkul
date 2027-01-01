import { createHash, randomUUID } from 'node:crypto';
import { QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnyKeys, Types } from 'mongoose';
import type { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  endTest,
  giveMinutes,
  gradeSubmission,
  messageTakers,
  publishResults,
  reorderItems,
  saveProctoring,
  updateAssessmentSettings,
} from '@/app/(app)/courses/[offeringId]/assessments/actions';
import { changeEnrollments, setEnrollmentStatus } from '@/app/(app)/courses/actions';
import { removeMember, setMemberStatus } from '@/app/(app)/people/actions';
import { deleteGroup, takeFromGroup } from '@/app/(app)/people/groups/actions';
import { giveTest } from '@/app/(app)/tests/actions';
import { deleteSeries, giveSeries, takeFromSeries } from '@/app/(app)/tests/series/actions';
import { correctItem, decideAllLate, decideLate, takeBackChance } from '@/app/(app)/tests/[aid]/actions';
import {
  enterSection,
  flagItem,
  saveAnswer,
  sendLateAnswers,
  sittingTicket,
  startAttempt,
  submitAttempt,
} from '@/app/(attempt)/courses/[offeringId]/assessments/[aid]/attempt/actions';
import { POST as appStart } from '@/app/api/mobile/v1/assessments/[assessmentId]/attempts/route';
import { GET as appLobby } from '@/app/api/mobile/v1/assessments/[assessmentId]/route';
import { POST as appTicket } from '@/app/api/mobile/v1/assessments/[assessmentId]/ticket/route';
import { assessmentAccess } from '@/lib/auth/access';
import { loadViewer } from '@/lib/auth/session';
import {
  getAssessmentPage as pageOf,
  getBuilder,
  getMonitor,
  getSubmissionForGrading,
  listSubmissions,
} from '@/lib/data/assessments';
import { handInAttempts } from '@/lib/data/attempts';
import { takersAmong } from '@/lib/data/members';
import { withPapers, type PaperItem } from '@/lib/data/papers';
import { toStudentItem } from '@/lib/data/questions';
import { db } from '@/lib/db';
import { itemsOf, unlock } from '@/lib/domain/pack';
import { drawSections } from '@/lib/domain/papers';
import { renderRichText } from '@/lib/domain/rich-text';
import {
  applySave,
  attemptId,
  deadlineOf,
  handedInAt,
  newSheet,
  openSection,
  packKey,
  paperFile,
  readTicket,
  sheetsOf,
  takeLate,
  termsFor,
} from '@/lib/domain/sitting';
import { env } from '@/lib/env';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { AuditLog } from '@/lib/models/audit-log';
import { BankItem } from '@/lib/models/bank-item';
import { EngagementDaily } from '@/lib/models/engagement-daily';
import { Enrollment } from '@/lib/models/enrollment';
import { Group } from '@/lib/models/group';
import { Lesson } from '@/lib/models/lesson';
import { LessonProgress } from '@/lib/models/lesson-progress';
import { Membership } from '@/lib/models/membership';
import { Notification } from '@/lib/models/notification';
import { Offering } from '@/lib/models/offering';
import { Paper } from '@/lib/models/paper';
import { Submission } from '@/lib/models/submission';
import { TestGrant } from '@/lib/models/test-grant';
import { TestSeries } from '@/lib/models/test-series';
import { startMobileSession } from '@/lib/mobile/session';
import { computeQueue, redis } from '@/lib/queue';
import { ASSESSMENT_LIMITS, type Answer } from '@/lib/schemas/assessment';
import { DecideLateJob, TakenOutJob } from '@/lib/schemas/jobs';
import {
  Kit,
  Pack,
  PaperOrder,
  Pool,
  RoomCall,
  type RoomOpening,
  SealedSheet,
  type Change,
  type HandIn,
  type RoomCounts,
} from '@/lib/schemas/sitting';
import { withWorkspace } from '@/lib/tenancy';
import { startComputeWorker } from '@/worker/jobs/compute';
import { ingestSittings } from '@/worker/jobs/ingest-sittings';
import { decideLateJob } from '@/worker/jobs/late-answers';
import { packPaper } from '@/worker/jobs/pack-paper';
import { takenOut } from '@/worker/jobs/taken-out';
import {
  enroll,
  makeAssessment,
  makeCourse,
  makeOffering,
  makeUser,
  newId,
  openedMarks,
  signInAs,
  TEST_WORKSPACE_ID,
} from '../factories';
import { browser, switchBrowser } from '../next-request';

// M20c T5 (EXM-02, EXM-05): the ticket to a sitting, and hand-ins brought back from the edge. The bucket, the room and
// the queue are stand-ins that keep what they were given; the service itself is tried in tests/edge, and its rules
// (`lib/domain/sitting.ts`) make the sheets here.
const files = vi.hoisted(() => new Map<string, Uint8Array | string>());
vi.mock('@/lib/integrations/storage', () => ({
  putObject: async (key: string, body: Uint8Array | string) => void files.set(key, body),
  readObject: async (key: string) => {
    const body = files.get(key);
    if (body === undefined) throw new Error(`no object ${key}`);
    return new Uint8Array(typeof body === 'string' ? new TextEncoder().encode(body) : body);
  },
  listObjects: async (prefix: string) =>
    [...files.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: 1, modifiedAt: new Date() })),
  presignDownload: async (key: string) => `https://bucket.test/${key}`,
}));

const EDGE = {
  EDGE_URL: 'https://edge.test',
  EDGE_TICKET_KEY: 'a-key-both-sides-hold-for-these-tests',
  EDGE_PAPER_KEY: 'a-key-only-our-server-holds-in-tests',
  EDGE_QUEUE_ID: 'queue-1',
  CLOUDFLARE_ACCOUNT_ID: 'account-1',
  CLOUDFLARE_API_TOKEN: 'token-1',
};
const NO_EDGE = Object.fromEntries(Object.keys(EDGE).map((name) => [name, undefined]));

// Cloudflare: each room's last opening, whom it was told of as taken out, and its counts; and the queue, where a message pulled is out until it is
// acknowledged or its lease ends (`again`).
const openings = new Map<string, RoomOpening>();
let removals: { aid: string; studentIds: string[] }[] = [];
const counts = new Map<string, RoomCounts>();
let queue: { id: string; body: string; lease: string | null }[] = [];
let calls: string[] = [];
const again = () => queue.forEach((message) => (message.lease = null));
function cloudflare(url: string, init: RequestInit | undefined): Response {
  const { pathname } = new URL(url);
  calls.push(pathname);
  const json = (result: unknown) => Response.json({ success: true, errors: [], result });
  if (pathname.endsWith('/messages/pull')) {
    const given = queue.filter((message) => !message.lease).slice(0, 100);
    given.forEach((message) => (message.lease = randomUUID()));
    return json({ messages: given.map(({ id, lease, body }) => ({ id, lease_id: lease, body })) });
  }
  if (pathname.endsWith('/messages/ack')) {
    const { acks }: { acks: { lease_id: string }[] } = JSON.parse(String(init?.body));
    queue = queue.filter((message) => !acks.some((ack) => ack.lease_id === message.lease));
    return json({ ackCount: acks.length });
  }
  const [, aid = ''] = /^\/sit\/room\/([a-f\d]{24})/.exec(pathname) ?? [];
  if (pathname.endsWith('/counts')) {
    return Response.json(counts.get(aid) ?? { started: 0, answering: 0, handedIn: 0 });
  }
  const told = RoomCall.parse(JSON.parse(String(init?.body)));
  if (told.t === 'open') {
    openings.set(aid, told);
    return new Response(null, { status: 204 });
  }
  removals.push({ aid, studentIds: told.studentIds });
  return Response.json({ begun: [] });
}

beforeAll(async () => {
  await db();
  for (const model of [
    Assessment,
    AuditLog,
    BankItem,
    EngagementDaily,
    Enrollment,
    Group,
    Lesson,
    LessonProgress,
    Paper,
    Submission,
    TestGrant,
    TestSeries,
  ]) {
    await model.createCollection();
    await model.createIndexes();
  }
});
beforeEach(async () => {
  Object.assign(env(), EDGE);
  vi.restoreAllMocks();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => cloudflare(String(url), init));
  files.clear();
  openings.clear();
  counts.clear();
  [queue, calls, removals] = [[], [], []];
  await redis().del('sittings-settle', 'sittings-late', 'sittings-folders');
  await computeQueue().obliterate({ force: true });
  // In every workspace, past the guard on queries: the job looks across them all.
  await Assessment.collection.updateMany({}, { $set: { pack: null } });
});
afterAll(async () => {
  await computeQueue().close();
  await redis().quit();
});

const MIN = 60_000;
const WEEK = 7 * 24 * 60 * MIN;
const soon = (minutes: number) => new Date(Date.now() + minutes * MIN);
const istLocal = (at: Date) => new Date(at.getTime() + 330 * MIN).toISOString().slice(0, 16);
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

type Item = Record<string, unknown>;
const four = (words: string[]) => words.map((text) => ({ _id: newId(), text }));
function choice(text: string, over: Item = {}): Item {
  const options = four(['Yes', 'No', 'Never', 'Perhaps']);
  return {
    _id: newId(),
    type: 'mcq',
    prompt: doc(text),
    maxMarks: 2,
    negativeMarks: 0.5,
    options,
    answer: { optionId: options[0]._id },
    ...over,
  };
}
function ordering(text: string): Item {
  const options = four(['one', 'two', 'three']);
  return {
    _id: newId(),
    type: 'ordering',
    prompt: doc(text),
    maxMarks: 3,
    options,
    answer: { optionIds: options.map((o) => o._id) },
  };
}
// A question of every kind that is marked at once.
const objective = (): Item[] => {
  const several = four(['a', 'b', 'c']);
  const pairs = ['x', 'y', 'z'].map((left) => ({ _id: newId(), left, rightId: newId(), right: `${left}!` }));
  return [
    choice('Right'),
    choice('Wrong'),
    choice('Skipped'),
    {
      _id: newId(),
      type: 'msq',
      prompt: doc('Several'),
      maxMarks: 2,
      partialCredit: true,
      options: several,
      answer: { optionIds: [several[0]._id, several[1]._id] },
    },
    { _id: newId(), type: 'true_false', prompt: doc('True?'), maxMarks: 1, answer: { truth: true } },
    { _id: newId(), type: 'numeric', prompt: doc('How much?'), maxMarks: 1, answer: { value: 5, tolerance: 0.5 } },
    {
      _id: newId(),
      type: 'fill_blank',
      prompt: doc('Fill.'),
      maxMarks: 1,
      template: 'A ___ here',
      blanks: [{ accepted: ['word'] }],
    },
    {
      _id: newId(),
      type: 'matching',
      prompt: doc('Match.'),
      maxMarks: 3,
      pairs,
      second: {
        first: 'en',
        language: 'hi',
        prompt: doc('मिलाइए।'),
        pairs: pairs.map((pair) => ({ pairId: pair._id, left: `${pair.left} हिंदी`, right: `${pair.right} हिंदी` })),
      },
    },
    ordering('Order.'),
  ];
};
const written = (): Item => ({ _id: newId(), type: 'text', prompt: doc('Write.'), maxMarks: 5 });

// What the student does with a question.
type Sent = z.input<typeof Answer>;
type Done = { answer: Sent | null; flagged: boolean; spentSec: number };
const wordsOf = (item: PaperItem): string => JSON.stringify(item.prompt);
function done(item: PaperItem): Done | null {
  const optionId = (text: string) => String(item.options?.find((o) => o.text === text)?._id);
  const said = (answer: Sent | null, flagged = false, spentSec = 7) => ({ answer, flagged, spentSec });
  if (wordsOf(item).includes('Skipped')) return said(null, true, 0);
  switch (item.type) {
    case 'mcq':
      return said({ type: 'mcq', optionId: optionId(wordsOf(item).includes('Wrong') ? 'No' : 'Yes') }, true, 31);
    case 'msq':
      return said({ type: 'msq', optionIds: [optionId('a'), optionId('c')] });
    case 'true_false':
      return said({ type: 'true_false', truth: true });
    case 'numeric':
      return said({ type: 'numeric', value: 5.4 });
    case 'fill_blank':
      return said({ type: 'fill_blank', texts: [' Word '] });
    case 'matching': {
      const matches = (item.pairs ?? []).map((pair) => ({ left: String(pair._id), right: String(pair.rightId) }));
      return said({ type: 'matching', matches: matches.slice(0, 2) });
    }
    case 'ordering':
      return said({ type: 'ordering', optionIds: ['one', 'two', 'three'].map(optionId) });
    case 'text':
      return said({ type: 'text', text: JSON.stringify(doc('My answer.')) });
    default:
      return null;
  }
}

const standalone = async (items: Item[], over: AnyKeys<AssessmentDoc> = {}) => {
  const teacher = await makeUser({ presets: ['teacher'] });
  const student = await makeUser();
  const test = await makeAssessment({
    offeringId: null,
    ownerIds: [teacher._id],
    givenTo: { everyone: true, groupIds: [] },
    mode: 'written_test',
    durationMin: 30,
    items,
    ...over,
  });
  return { teacher, student, aid: String(test._id) };
};
const ticketFor = async (aid: string) => {
  const given = await sittingTicket({ assessmentId: aid });
  if (!given.ok) throw new Error(given.message);
  if (!given.data) throw new Error('no ticket');
  const ticket = await readTicket(given.data.ticket, EDGE.EDGE_TICKET_KEY, Date.now());
  if (!ticket) throw new Error('not a ticket');
  return { ...given.data, ticket };
};

// A sheet as the service seals it, in the bucket, with its notice on the queue.
type Sat = {
  aid: string;
  studentId: string;
  submissionId?: string;
  attemptNo?: number;
  chanceId?: string | null;
  startedAt?: number;
  at?: number;
  by?: HandIn['by'];
  workspaceId?: string;
  fill?: (
    sheet: ReturnType<typeof newSheet>,
    terms: NonNullable<ReturnType<typeof termsFor>>,
    deadline: number,
  ) => typeof sheet;
  // What came after the end, and when (M27).
  late?: { at: number; changes: Change[] }[];
};
function seal(sat: Sat): HandIn {
  const { aid: assessmentId, studentId, chanceId = null, workspaceId = TEST_WORKSPACE_ID, by = 'student' } = sat;
  const { submissionId = String(newId()), attemptNo = 1, startedAt = Date.now() } = sat;
  const opening = openings.get(assessmentId);
  const terms = opening && termsFor(opening, { studentId, chanceId });
  if (!terms) throw new Error('This test has no room, or no such window.');
  const deadlineAt = deadlineOf(startedAt, terms);
  const begun = newSheet(terms, startedAt);
  const filled = sat.fill ? sat.fill(begun, terms, deadlineAt) : begun;
  const late = (sat.late ?? []).reduce<SealedSheet['late']>(
    (kept, { at, changes }) => takeLate(filled, kept, changes, at)?.late ?? kept,
    null,
  );
  const sheet: SealedSheet = SealedSheet.parse({
    v: 1,
    workspaceId,
    assessmentId,
    submissionId,
    studentId,
    attemptNo,
    chanceId,
    startedAt,
    deadlineAt,
    extraMin: terms.extraMin,
    paper: { pack: opening.paper.pack, pool: opening.paper.pool },
    handedInAt: handedInAt(deadlineAt, sat.at ?? startedAt),
    by,
    ...filled,
    heardAt: startedAt + 5_000,
    late,
  });
  const body = JSON.stringify(sheet);
  const hash = createHash('sha256').update(body).digest('hex');
  const sheetKey = `${sheetsOf(sheet)}${submissionId}-${hash}.json`;
  files.set(sheetKey, body);
  const notice = { workspaceId, assessmentId, submissionId, sheetKey, startedAt, handedInAt: sheet.handedInAt, by };
  send(notice);
  return notice;
}
const send = (notice: HandIn) => queue.push({ id: randomUUID(), body: JSON.stringify(notice), lease: null });
const attemptsAt = (aid: string) => Submission.find({ assessmentId: aid }).sort({ attemptNo: 1 }).lean();

describe('the ticket to a sitting', () => {
  it('is the same sitting for every device, before the test opens too, and writes nothing', async () => {
    const { student, aid } = await standalone(objective(), {
      opensAt: soon(24 * 60),
      closesAt: soon(25 * 60),
      shuffleItems: true,
      shuffleOptions: true,
    });
    await packPaper({ assessmentId: aid });
    const before = await Assessment.findById(aid).lean();
    const audits = await AuditLog.countDocuments({});
    await signInAs(student);
    const first = await ticketFor(aid);
    await signInAs(student);
    const second = await ticketFor(aid);
    expect(second.ticket.submissionId).toBe(first.ticket.submissionId);
    expect(first.ticket).toMatchObject({
      v: 1,
      workspaceId: TEST_WORKSPACE_ID,
      assessmentId: aid,
      studentId: String(student._id),
      attemptNo: 1,
      chanceId: null,
      notAfter: (before?.closesAt.getTime() ?? 0) + WEEK,
    });
    // Someone taken out while the checks before a ticket were made cannot begin with it.
    expect(first.ticket.givenAt).toBeLessThanOrEqual(Date.now() - 5_000);
    const name = before?.pack?.sha256 ?? '';
    const file = paperFile(first.ticket, name, 'pack');
    expect(first).toMatchObject({
      socket: 'wss://edge.test/sit/ws',
      submissionId: first.ticket.submissionId,
      notAfter: first.ticket.notAfter,
      pack: { url: `https://bucket.test/${file}`, sha256: name, bytes: before?.pack?.bytes },
      title: before?.title,
      path: `/tests/${aid}`,
      takerName: student.name,
      timed: true,
      shared: false,
      atOnce: false,
    });
    expect(await Submission.countDocuments({ assessmentId: aid })).toBe(0);
    expect(await AuditLog.countDocuments({})).toBe(audits);
    expect(await Assessment.findById(aid).lean()).toEqual(before);
    // Another student's sitting is another one.
    await signInAs(await makeUser());
    expect((await ticketFor(aid)).ticket.submissionId).not.toBe(first.ticket.submissionId);
  });

  it('says this attempt’s order, locked until the start, and the one its attempt then has', async () => {
    const [items, bankOwner] = [objective(), newId()];
    const bank = await BankItem.create(
      [...Array.from({ length: 4 }, (_, n) => ordering(`Bank ${n}`))].map((item) => ({
        ...item,
        ownerId: bankOwner,
        createdBy: bankOwner,
      })),
    );
    const [own, drawn] = [newId(), newId()];
    const { student, aid } = await standalone(
      items.map((item) => ({ ...item, sectionId: own })),
      {
        ownerIds: [bankOwner],
        shuffleItems: true,
        shuffleOptions: true,
        sections: [
          { _id: own, title: 'Own' },
          { _id: drawn, title: 'Drawn', draw: { count: 2, marksEach: 4, negativeEach: 1 } },
        ],
      },
    );
    await packPaper({ assessmentId: aid });
    await signInAs(student);
    const { ticket, order, pack } = await ticketFor(aid);
    const locked = new Uint8Array(Buffer.from(order, 'base64'));
    expect(Buffer.from(locked).toString('latin1')).not.toContain(String(bank[0]._id).slice(0, 8));
    const text = await unlock(locked, await packKey(aid, pack.sha256, EDGE.EDGE_PAPER_KEY));
    const told: { id: string; order: string | null }[] = JSON.parse(text);
    expect(told).toHaveLength(items.length + 2);

    seal({ aid, studentId: ticket.studentId, submissionId: ticket.submissionId });
    await ingestSittings(new Date());
    const [attempt] = await attemptsAt(aid);
    expect(String(attempt._id)).toBe(ticket.submissionId);
    expect(attempt.paper.map((ref) => ({ id: String(ref._id), order: ref.order ?? null }))).toEqual(told);
    // A list of steps never starts right: a student who leaves it alone would believe it answered.
    const [{ paper }] = await withPapers([attempt]);
    const steps = paper.filter((item) => item.type === 'ordering');
    expect(steps).toHaveLength(3);
    for (const item of steps) expect(item.options?.map((o) => o.text)).not.toEqual(['one', 'two', 'three']);

    // What the device puts together is what our own server's page shows for the same attempt.
    const file = (name: string, kind: 'pack' | 'pool') =>
      files.get(paperFile({ workspaceId: TEST_WORKSPACE_ID, assessmentId: aid }, name, kind)) ?? '';
    const packKeyHex = await packKey(aid, pack.sha256, EDGE.EDGE_PAPER_KEY);
    const packed = Pack.parse(
      JSON.parse(await unlock(Uint8Array.from(Buffer.from(file(pack.sha256, 'pack'))), packKeyHex)),
    );
    const stored = (await Assessment.findById(aid).lean())?.pack;
    const pool = Pool.parse(JSON.parse(Buffer.from(file(stored?.pool ?? '', 'pool')).toString()));
    const given = pool.sections.flatMap((section) =>
      (drawSections(pool.sections, ticket.submissionId)?.get(section.id) ?? []).map((id) => ({
        ...pool.items[id].item,
        sectionId: section.id,
        maxMarks: section.marksEach,
        negativeMarks: section.negativeEach,
      })),
    );
    const shown = paper.map((item) => {
      const { rubric, code, prompt, second, ...rest } = toStudentItem(item, ticket.submissionId, false);
      expect([rubric, code]).toEqual([null, null]);
      return {
        ...rest,
        prompt: prompt && renderRichText(prompt),
        second: second && { ...second, prompt: second.prompt && renderRichText(second.prompt) },
      };
    });
    expect(itemsOf(packed, given, PaperOrder.parse(told), ticket.submissionId)).toEqual(shown);
    expect(shown.some((item) => item.pairs && item.second)).toBe(true);
    expect(shown[0].prompt).toMatch(/^<p>/);
  });

  // M27: papers and ids were made with the tickets' key until our server had one of its own.
  it('is the same sitting after the change of keys, for a test packed before it', async () => {
    const { student, aid } = await standalone(objective(), { shuffleItems: true, shuffleOptions: true });
    Object.assign(env(), { EDGE_PAPER_KEY: EDGE.EDGE_TICKET_KEY });
    await packPaper({ assessmentId: aid });
    await Assessment.updateOne({ _id: aid }, { $unset: { 'pack.keyName': 1 } });
    await signInAs(student);
    const before = await ticketFor(aid);
    const orderOf = async ({ order, pack }: typeof before) =>
      unlock(new Uint8Array(Buffer.from(order, 'base64')), await packKey(aid, pack.sha256, EDGE.EDGE_TICKET_KEY));

    Object.assign(env(), EDGE);
    const after = await ticketFor(aid);
    expect(after.submissionId).toBe(before.submissionId);
    expect(await orderOf(after)).toBe(await orderOf(before));
    seal({ aid, studentId: String(student._id), submissionId: before.submissionId });
    await ingestSittings(new Date());
    expect((await attemptsAt(aid)).map(({ _id }) => String(_id))).toEqual([before.submissionId]);

    // A test packed since then is another matter: the service could work neither out.
    const newer = await standalone([choice('One')]);
    await packPaper({ assessmentId: newer.aid });
    await signInAs(newer.student);
    const { ticket } = await ticketFor(newer.aid);
    const { assessmentId, studentId, attemptNo, chanceId } = ticket;
    const who = { assessmentId, studentId, attemptNo, chanceId };
    expect(ticket.submissionId).toBe(await attemptId(who, EDGE.EDGE_PAPER_KEY));
    expect(ticket.submissionId).not.toBe(await attemptId(who, EDGE.EDGE_TICKET_KEY));
  });

  it('names the small paper to a browser that can open it, and the other to one that does not say so', async () => {
    const { student, aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    await signInAs(student);
    const packed = (await Assessment.findById(aid).lean())?.pack;
    const url = (kind: 'pack' | 'small') =>
      `https://bucket.test/${paperFile({ workspaceId: TEST_WORKSPACE_ID, assessmentId: aid }, packed?.sha256 ?? '', kind)}`;
    const given = async (asked: Parameters<typeof sittingTicket>[0]) => {
      const answer = await sittingTicket(asked);
      return answer.ok ? answer.data?.pack : null;
    };
    const name = { sha256: packed?.sha256 };
    expect(await given({ assessmentId: aid, gzip: true })).toEqual({
      ...name,
      url: url('small'),
      bytes: packed?.small,
    });
    expect(await given({ assessmentId: aid })).toEqual({ ...name, url: url('pack'), bytes: packed?.bytes });
    // One packed before M27 has no small one.
    await Assessment.updateOne({ _id: aid }, { $unset: { 'pack.small': 1 } });
    expect(await given({ assessmentId: aid, gzip: true })).toEqual({ ...name, url: url('pack'), bytes: packed?.bytes });
  });

  it('is refused as a start is: not given, closed, no attempt left, or for the teacher', async () => {
    const { teacher, student, aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    await signInAs(teacher);
    expect(await sittingTicket({ assessmentId: aid })).toMatchObject({ code: 'FORBIDDEN' });

    await signInAs(student);
    seal({ aid, studentId: String(student._id) });
    await ingestSittings(new Date());
    expect(await sittingTicket({ assessmentId: aid })).toMatchObject({
      code: 'CONFLICT',
      message: 'You have used all your attempts.',
    });
    await Assessment.updateOne({ _id: aid }, { $set: { attemptsAllowed: 2 } });
    expect((await ticketFor(aid)).ticket.attemptNo).toBe(2);
    await Assessment.updateOne({ _id: aid }, { $set: { givenTo: { everyone: false, groupIds: [] } } });
    expect(await sittingTicket({ assessmentId: aid })).toMatchObject({
      code: 'FORBIDDEN',
      message: 'You are no longer in this test. Ask your teacher.',
    });
    await signInAs(await makeUser());
    await expect(sittingTicket({ assessmentId: aid })).rejects.toMatchObject({ digest: expect.any(String) });

    await signInAs(student);
    const closed = { givenTo: { everyone: true, groupIds: [] }, closesAt: soon(-1) };
    await Assessment.updateOne({ _id: aid }, { $set: closed });
    expect(await sittingTicket({ assessmentId: aid })).toMatchObject({
      code: 'CLOSED',
      message: expect.stringMatching(/^This closed on/),
    });
    // Someone with extra minutes may still be writing then, and may have to go on with another device.
    const extraTime = [{ userId: student._id, minutes: 20 }];
    await Assessment.updateOne({ _id: aid }, { $set: { extraTime } });
    expect((await ticketFor(aid)).ticket.notAfter).toBe(closed.closesAt.getTime() + WEEK + 20 * MIN);
  });

  it('is for the second chance once the test has closed, and that is another sitting', async () => {
    const { student, aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    await signInAs(student);
    const { ticket: own } = await ticketFor(aid);
    const chance = { _id: newId(), userIds: [student._id], groupIds: [], opensAt: soon(-1), closesAt: soon(30) };
    const chances = [{ ...chance, reason: 'Ill', by: newId(), at: new Date() }];
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-5), chances } });
    const { ticket } = await ticketFor(aid);
    expect(ticket).toMatchObject({ chanceId: String(chance._id), attemptNo: 1 });
    expect(ticket.notAfter).toBe(chance.closesAt.getTime() + WEEK);
    expect(ticket.submissionId).not.toBe(own.submissionId);
  });

  it('is not given where our own server takes the test', async () => {
    const { student, aid } = await standalone([choice('One')], { attemptsAllowed: 2 });
    await signInAs(student);
    const none = { ok: true, data: null };
    expect(await sittingTicket({ assessmentId: aid })).toEqual(none);
    await packPaper({ assessmentId: aid });
    Object.assign(env(), NO_EDGE);
    expect(await sittingTicket({ assessmentId: aid })).toEqual(none);
    // An attempt that runs here goes on here.
    await startAttempt({ assessmentId: aid, agree: 'true' });
    Object.assign(env(), EDGE);
    expect(await sittingTicket({ assessmentId: aid })).toEqual(none);
    expect(await pageOf(aid)).toMatchObject({ check: 'resume', sitting: null });
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({ ok: true });
  });

  it('is the only way into a test that is packed', async () => {
    const { student, aid } = await standalone([choice('One')], { opensAt: soon(-1), closesAt: soon(60) });
    await signInAs(student);
    expect(await pageOf(aid)).toMatchObject({ check: 'start', sitting: null });
    await packPaper({ assessmentId: aid });
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({
      code: 'CONFLICT',
      message: 'Reload the page, then start.',
    });
    expect(await Submission.countDocuments({ assessmentId: aid })).toBe(0);
    Object.assign(env(), NO_EDGE);
    expect(await pageOf(aid)).toMatchObject({ check: 'start', sitting: null });
  });

  it('is asked for again by a device only when something it depends on has changed', async () => {
    const [opensAt, closesAt] = [soon(-1), soon(60)];
    const { student, aid } = await standalone([choice('One')], { opensAt, closesAt, attemptsAllowed: 2 });
    await packPaper({ assessmentId: aid });
    const keyNow = async () => {
      const page = await pageOf(aid);
      return page.view === 'student' && page.sitting ? page.sitting.key : null;
    };
    // On a computer two students share, neither goes on with what was kept for the other.
    await signInAs(await makeUser());
    const seen = [await keyNow()];
    await signInAs(student);
    expect(await pageOf(aid)).toMatchObject({ sitting: { opensAt }, awaited: true });
    seen.push(await keyNow());
    expect(await keyNow()).toBe(seen[1]);
    for (const change of [
      { closesAt: soon(90) },
      { extraTime: [{ userId: student._id, minutes: 5 }] },
      { results: { release: 'instant' } },
    ]) {
      await Assessment.updateOne({ _id: aid }, { $set: change });
      seen.push(await keyNow());
    }
    expect((await ticketFor(aid)).atOnce).toBe(true);
    seal({ aid, studentId: String(student._id), submissionId: (await ticketFor(aid)).submissionId });
    await ingestSittings(new Date());
    seen.push(await keyNow());
    expect(new Set(seen)).toHaveLength(seen.length);
    expect(seen).not.toContain(null);
    // Nothing is left to begin, and nobody else is shown a way in.
    await Assessment.updateOne({ _id: aid }, { $set: { attemptsAllowed: 1 } });
    await signInAs(student);
    expect(await keyNow()).toBeNull();
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-20), extraTime: [] } });
    await signInAs(await makeUser());
    expect(await keyNow()).toBeNull();
  });

  // The student app takes such a test in the browser until it knows the way itself, with the ticket.
  it('is given to the student app, which is told where the test is taken until it asks', async () => {
    const opensAt = soon(60);
    const { student, aid } = await standalone([choice('One')], { opensAt, closesAt: soon(120) });
    await packPaper({ assessmentId: aid });
    const { _id, sessionVersion } = student;
    const viewer = await loadViewer(String(_id), sessionVersion, { ws: TEST_WORKSPACE_ID, learner: true });
    if (!viewer) throw new Error('no viewer');
    const { token } = await startMobileSession({ id: String(_id), sessionVersion }, viewer);
    const app = <T>(
      route: (request: Request, context: { params: Promise<{ assessmentId: string }> }) => T,
      body = {},
    ) => {
      switchBrowser(new Map());
      browser.authorization = `Bearer ${token}`;
      const request = new Request('http://localhost/api/mobile/v1', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return route(request, { params: Promise.resolve({ assessmentId: aid }) });
    };
    const where = expect.stringMatching(
      new RegExp(`Take this test in your browser: http://[a-z0-9-]+\\.localhost:3000/tests/${aid}$`),
    );
    expect(await (await app(appLobby)).json()).toMatchObject({
      check: { action: 'none', reason: where },
      sitting: { opensAt: opensAt.toISOString() },
    });
    await Assessment.updateOne({ _id: aid }, { $set: { opensAt: soon(-1) } });
    expect(await (await app(appLobby)).json()).toMatchObject({ check: { action: 'none', reason: where } });
    const refused = await app(appStart, { agree: true });
    expect([refused.status, await refused.json()]).toEqual([409, { code: 'CLOSED', message: where }]);
    const given = await app(appTicket);
    expect(given.status).toBe(200);
    expect(Kit.parse(await given.json())).toMatchObject({ submissionId: expect.any(String), path: `/tests/${aid}` });

    // Where our server takes it, the app starts as before and there is no ticket.
    Object.assign(env(), NO_EDGE);
    expect(await (await app(appLobby)).json()).toMatchObject({
      check: { action: 'start', reason: null },
      sitting: null,
    });
    expect((await app(appTicket)).status).toBe(409);
    expect((await app(appStart, { agree: true })).status).toBe(200);
  });
});

describe('a hand-in from the edge', () => {
  // Everything an attempt leaves behind but the time it was written, and where it was taken.
  async function left(aid: string, studentId: string) {
    const [attempt] = await attemptsAt(aid);
    const { via, sheetKey, createdAt, updatedAt, flags, ...rest } = attempt;
    expect([createdAt, updatedAt]).toEqual([expect.any(Date), expect.any(Date)]);
    const [days, progress, enrolment, audits] = await Promise.all([
      EngagementDaily.find({ studentId }, { _id: 0, createdAt: 0, updatedAt: 0 }).lean(),
      LessonProgress.find({ studentId }, { _id: 0, createdAt: 0, updatedAt: 0 }).lean(),
      Enrollment.find({ studentId }, { completedAt: 1 }).lean(),
      AuditLog.countDocuments({ entityId: { $in: [aid, String(attempt._id)] } }),
    ]);
    const flagged = flags.map(String).toSorted();
    return { how: { via, sheetKey }, all: plain({ ...rest, flagged, days, progress, enrolment, audits }) };
  }
  async function forget(aid: string, studentId: string) {
    await Submission.deleteMany({ assessmentId: aid });
    await EngagementDaily.deleteMany({ studentId });
    await LessonProgress.deleteMany({ studentId });
    await Enrollment.updateMany({ studentId }, { $set: { completedAt: null } });
  }

  // A test of two parts, the first with no way back, the second drawn from a bank.
  async function inParts(over: AnyKeys<AssessmentDoc> = {}) {
    const [first, second, ownerId] = [newId(), newId(), newId()];
    const banked = [ordering('Bank order'), ...Array.from({ length: 5 }, (_, n) => choice(`Bank ${n}`))];
    await BankItem.create(banked.map((item) => ({ ...item, ownerId, createdBy: ownerId })));
    return standalone(
      objective().map((item) => ({ ...item, sectionId: first })),
      {
        ownerIds: [ownerId],
        shuffleItems: true,
        shuffleOptions: true,
        sections: [
          { _id: first, title: 'First', locked: true, durationMin: 20 },
          { _id: second, title: 'Second', draw: { count: 4, marksEach: 3, negativeEach: 1 } },
        ],
        ...over,
      },
    );
  }
  // A course's test, which may stand between its lessons: the student has nothing else to do in the course.
  async function inCourse(over: AnyKeys<AssessmentDoc>, step = false) {
    const [course, teacher, student] = [await makeCourse(), await makeUser({ presets: ['teacher'] }), await makeUser()];
    const offering = await makeOffering({ courseId: course._id, facultyIds: [teacher._id], category: 'skill' });
    await enroll(offering._id, student._id);
    const test = await makeAssessment({ offeringId: offering._id, durationMin: 30, items: objective(), ...over });
    if (step) {
      const at = { offeringId: offering._id, moduleId: newId(), order: 0, published: true };
      await Lesson.create({ ...at, kind: 'quiz', title: 'Check', assessmentId: test._id });
    }
    return { teacher, student, aid: String(test._id) };
  }
  type World = Awaited<ReturnType<typeof standalone>>;
  const correction = (aid: string) =>
    Assessment.findById(aid)
      .lean()
      .then((test) => ({
        itemId: test?.items.find((item) => JSON.stringify(item.prompt).includes('Wrong'))?._id,
        kind: 'full',
        reason: 'Two were right',
        by: newId(),
        at: new Date(),
      }));
  const withChance = async () => {
    const w = await standalone(objective(), { opensAt: soon(-120), closesAt: soon(-60) });
    const chance = { _id: newId(), userIds: [w.student._id], groupIds: [], opensAt: soon(-5), closesAt: soon(20) };
    const chances = [{ ...chance, reason: 'Ill', by: newId(), at: new Date() }];
    await Assessment.updateOne({ _id: w.aid }, { $set: { chances } });
    return w;
  };
  const cases: [string, () => Promise<World>, HandIn['by']][] = [
    ['a test in parts that draws from a bank', () => inParts(), 'student'],
    ['at the deadline', () => inParts(), 'deadline'],
    ['ended by its teacher', () => inParts(), 'teacher'],
    ['with a written answer, which waits for its marks', () => standalone([...objective(), written()]), 'student'],
    [
      'late, in the time that allows it',
      () => standalone(objective(), { closesAt: soon(-10), lateUntil: soon(60) }),
      'student',
    ],
    ['in a second chance', withChance, 'deadline'],
    ['a course’s quiz between its lessons', () => inCourse({ mode: 'quiz' }, true), 'student'],
    ['a course’s written test', () => inCourse({ mode: 'written_test' }), 'deadline'],
  ];
  it.each(cases)('is the attempt our own server makes: %s', async (_, make, by) => {
    const { student, aid } = await make();
    const studentId = String(student._id);
    if (by === 'teacher') await Assessment.updateOne({ _id: aid }, { $push: { corrections: await correction(aid) } });
    // Longer for this student, so the deadline and what is late both depend on it.
    if (by === 'deadline') {
      await Assessment.updateOne({ _id: aid }, { $set: { extraTime: [{ userId: student._id, minutes: 7 }] } });
    }
    await packPaper({ assessmentId: aid });

    // Through today's actions, as where there is no edge.
    await signInAs(student);
    Object.assign(env(), NO_EDGE);
    expect(await startAttempt({ assessmentId: aid, agree: 'true' })).toMatchObject({ ok: true });
    Object.assign(env(), EDGE);
    const [{ _id, startedAt, attemptNo, chanceId, paper }] = await withPapers(await attemptsAt(aid));
    const submissionId = String(_id);
    const inSections = Map.groupBy(paper, (item) => (item.sectionId ? String(item.sectionId) : null));
    for (const [sectionId, items] of inSections) {
      if (sectionId && sectionId !== [...inSections.keys()][0]) {
        expect(await enterSection({ submissionId, sectionId })).toMatchObject({ ok: true });
      }
      for (const item of items) {
        const [itemId, act] = [String(item._id), done(item)];
        if (act?.answer) {
          const { answer, spentSec } = act;
          expect(await saveAnswer({ submissionId, itemId, answer, spentSec })).toMatchObject({ ok: true });
        }
        if (act?.flagged) await flagItem({ submissionId, itemId, flagged: true });
      }
    }
    const [running] = await attemptsAt(aid);
    const at = by === 'deadline' ? running.deadlineAt.getTime() : Date.now();
    expect(await handInAttempts([submissionId], new Date(at), by === 'teacher' ? 'teacher' : null)).toBe(1);
    const ours = await left(aid, studentId);
    await forget(aid, studentId);

    // The same answers at the edge.
    const opened = new Map(running.visits.map((visit) => [String(visit.sectionId), visit.startedAt.getTime()]));
    const { sheetKey } = seal({
      aid,
      studentId,
      submissionId,
      attemptNo,
      chanceId: chanceId ? String(chanceId) : null,
      startedAt: startedAt.getTime(),
      at,
      by,
      fill: (sheet, terms, deadline) => {
        for (const [sectionId, items] of inSections) {
          const now = sectionId ? (opened.get(sectionId) ?? 0) : startedAt.getTime();
          if (sectionId && sectionId !== sheet.currentSectionId) {
            const next = openSection(sheet, sectionId, terms, deadline, now);
            if (!next.ok) throw new Error(next.why);
            sheet = next.sheet;
          }
          const changes = items.flatMap((item) => {
            const act = done(item);
            return act ? [{ ...act, itemId: String(item._id), sectionId, c: 1 }] : [];
          });
          const saved = applySave(sheet, changes, terms, deadline, now);
          expect(saved.held).toEqual({});
          sheet = saved.sheet;
        }
        return sheet;
      },
    });
    await ingestSittings(new Date());
    const theirs = await left(aid, studentId);
    expect(theirs.all).toEqual(ours.all);
    expect([ours.how, theirs.how]).toEqual([
      { via: 'server', sheetKey: null },
      { via: 'edge', sheetKey },
    ]);
    // The marks are real ones, not two empty papers that agree.
    expect(Object.keys(theirs.all.scores).length).toBeGreaterThan(5);
    expect(queue).toEqual([]);

    // Brought twice, it is written once, and nothing is counted again.
    send({ ...seal({ aid, studentId, submissionId }), sheetKey });
    await ingestSittings(new Date());
    expect((await left(aid, studentId)).all).toEqual(ours.all);
    expect(queue).toEqual([]);
  });

  const answered = (item: PaperItem, over: Item = {}) => ({
    itemId: String(item._id),
    sectionId: item.sectionId ? String(item.sectionId) : null,
    c: 1,
    answer: { type: 'mcq' as const, optionId: String(item.options?.find((o) => o.text === 'Yes')?._id) },
    flagged: false,
    spentSec: 3,
    ...over,
  });
  const paperNow = async (aid: string) => {
    const kept = await Paper.findOne({ assessmentId: aid, bankItemId: null }).lean();
    const [{ paper }] = await withPapers([
      { paperId: kept?._id ?? null, paper: (kept?.items ?? []).map(({ _id }) => ({ _id })) },
    ]);
    return paper;
  };

  it('leaves out what is no answer to its question, and what was saved under another section', async () => {
    const [a, b] = [newId(), newId()];
    const items = ['Good', 'Other type', 'Not an option', 'Moved', 'Outside'].map((text, n) =>
      choice(text, { sectionId: n < 4 ? a : b }),
    );
    const sections = [
      { _id: a, title: 'A' },
      { _id: b, title: 'B' },
    ];
    const { student, aid } = await standalone(items, { sections });
    await packPaper({ assessmentId: aid });
    const [good, otherType, notOption, moved] = await paperNow(aid);
    seal({
      aid,
      studentId: String(student._id),
      fill: (sheet) => ({
        ...sheet,
        items: Object.fromEntries(
          [
            answered(good),
            answered(otherType, { answer: { type: 'true_false', truth: true } }),
            answered(notOption, { answer: { type: 'mcq', optionId: String(newId()) } }),
            answered(moved, { sectionId: String(b) }),
            answered(good, { itemId: String(newId()) }),
          ].map(({ itemId, ...held }) => [itemId, held]),
        ),
      }),
    });
    await ingestSittings(new Date());
    const [attempt] = await attemptsAt(aid);
    expect(Object.keys(attempt.answers ?? {})).toEqual([String(good._id)]);
    expect(attempt).toMatchObject({ status: 'graded', total: 2 });
  });

  it('is marked against the paper it names, whatever the test says by then', async () => {
    const { student, aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    const [item] = await paperNow(aid);
    seal({
      aid,
      studentId: String(student._id),
      fill: (sheet) => {
        const { itemId, ...held } = answered(item);
        return { ...sheet, items: { [itemId]: held } };
      },
    });
    await Assessment.updateOne({ _id: aid }, { $set: { items: [choice('Another')] } });
    await ingestSittings(new Date());
    const [attempt] = await attemptsAt(aid);
    expect(attempt).toMatchObject({ total: 2, paper: [{ _id: item._id }] });
  });

  it('that cannot be read holds up no other, and stays on the queue', async () => {
    const { aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    const students = await Promise.all(Array.from({ length: 3 }, () => makeUser()));
    const [first, lost, last] = students.map(({ _id }) => seal({ aid, studentId: String(_id) }));
    const sheet = files.get(lost.sheetKey) ?? '';
    files.delete(lost.sheetKey);
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await ingestSittings(new Date());
    expect((await attemptsAt(aid)).map((a) => String(a._id)).toSorted()).toEqual(
      [first.submissionId, last.submissionId].toSorted(),
    );
    expect(queue.map((message) => JSON.parse(message.body).submissionId)).toEqual([lost.submissionId]);
    expect(failed).toHaveBeenCalled();
    files.set(lost.sheetKey, sheet);
    again();
    await ingestSittings(new Date());
    expect(await attemptsAt(aid)).toHaveLength(3);
    expect(queue).toEqual([]);
  });

  it('whose sheet is another attempt’s, or another test’s, is not written', async () => {
    const { aid } = await standalone([choice('One')]);
    const other = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    await packPaper({ assessmentId: other.aid });
    const [mine, theirs] = [
      seal({ aid, studentId: String(newId()) }),
      seal({ aid: other.aid, studentId: String(newId()) }),
    ];
    queue.length = 0;
    send({ ...mine, submissionId: String(newId()) });
    send({ ...mine, submissionId: theirs.submissionId, sheetKey: theirs.sheetKey });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await ingestSittings(new Date());
    expect(await attemptsAt(aid)).toEqual([]);
    expect(queue).toHaveLength(2);
  });

  it('of the test and of a second chance, both ticketed as the first attempt, are the first and the second', async () => {
    const { student, aid } = await standalone([choice('One')]);
    const chance = { _id: newId(), userIds: [student._id], groupIds: [], opensAt: soon(-1), closesAt: soon(60) };
    const chances = [{ ...chance, reason: 'Ill', by: newId(), at: new Date() }];
    await Assessment.updateOne({ _id: aid }, { $set: { chances } });
    await packPaper({ assessmentId: aid });
    const studentId = String(student._id);
    const later = seal({ aid, studentId, chanceId: String(chance._id), startedAt: Date.now() });
    const earlier = seal({ aid, studentId, startedAt: Date.now() - 20 * MIN });
    await ingestSittings(new Date());
    expect((await attemptsAt(aid)).map((a) => [String(a._id), a.attemptNo])).toEqual([
      [earlier.submissionId, 1],
      [later.submissionId, 2],
    ]);
  });

  it('is written in its own workspace, more than one pull at a time', async () => {
    const mine = await standalone([choice('One')]);
    await packPaper({ assessmentId: mine.aid });
    const elsewhere = String(newId());
    const theirs = await withWorkspace(elsewhere, async () => {
      const test = await makeAssessment({ offeringId: null, durationMin: 30, items: [choice('Two')] });
      await packPaper({ assessmentId: String(test._id) });
      return String(test._id);
    });
    for (let n = 0; n < 130; n++) seal({ aid: mine.aid, studentId: String(newId()) });
    seal({ aid: theirs, studentId: String(newId()), workspaceId: elsewhere });
    await ingestSittings(new Date());
    expect(await Submission.countDocuments({ assessmentId: mine.aid })).toBe(130);
    expect(await Submission.countDocuments({ assessmentId: theirs })).toBe(0);
    const [attempt] = await withWorkspace(elsewhere, () => attemptsAt(theirs));
    expect(String(attempt.workspaceId)).toBe(elsewhere);
    expect(queue).toEqual([]);
  });
});

// M27 (EXM-09): three questions of two marks each. The first was answered in time, and the second came after the end.
describe('answers that came after the end', () => {
  const held = (item: PaperItem, c: number, words: string): Change => ({
    itemId: String(item._id),
    sectionId: item.sectionId ? String(item.sectionId) : null,
    c,
    answer: { type: 'mcq', optionId: String(item.options?.find((o) => o.text === words)?._id) },
    flagged: false,
    spentSec: 3,
  });
  const questions = () => [choice('One'), choice('Two'), choice('Three')];
  async function ready(over: AnyKeys<AssessmentDoc> = {}) {
    const w = await standalone(questions(), over);
    await packPaper({ assessmentId: w.aid });
    const kept = await Paper.findOne({ assessmentId: w.aid, bankItemId: null }).lean();
    const [{ paper }] = await withPapers([
      { paperId: kept?._id ?? null, paper: (kept?.items ?? []).map(({ _id }) => ({ _id })) },
    ]);
    return { ...w, paper };
  }
  type Ready = Awaited<ReturnType<typeof ready>>;
  const GONE = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };
  const startedAt = Date.now() - 40 * MIN;
  const END = startedAt + 30 * MIN;
  // One student's sheet, with what came late, each time it is delivered.
  function sheetOf({ aid, paper, student }: Ready, studentId = String(student._id)) {
    const sat = { aid, studentId, submissionId: String(newId()), startedAt, at: END };
    const fill: Sat['fill'] = (sheet) => {
      const { itemId, ...first } = held(paper[0], 1, 'Yes');
      return { ...sheet, items: { [itemId]: first } };
    };
    return {
      submissionId: sat.submissionId,
      deliver: (...late: { at: number; changes: Change[] }[]) => seal({ ...sat, fill, late }),
    };
  }
  const bring = async () => {
    await redis().del('sittings-late', 'sittings-folders', 'sittings-settle');
    again();
    await ingestSittings(new Date());
    expect(queue).toEqual([]);
  };
  const read = async (id: string) => {
    const attempt = await Submission.findById(id).lean();
    if (!attempt) throw new Error('no such attempt');
    return attempt;
  };
  const lateOf = async (id: string) => {
    const { lateAnswers } = await read(id);
    return Object.fromEntries(
      Object.entries(lateAnswers?.answers ?? {}).map(([itemId, { answer }]) => [itemId, String(answer?.optionId)]),
    );
  };
  const option = (item: PaperItem, words: string) => String(item.options?.find((o) => o.text === words)?._id);
  const decide = async (id: string, counted: boolean, reason = '') =>
    decideLate({
      submissionId: id,
      counted: String(counted),
      seenAt: (await read(id)).lateAnswers?.newestAt.getTime() ?? 0,
      reason,
    });
  const told = async (userId: Types.ObjectId) =>
    (await Notification.find({ userId, kind: 'test.late' }).sort({ _id: 1 }).lean()).map(({ title }) => title);

  it('stand beside the sheet, whichever notice comes first, and a notice that comes again changes nothing', async () => {
    const w = await ready();
    const [, two, three] = w.paper;
    const first = { at: END + MIN, changes: [held(two, 1, 'Yes')] };
    const second = { at: END + 2 * MIN, changes: [held(three, 1, 'No')] };
    const students = await Promise.all(Array.from({ length: 3 }, () => makeUser()));
    const [inOrder, backwards, together] = students.map(({ _id }) => sheetOf(w, String(_id)));
    inOrder.deliver();
    await bring();
    const sealed = await read(inOrder.submissionId);
    expect(sealed).toMatchObject({ status: 'graded', total: 2 });
    inOrder.deliver(first);
    await bring();
    inOrder.deliver(first, second);
    await bring();
    backwards.deliver(first, second);
    await bring();
    backwards.deliver(first);
    await bring();
    backwards.deliver();
    await bring();
    together.deliver(first, second);
    together.deliver();
    together.deliver(first);
    await bring();
    for (const { submissionId } of [inOrder, backwards, together]) {
      const attempt = await read(submissionId);
      expect(await lateOf(submissionId)).toEqual({
        [String(two._id)]: option(two, 'Yes'),
        [String(three._id)]: option(three, 'No'),
      });
      expect(attempt.lateAnswers).toMatchObject({
        open: true,
        heardAt: new Date(startedAt + 5_000),
        arrivedAt: new Date(first.at),
        newestAt: new Date(second.at),
      });
      // What was handed in stays as it was.
      expect(attempt.answers).toEqual(sealed.answers);
      expect([attempt.total, attempt.attemptNo]).toEqual([2, 1]);
    }
  });

  it('leave out what is no answer to a question of the paper', async () => {
    const w = await ready();
    const one = sheetOf(w);
    one.deliver({
      at: END + MIN,
      changes: [
        { ...held(w.paper[1], 1, 'Yes'), itemId: String(newId()) },
        { ...held(w.paper[1], 1, 'Yes'), answer: { type: 'true_false', truth: true } },
        held(w.paper[2], 1, 'Yes'),
      ],
    });
    await bring();
    expect(Object.keys(await lateOf(one.submissionId))).toEqual([String(w.paper[2]._id)]);
  });

  it('are looked for in the bucket when the queue lost their notice, until eight days after the test was settled', async () => {
    const w = await ready();
    const one = sheetOf(w);
    one.deliver();
    await bring();
    await Assessment.updateOne(
      { _id: w.aid },
      { $set: { 'pack.settledAt': new Date(Date.now() - 9 * 24 * 60 * MIN) } },
    );
    one.deliver({ at: END + MIN, changes: [held(w.paper[1], 1, 'Yes')] });
    queue = [];
    await bring();
    expect((await read(one.submissionId)).lateAnswers).toBeUndefined();
    await Assessment.updateOne(
      { _id: w.aid },
      { $set: { 'pack.settledAt': new Date(Date.now() - 7 * 24 * 60 * MIN) } },
    );
    await bring();
    expect(Object.keys(await lateOf(one.submissionId))).toHaveLength(1);
  });

  it('count once their teacher says so, and are taken off again with a reason; the student is told each time', async () => {
    const w = await ready();
    const [one, two, three] = w.paper;
    const sheet = sheetOf(w);
    sheet.deliver({ at: END + 7 * MIN, changes: [held(two, 1, 'Yes'), held(three, 1, 'No')] });
    await bring();
    await signInAs(w.teacher);
    expect(await listSubmissions(w.aid, { waiting: true }, 1)).toMatchObject({
      waiting: 1,
      canDecide: true,
      total: 1,
      rows: [{ id: sheet.submissionId, waits: true }],
    });
    const before = await read(sheet.submissionId);
    expect((await getSubmissionForGrading(w.aid, sheet.submissionId)).late).toMatchObject({
      bySaves: true,
      open: true,
      decision: null,
      canDecide: true,
      without: 2,
      with: 3.5,
      unmarked: [],
      questions: [
        {
          number: 2,
          section: null,
          before: { marks: 0 },
          late: { marks: 2, answer: { optionId: option(two, 'Yes') } },
        },
        { number: 3, section: null, before: { marks: 0 }, late: { marks: -0.5 } },
      ],
    });
    expect(await decide(sheet.submissionId, true)).toMatchObject({ ok: true });
    const counted = await read(sheet.submissionId);
    expect(counted).toMatchObject({
      status: 'graded',
      total: 3.5,
      lateAnswers: { open: false, decision: { counted: true } },
    });
    expect(Object.keys(counted.answers ?? {})).toHaveLength(3);
    expect(String(counted.answers?.[String(one._id)]?.optionId)).toBe(option(one, 'Yes'));
    // The same pressed twice is no second decision; another needs a reason.
    expect(await decide(sheet.submissionId, true)).toMatchObject({ ok: true });
    expect(await decide(sheet.submissionId, false)).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await decide(sheet.submissionId, false, 'Seen writing after the bell.')).toMatchObject({ ok: true });
    const left = await read(sheet.submissionId);
    expect([left.answers, left.scores, left.total]).toEqual([before.answers, before.scores, before.total]);
    expect(left.lateAnswers?.decision).toMatchObject({ counted: false, reason: 'Seen writing after the bell.' });
    const lines = await AuditLog.find({ entityId: sheet.submissionId }).sort({ _id: 1 }).lean();
    expect(lines.map(({ action, reason }) => [action, reason ?? null])).toEqual([
      ['submission.late_counted', null],
      ['submission.late_left', 'Seen writing after the bell.'],
    ]);
    expect(await told(w.student._id)).toHaveLength(2);
    await signInAs(w.student);
    expect(await pageOf(w.aid)).toMatchObject({
      attempts: [{ lateAnswers: { answers: 2, counted: false, reason: 'Seen writing after the bell.' } }],
    });
  });

  it('that come after a decision wait for another, which needs no reason', async () => {
    const w = await ready();
    const [, two, three] = w.paper;
    const sheet = sheetOf(w);
    const first = { at: END + MIN, changes: [held(two, 1, 'Yes')] };
    sheet.deliver(first);
    await bring();
    await signInAs(w.teacher);
    await decide(sheet.submissionId, true);
    // Someone has this page open while more comes.
    const seenAt = first.at;
    sheet.deliver(first, { at: END + 2 * MIN, changes: [held(three, 1, 'Yes')] });
    await bring();
    const more = await read(sheet.submissionId);
    expect(more).toMatchObject({ lateAnswers: { open: true, decision: { counted: true } } });
    expect(more.answers?.[String(three._id)]).toBeUndefined();
    expect(more.scores?.[String(two._id)]?.marks).toBe(2);
    expect(await decideLate({ submissionId: sheet.submissionId, counted: 'true', seenAt })).toMatchObject({
      code: 'CONFLICT',
    });
    expect(await decide(sheet.submissionId, true)).toMatchObject({ ok: true });
    expect(await read(sheet.submissionId)).toMatchObject({ total: 6, lateAnswers: { open: false } });
    expect(await decide(sheet.submissionId, false, 'A second thought.')).toMatchObject({ ok: true });
    expect(Object.keys((await read(sheet.submissionId)).answers ?? {})).toEqual([String(w.paper[0]._id)]);
  });

  it('do not take marks given to the answers before them', async () => {
    const w = await ready();
    const sheet = sheetOf(w);
    sheet.deliver({ at: END + MIN, changes: [held(w.paper[1], 1, 'Yes'), held(w.paper[2], 1, 'Yes')] });
    await bring();
    await signInAs(w.teacher);
    const ids = w.paper.map(({ _id }) => String(_id));
    const marks = async (lateAt: number) =>
      gradeSubmission({
        submissionId: sheet.submissionId,
        lateAt,
        'item[]': ids,
        'marks[]': ['1', '1', '1'],
        'was[]': await openedMarks(sheet.submissionId, ids),
        'comment[]': ['', '', ''],
        'criterion[]': [],
        'criterionMarks[]': [],
      });
    await decide(sheet.submissionId, true);
    expect(await marks(0)).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect((await read(sheet.submissionId)).total).toBe(6);
    const { lateAt } = (await getSubmissionForGrading(w.aid, sheet.submissionId)).submission;
    expect(await marks(lateAt ?? 0)).toMatchObject({ ok: true });
    expect((await read(sheet.submissionId)).total).toBe(3);
  });

  it('of everyone are decided at once, the first fifty now and the others by the worker', async () => {
    const w = await ready();
    const sheets = Array.from({ length: 60 }, () => sheetOf(w, String(newId())));
    for (const { deliver } of sheets) deliver({ at: END + MIN, changes: [held(w.paper[1], 1, 'Yes')] });
    await bring();
    await signInAs(w.teacher);
    expect(await decideAllLate({ assessmentId: w.aid, counted: 'true' })).toMatchObject({
      ok: true,
      data: { message: 'Late answers counted for 50 hand-ins. The other 10 follow in a minute.' },
    });
    const open = { assessmentId: w.aid, 'lateAnswers.open': true };
    expect(await Submission.countDocuments(open)).toBe(10);
    const [job] = await computeQueue().getJobs(['waiting', 'delayed', 'prioritized']);
    expect(job.name).toBe('decideLate');
    await decideLateJob(DecideLateJob.parse(job.data));
    expect(await Submission.countDocuments(open)).toBe(0);
    expect(await Submission.countDocuments({ assessmentId: w.aid, 'lateAnswers.decision.counted': true })).toBe(60);
  });

  it('count by the test’s own rule, unless the right answers were out before they came', async () => {
    const results = { release: 'instant' as const, showAnswers: true };
    const changes = (w: Ready) => [held(w.paper[1], 1, 'Yes'), held(w.paper[2], 1, 'Yes')];
    const counts = await ready({ lateAnswers: 'count' });
    const out = await ready({ lateAnswers: 'count', results, opensAt: new Date(startedAt - MIN) });
    const asks = await ready();
    const sheets = [counts, out, asks].map((w) => ({ w, sheet: sheetOf(w) }));
    for (const { w, sheet } of sheets) sheet.deliver({ at: END + MIN, changes: changes(w) });
    await bring();
    const [byRule, waits, asked] = await Promise.all(sheets.map(({ sheet }) => read(sheet.submissionId)));
    expect(byRule).toMatchObject({ total: 6, lateAnswers: { open: false, decision: { counted: true, by: null } } });
    expect([waits.lateAnswers?.open, asked.lateAnswers?.open]).toEqual([true, true]);
    expect(await AuditLog.findOne({ entityId: String(byRule._id) }).lean()).toMatchObject({ after: { byRule: true } });
    // The page said so when it was handed in.
    expect(await told(counts.student._id)).toEqual([]);
  });

  it('wait while a course’s marks are locked, for a person and for the rule alike', async () => {
    const teacher = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ facultyIds: [teacher._id] });
    const w = await ready({ offeringId: offering._id, ownerIds: [], givenTo: undefined, lateAnswers: 'count' });
    await Offering.updateOne({ _id: offering._id }, { $set: { lockedAt: new Date(), lockedBy: teacher._id } });
    const sheet = sheetOf(w);
    sheet.deliver({ at: END + MIN, changes: [held(w.paper[1], 1, 'Yes')] });
    await bring();
    expect((await read(sheet.submissionId)).lateAnswers?.open).toBe(true);
    await signInAs(teacher);
    expect(await decide(sheet.submissionId, true)).toMatchObject({ ok: false });
    expect(await decideAllLate({ assessmentId: w.aid, counted: 'true' })).toMatchObject({ ok: false });
    expect((await listSubmissions(w.aid, {}, 1)).canDecide).toBe(false);
    await decideLateJob({ assessmentId: w.aid, actorId: String(teacher._id), counted: true, at: Date.now() });
    expect((await read(sheet.submissionId)).lateAnswers?.open).toBe(true);
  });

  it('are decided by whoever manages the test alone', async () => {
    const helper = await makeUser({ presets: ['teacher'] });
    const w = await ready({ helperIds: [helper._id] });
    const sheet = sheetOf(w);
    sheet.deliver({ at: END + MIN, changes: [held(w.paper[1], 1, 'Yes')] });
    await bring();
    for (const person of [helper, w.student, await makeUser({ presets: ['teacher'] })]) {
      await signInAs(person);
      await expect(decide(sheet.submissionId, true)).rejects.toMatchObject(GONE);
      await expect(decideAllLate({ assessmentId: w.aid, counted: 'true' })).rejects.toMatchObject(GONE);
    }
    await signInAs(helper);
    expect((await getSubmissionForGrading(w.aid, sheet.submissionId)).late).toMatchObject({ canDecide: false });
    expect((await read(sheet.submissionId)).lateAnswers?.open).toBe(true);
  });

  // A test taken through our own server: its page sends again what was refused because time was over.
  describe('at our own server', () => {
    async function begun(over: AnyKeys<AssessmentDoc> = {}) {
      const w = await standalone([...questions(), written()], { pack: null, ...over });
      await signInAs(w.student);
      await startAttempt({ assessmentId: w.aid, agree: 'true' });
      const [attempt] = await attemptsAt(w.aid);
      const [{ paper }] = await withPapers([attempt]);
      const submissionId = String(attempt._id);
      const answer = (item: PaperItem, words: string) => ({
        itemId: String(item._id),
        answer: { type: 'mcq' as const, optionId: option(item, words) },
      });
      const end = (minutesAgo: number) =>
        Submission.updateOne({ _id: submissionId }, { $set: { deadlineAt: soon(-minutesAgo) } });
      return { ...w, submissionId, paper, answer, end };
    }

    it('are kept once time is over, all that were sent before with them, and nothing while it is not', async () => {
      const w = await begun();
      const { submissionId, paper, answer } = w;
      const send = (...answers: ReturnType<typeof answer>[]) => sendLateAnswers({ submissionId, answers });
      expect(await send(answer(paper[1], 'Yes'))).toMatchObject({
        ok: true,
        data: { handedInAt: null, taken: 0, late: null },
      });
      expect(await saveAnswer({ submissionId, ...answer(paper[0], 'Yes') })).toMatchObject({ ok: true });
      await w.end(1);
      const sent = await send(answer(paper[0], 'Yes'), answer(paper[1], 'Yes'));
      expect(sent).toMatchObject({
        ok: true,
        data: { handedInAt: expect.any(Number), late: { answers: 1 }, countsLate: false },
      });
      const handed = await read(submissionId);
      expect(handed).toMatchObject({ status: 'submitted', autoSubmitted: true });
      expect(Object.keys(handed.answers ?? {})).toEqual([String(paper[0]._id)]);
      // Sent again, and then with another.
      await send(answer(paper[1], 'Yes'));
      expect(await send(answer(paper[2], 'No'))).toMatchObject({ data: { late: { answers: 2 } } });
      expect(await lateOf(submissionId)).toEqual({
        [String(paper[1]._id)]: option(paper[1], 'Yes'),
        [String(paper[2]._id)]: option(paper[2], 'No'),
      });
      await signInAs(w.teacher);
      expect(await decide(submissionId, true)).toMatchObject({ ok: true });
      // The written answer still waits to be marked.
      expect(await read(submissionId)).toMatchObject({
        status: 'submitted',
        total: null,
        lateAnswers: { open: false },
      });
    });

    it('are refused when they are another’s, after seven days, or once a warning ended the attempt', async () => {
      const w = await begun();
      const { submissionId, paper, answer } = w;
      const send = () => sendLateAnswers({ submissionId, answers: [answer(paper[1], 'Yes')] });
      await w.end(1);
      await signInAs(await makeUser());
      expect(await send()).toMatchObject({ ok: false, code: 'NOT_FOUND' });
      await signInAs(w.student);
      await send();
      await Submission.updateOne({ _id: submissionId }, { $set: { submittedAt: soon(-8 * 24 * 60) } });
      expect(await send()).toMatchObject({ ok: false, code: 'CLOSED' });
      await Submission.updateOne({ _id: submissionId }, { $set: { submittedAt: soon(-2), endedBy: 'warnings' } });
      expect(await send()).toMatchObject({ ok: false, code: 'CLOSED' });
    });

    it('of a section whose own time is over are kept while the attempt runs', async () => {
      const [a, b] = [newId(), newId()];
      const items = [choice('One', { sectionId: a }), choice('Two', { sectionId: b })];
      const w = await standalone(items, {
        pack: null,
        sections: [
          { _id: a, title: 'A', durationMin: 1 },
          { _id: b, title: 'B' },
        ],
      });
      await signInAs(w.student);
      await startAttempt({ assessmentId: w.aid, agree: 'true' });
      const [attempt] = await attemptsAt(w.aid);
      const [{ paper }] = await withPapers([attempt]);
      await Submission.updateOne({ _id: attempt._id }, { $set: { 'visits.0.startedAt': soon(-5) } });
      const sent = await sendLateAnswers({
        submissionId: String(attempt._id),
        answers: paper.map((item) => ({
          itemId: String(item._id),
          answer: { type: 'mcq' as const, optionId: option(item, 'Yes') },
        })),
      });
      expect(sent).toMatchObject({ data: { handedInAt: null, taken: 1, late: { answers: 1 } } });
      expect(await read(String(attempt._id))).toMatchObject({ status: 'in_progress', lateAnswers: { open: true } });
    });

    it('a clock that ran out does not hand in an attempt that was given minutes meanwhile', async () => {
      const { submissionId, aid, end } = await begun();
      expect(await submitAttempt({ submissionId, timeUp: true })).toEqual({
        ok: true,
        data: { next: `/tests/${aid}/attempt` },
      });
      expect((await read(submissionId)).status).toBe('in_progress');
      await end(0);
      await submitAttempt({ submissionId, timeUp: true }).catch(() => null);
      expect((await read(submissionId)).status).toBe('submitted');
    });
  });
});

describe('a test whose hand-ins are awaited', () => {
  const settledAt = async (aid: string) => (await Assessment.findById(aid).lean())?.pack?.settledAt ?? null;
  const closed = async (minutes: number, over: AnyKeys<AssessmentDoc> = {}) => {
    const w = await standalone([choice('One')], over);
    await packPaper({ assessmentId: w.aid });
    await Assessment.updateOne({ _id: w.aid }, { $set: { closesAt: soon(-minutes) } });
    return w;
  };
  // As a run a minute later, when the rooms may be asked again.
  const run = async () => {
    await redis().del('sittings-settle', 'sittings-late', 'sittings-folders');
    calls = [];
    await ingestSittings(new Date());
  };

  it('is asked after only once it has opened, and seldom once all are in', async () => {
    const { aid } = await standalone([choice('One')], { opensAt: soon(5), closesAt: soon(60) });
    await packPaper({ assessmentId: aid });
    await run();
    expect(calls).toEqual([]);
    await Assessment.updateOne({ _id: aid }, { $set: { opensAt: soon(-5) } });
    await run();
    expect(calls).toHaveLength(1);
    // While it is open nobody asks the room, and nothing is settled.
    expect(await settledAt(aid)).toBeNull();
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-2) } });
    await run();
    expect(await settledAt(aid)).toBeInstanceOf(Date);
    // For late answers the queue is then read once a minute (M27).
    await run();
    expect(calls).toHaveLength(1);
    calls = [];
    await ingestSittings(new Date());
    expect(calls).toEqual([]);
    // A second chance opens it again.
    await packPaper({ assessmentId: aid });
    expect(await settledAt(aid)).toBeNull();
  });

  it('waits for every sheet its room counts, and fetches one the queue lost', async () => {
    const { student, aid } = await closed(2);
    seal({ aid, studentId: String(student._id) });
    counts.set(aid, { started: 1, answering: 0, handedIn: 1 });
    queue = [];
    await run();
    expect([await settledAt(aid), await attemptsAt(aid)]).toEqual([null, []]);
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-11) } });
    await run();
    expect(await attemptsAt(aid)).toHaveLength(1);
    expect(await settledAt(aid)).toBeInstanceOf(Date);
  });

  it('waits an hour for a sitting that says it runs, and for the last second chance', async () => {
    const { aid } = await closed(11);
    counts.set(aid, { started: 1, answering: 1, handedIn: 0 });
    await run();
    expect(await settledAt(aid)).toBeNull();
    const chance = { _id: newId(), userIds: [newId()], groupIds: [], opensAt: soon(-1), closesAt: soon(60) };
    const chances = [{ ...chance, reason: 'Ill', by: newId(), at: new Date() }];
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-61), chances } });
    await run();
    expect(await settledAt(aid)).toBeNull();
    await Assessment.updateOne({ _id: aid }, { $set: { chances: [] } });
    await run();
    expect(await settledAt(aid)).toBeInstanceOf(Date);
  });

  it('keeps its results until then, by hand and by its rule', async () => {
    const release = { release: 'on_close' as const };
    const { teacher, student, aid } = await closed(2, { results: release });
    const other = await closed(2, { results: release });
    counts.set(aid, { started: 1, answering: 0, handedIn: 1 });
    await signInAs(teacher);
    expect(await publishResults({ assessmentId: aid })).toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/^1 student is still taking it, or their answers are on their way/),
    });
    const statusOf = async (id: string) => (await Assessment.findById(id).lean())?.status;
    const worker = startComputeWorker(env().REDIS_URL);
    const connection = new Redis(env().REDIS_URL, { maxRetriesPerRequest: null });
    const events = new QueueEvents('compute', { connection });
    await events.waitUntilReady();
    const sweep = async () => {
      const job = await computeQueue().add('assessmentSweep', {}, { jobId: `test-sweep-${randomUUID()}` });
      await job.waitUntilFinished(events, 15_000);
    };
    try {
      await sweep();
      expect([await statusOf(aid), await statusOf(other.aid)]).toEqual(['published', 'published']);
      seal({ aid, studentId: String(student._id) });
      await run();
      await sweep();
      expect([await statusOf(aid), await statusOf(other.aid)]).toEqual(['results_published', 'results_published']);
    } finally {
      await Promise.all([worker.close(), events.close()]);
    }
  });
});

describe('a test someone has begun at the edge', () => {
  it('keeps its questions, its rules and its open second chance, though no attempt is here yet', async () => {
    const { teacher, aid } = await standalone([choice('One'), choice('Two')]);
    const chance = { _id: newId(), userIds: [newId()], groupIds: [], opensAt: soon(-1), closesAt: soon(60) };
    const next = { ...chance, _id: newId(), opensAt: soon(30) };
    const chances = [chance, next].map((c) => ({ ...c, reason: 'Ill', by: newId(), at: new Date() }));
    await Assessment.updateOne({ _id: aid }, { $set: { chances } });
    await packPaper({ assessmentId: aid });
    const test = await Assessment.findById(aid).lean();
    const ids = (test?.items ?? []).map((item) => String(item._id));
    await signInAs(teacher);
    const turned = () => reorderItems({ assessmentId: aid, 'ids[]': ids.toReversed() });
    const fix = { assessmentId: aid, itemId: ids[0], kind: 'full', reason: 'Two answers were right' } as const;
    expect(await correctItem(fix)).toMatchObject({ message: expect.stringMatching(/^Nobody has taken this test yet/) });

    counts.set(aid, { started: 1, answering: 1, handedIn: 0 });
    expect(await turned()).toMatchObject({
      code: 'CONFLICT',
      message: 'Questions cannot change after students have started.',
    });
    const proctoring = { enabled: 'true', fullscreen: 'true', camera: 'false', blockCopy: 'true' } as const;
    const rules = { ...proctoring, snapshotEverySec: '60', hardLimit: '3', penaltyEach: '0' };
    expect(await saveProctoring({ assessmentId: aid, ...rules })).toMatchObject({
      message: 'Proctoring cannot change after anyone has started.',
    });
    const settings = {
      assessmentId: aid,
      title: 'Renamed',
      opensAt: istLocal(soon(-60)),
      closesAt: istLocal(soon(60)),
      durationMin: '5',
      attemptsAllowed: '3',
      attemptPolicy: 'best',
    } as const;
    expect(await updateAssessmentSettings(settings)).toMatchObject({ ok: true });
    expect(await Assessment.findById(aid).lean()).toMatchObject({ title: 'Renamed', durationMin: 30 });
    expect(await takeBackChance({ assessmentId: aid, chanceId: String(chance._id) })).toMatchObject({
      code: 'CONFLICT',
    });
    // One that has not opened is nobody's yet, and a wrong key can now be put right.
    expect(await takeBackChance({ assessmentId: aid, chanceId: String(next._id) })).toMatchObject({ ok: true });
    expect(await correctItem(fix)).toMatchObject({ ok: true });

    // When the room cannot be asked, nothing is taken for granted.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
    expect(await turned()).toMatchObject({ code: 'INTEGRATION' });
  });

  it('changes freely before anyone has', async () => {
    const { teacher, aid } = await standalone([choice('One'), choice('Two')]);
    await packPaper({ assessmentId: aid });
    const ids = ((await Assessment.findById(aid).lean())?.items ?? []).map((item) => String(item._id));
    await signInAs(teacher);
    expect(await reorderItems({ assessmentId: aid, 'ids[]': ids.toReversed() })).toMatchObject({ ok: true });
  });
});

describe('a teacher, while a test runs at the edge', () => {
  const read = async (aid: string) => (await Assessment.findById(aid).lean()) ?? expect.fail('no test');
  const audited = (aid: string, action: string) => AuditLog.find({ entityId: aid, action }).sort({ at: 1 }).lean();
  // As the worker does it: at once, not after the five seconds a change to the paper waits.
  const told = async (aid: string) => {
    const job = await computeQueue().getJob(`pack-${aid}`);
    expect(job).toMatchObject({ name: 'packPaper', delay: 0 });
    await job?.remove();
    await packPaper({ assessmentId: aid });
    return openings.get(aid) ?? expect.fail('no room');
  };
  const everyone: { to: 'everyone' } = { to: 'everyone' };
  // One who began on our server, in the moment before the test was packed.
  const beganHere = async (over: AnyKeys<AssessmentDoc> = {}) => {
    const w = await standalone([choice('One')], over);
    Object.assign(env(), NO_EDGE);
    await signInAs(w.student);
    expect(await startAttempt({ assessmentId: w.aid, agree: 'true' })).toMatchObject({ ok: true });
    Object.assign(env(), EDGE);
    await packPaper({ assessmentId: w.aid });
    const [attempt] = await attemptsAt(w.aid);
    return { ...w, attempt };
  };

  it('gives everyone minutes, or one student, on top of what they have', async () => {
    const { teacher, student, aid, attempt } = await beganHere();
    const other = await makeUser();
    await signInAs(teacher);
    const give = (minutes: string) => giveMinutes({ assessmentId: aid, ...everyone, minutes });
    expect(await give('10')).toMatchObject({ ok: true, data: { message: 'Everyone has 10 more minutes.' } });
    expect((await told(aid)).minutes).toBe(10);
    expect(await give('1')).toMatchObject({ ok: true, data: { message: 'Everyone has 1 more minute.' } });
    const one = { assessmentId: aid, to: 'one' as const, 'userIds[]': [String(other._id)] };
    expect(await giveMinutes({ ...one, minutes: '7' })).toMatchObject({
      ok: true,
      data: { message: `${other.name} has 7 more minutes.` },
    });
    expect(await giveMinutes({ ...one, minutes: '5' })).toMatchObject({ ok: true });
    expect(await told(aid)).toMatchObject({ minutes: 11, people: [{ studentId: String(other._id), minutes: 12 }] });
    // The one writing here got everyone's.
    expect((await attemptsAt(aid))[0].deadlineAt).toEqual(new Date(attempt.deadlineAt.getTime() + 11 * MIN));
    expect((await audited(aid, 'assessment.time_added')).map(({ before, after }) => [before, after])).toEqual([
      [
        { userId: null, minutes: 0 },
        { userId: null, minutes: 10 },
      ],
      [
        { userId: null, minutes: 10 },
        { userId: null, minutes: 11 },
      ],
      [
        { userId: String(other._id), minutes: 0 },
        { userId: String(other._id), minutes: 7 },
      ],
      [
        { userId: String(other._id), minutes: 7 },
        { userId: String(other._id), minutes: 12 },
      ],
    ]);

    const most = ASSESSMENT_LIMITS.extraMin;
    await Assessment.updateOne({ _id: aid }, { $set: { minutes: most - 5 } });
    expect(await give('6')).toMatchObject({ code: 'VALIDATION', fieldErrors: { minutes: [expect.anything()] } });
    expect(await giveMinutes({ ...one, 'userIds[]': [], minutes: '5' })).toMatchObject({ code: 'VALIDATION' });
    expect(await giveMinutes({ ...one, 'userIds[]': [String(teacher._id)], minutes: '5' })).toMatchObject({
      message: 'Choose students of this workspace.',
    });
    expect((await read(aid)).minutes).toBe(most - 5);
    expect(await Submission.countDocuments({ assessmentId: aid, studentId: student._id })).toBe(1);
  });

  it('lets a student go on, and hand in on time, in the minutes everyone was given', async () => {
    const { student, aid } = await standalone([choice('One')], { minutes: 15 });
    await packPaper({ assessmentId: aid });
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(-10) } });
    await packPaper({ assessmentId: aid });
    await signInAs(student);
    const { ticket, notAfter } = await ticketFor(aid);
    expect(notAfter).toBeGreaterThan(soon(4).getTime());
    const startedAt = soon(-39).getTime();
    seal({ aid, studentId: String(student._id), submissionId: ticket.submissionId, startedAt, at: soon(-1).getTime() });
    await ingestSittings(new Date());
    expect((await attemptsAt(aid))[0]).toMatchObject({ late: false, autoSubmitted: false });
  });

  it('writes to everyone, those who start later too', async () => {
    const { teacher, aid } = await beganHere();
    await signInAs(teacher);
    const text = 'Question 12: read 5 for 6';
    expect(await messageTakers({ assessmentId: aid, text })).toMatchObject({ ok: true });
    expect((await told(aid)).messages).toMatchObject([{ text }]);
    expect((await attemptsAt(aid))[0].proctor?.messages).toMatchObject([{ text }]);
    expect(await audited(aid, 'assessment.message')).toMatchObject([{ after: { text } }]);
    const many = Array.from({ length: 20 }, (_, n) => ({ text: `No. ${n}`, at: new Date() }));
    await Assessment.updateOne({ _id: aid }, { $set: { messages: many } });
    expect(await messageTakers({ assessmentId: aid, text })).toMatchObject({ ok: true });
    const { messages } = await told(aid);
    expect([messages.length, messages[0].text, messages[19].text]).toEqual([20, 'No. 1', text]);
  });

  it('ends it for everyone: now, not late, and with a second chance still to come', async () => {
    const chance = { userIds: [newId()], groupIds: [], reason: 'Ill', by: newId(), at: new Date() };
    const open = { ...chance, _id: newId(), opensAt: soon(-5), closesAt: soon(60) };
    const later = { ...chance, _id: newId(), opensAt: soon(120), closesAt: soon(180) };
    const { teacher, aid } = await beganHere({ minutes: 20, chances: [open, later], lateUntil: soon(90) });
    const before = await read(aid);
    await signInAs(teacher);
    expect(await endTest({ assessmentId: aid })).toMatchObject({ ok: true });
    const { endedAt, closesAt, lateUntil, chances } = await read(aid);
    expect([closesAt, lateUntil, chances[0].closesAt]).toEqual([endedAt, null, endedAt]);
    expect(chances[1].closesAt).toEqual(later.closesAt);
    expect(await audited(aid, 'assessment.ended')).toMatchObject([
      { before: { closesAt: before.closesAt, lateUntil: before.lateUntil }, after: { endedAt } },
    ]);
    const { windows } = await told(aid);
    const at = endedAt?.getTime() ?? 0;
    expect(windows.map((window) => window.endedAt)).toEqual([at, at, null]);
    // The one who was writing here is handed in with the others.
    const ended = { status: 'graded', endedBy: 'teacher', late: false, submittedAt: endedAt };
    expect(await attemptsAt(aid)).toMatchObject([ended]);

    // At the edge: whoever the end reached, and whoever handed in just before it did.
    const [reached, quick] = [await makeUser(), await makeUser()];
    seal({ aid, studentId: String(reached._id), startedAt: at - 5 * MIN, at: at + 900, by: 'teacher' });
    const notice = seal({ aid, studentId: String(quick._id), startedAt: at - 5 * MIN, at });
    const sheet = SealedSheet.parse(JSON.parse(String(files.get(notice.sheetKey))));
    files.set(notice.sheetKey, JSON.stringify({ ...sheet, deadlineAt: at + 25 * MIN, handedInAt: at + 2_000 }));
    await ingestSittings(new Date());
    const [one, two] = await Promise.all(
      [reached, quick].map((who) => Submission.findOne({ assessmentId: aid, studentId: who._id }).lean()),
    );
    expect(one).toMatchObject(ended);
    expect(two).toMatchObject({ ...ended, endedBy: null, autoSubmitted: false });

    // Opened again by its teacher, it is open.
    await Assessment.updateOne({ _id: aid }, { $set: { closesAt: soon(30) } });
    await packPaper({ assessmentId: aid });
    expect(openings.get(aid)?.windows[0].endedAt).toBeNull();
  });

  it('keeps the closing time when it had passed, since it says who was late', async () => {
    const { teacher, aid } = await standalone([choice('One')], { closesAt: soon(-5), lateUntil: soon(60) });
    await packPaper({ assessmentId: aid });
    const { closesAt } = await read(aid);
    await signInAs(teacher);
    expect(await endTest({ assessmentId: aid })).toMatchObject({ ok: true });
    const test = await read(aid);
    expect([test.closesAt, test.lateUntil]).toEqual([closesAt, test.endedAt]);
  });

  it('cannot end one that has not opened, or a quiz between lessons', async () => {
    const early = await standalone([choice('One')], { opensAt: soon(10), closesAt: soon(60) });
    await packPaper({ assessmentId: early.aid });
    await signInAs(early.teacher);
    expect(await endTest({ assessmentId: early.aid })).toMatchObject({
      message: expect.stringMatching(/has not opened yet/),
    });

    const course = await makeCourse();
    const faculty = await makeUser({ presets: ['teacher'] });
    const offering = await makeOffering({ courseId: course._id, facultyIds: [faculty._id] });
    const quiz = await makeAssessment({ offeringId: offering._id, durationMin: 10, items: [choice('One')] });
    await Lesson.create({
      offeringId: offering._id,
      moduleId: newId(),
      title: 'Check yourself',
      order: 0,
      kind: 'quiz',
      assessmentId: quiz._id,
    });
    await packPaper({ assessmentId: String(quiz._id) });
    await signInAs(faculty);
    expect(await endTest({ assessmentId: String(quiz._id) })).toMatchObject({
      message: expect.stringMatching(/stays open/),
    });
    expect((await read(String(quiz._id))).endedAt ?? null).toBeNull();
    expect((await getMonitor(String(quiz._id), 1)).edge).toMatchObject({ canEnd: false });
  });

  it('is its manager, or for minutes its helper; nobody else, and nobody of another workspace', async () => {
    const { teacher, student, aid } = await standalone([choice('One')]);
    const [helper, stranger] = [await makeUser({ presets: ['teacher'] }), await makeUser({ presets: ['teacher'] })];
    await Assessment.updateOne({ _id: aid }, { $set: { helperIds: [helper._id] } });
    await packPaper({ assessmentId: aid });
    const no = 'not found';
    const codes = async (assessmentId = aid) => {
      const done: string[] = [];
      for (const act of [
        () => giveMinutes({ assessmentId, ...everyone, minutes: '5' }),
        () => messageTakers({ assessmentId, text: 'Hello' }),
        () => endTest({ assessmentId }),
      ]) {
        done.push(
          await act().then(
            (result) => (result.ok ? 'ok' : result.code),
            (error: Error) => (error.message.endsWith(';404') ? no : error.message),
          ),
        );
      }
      return done;
    };
    await signInAs(student);
    expect(await codes()).toEqual([no, no, no]);
    await signInAs(stranger);
    expect(await codes()).toEqual([no, no, no]);
    await signInAs(helper);
    expect(await codes()).toEqual(['ok', no, no]);
    await signInAs(teacher);
    const theirs = await withWorkspace(String(newId()), () =>
      makeAssessment({ offeringId: null, ownerIds: [teacher._id], items: [choice('One')] }),
    );
    expect(await codes(String(theirs._id))).toEqual([no, no, no]);
    expect(await codes()).toEqual(['ok', 'ok', 'ok']);
  });

  it('is sent to the list of who is writing where our own server takes the test', async () => {
    const { teacher, aid } = await standalone([choice('One')], { proctoring: { fullscreen: true } });
    await packPaper({ assessmentId: aid });
    await signInAs(teacher);
    expect(await giveMinutes({ assessmentId: aid, ...everyone, minutes: '5' })).toMatchObject({ code: 'CONFLICT' });
    expect(await endTest({ assessmentId: aid })).toMatchObject({ code: 'CONFLICT' });
    expect((await getMonitor(aid, 1)).edge).toBeNull();
  });

  it('sees how many started, are answering and have handed in', async () => {
    const { teacher, aid } = await beganHere();
    await signInAs(teacher);
    counts.set(aid, { started: 31_204, answering: 30_870, handedIn: 334 });
    const seen = async () => (await getMonitor(aid, 1)).edge?.counts;
    expect(await seen()).toEqual({ started: 31_205, answering: 30_871, handedIn: 334 });
    // One of the 334 is brought in: it is still counted once.
    seal({ aid, studentId: String((await makeUser())._id) });
    await ingestSittings(new Date());
    expect(await seen()).toEqual({ started: 31_205, answering: 30_871, handedIn: 334 });
    const builder = await getBuilder(aid);
    expect([builder.locked, builder.counts.inProgress]).toEqual([true, 30_871]);
    expect((await listSubmissions(aid, {}, 1)).counts).toMatchObject({ inProgress: 30_871, handedIn: 1 });

    // Its pages open while the service does not answer, and nothing is taken for granted.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
    expect(await seen()).toBeNull();
    await Submission.deleteMany({ assessmentId: aid });
    expect((await getBuilder(aid)).locked).toBe(true);

    // Once every sheet is here, our own records say it.
    await Assessment.updateOne({ _id: aid }, { $set: { 'pack.settledAt': new Date() } });
    expect(await seen()).toEqual({ started: 0, answering: 0, handedIn: 0 });
  });

  it('is told of nobody before it opens, without asking the service', async () => {
    const { teacher, aid } = await standalone([choice('One')], { opensAt: soon(10), closesAt: soon(60) });
    await packPaper({ assessmentId: aid });
    await signInAs(teacher);
    calls = [];
    expect((await getMonitor(aid, 1)).edge?.counts).toEqual({ started: 0, answering: 0, handedIn: 0 });
    expect(calls).toEqual([]);
  });
});

describe('someone taken out of a test at the edge', () => {
  const group = async () => (await Group.create({ name: `Batch ${String(newId())}`, createdBy: newId() }))._id;
  const inGroups = async (groupIds: Types.ObjectId[], over = {}) => {
    const person = await makeUser(over);
    await Membership.updateOne({ userId: person._id }, { $set: { groupIds } });
    return person;
  };
  // Every job asked for since, as the worker runs it, and whom each room was then told of.
  const run = async () => {
    removals = [];
    for (const job of await computeQueue().getJobs(['waiting', 'delayed', 'prioritized'])) {
      if (job.name !== 'takenOut') continue;
      await job.remove();
      await takenOut(TakenOutJob.parse(job.data));
    }
    return (aid: string) => new Set(removals.filter((r) => r.aid === aid).flatMap((r) => r.studentIds));
  };
  const ids = (...people: { _id: Types.ObjectId }[]) => new Set(people.map((person) => String(person._id)));

  it('is whoever a start would refuse, however the test was given', async () => {
    const [mine, other, bySeries, byChance] = [await group(), await group(), await group(), await group()];
    const named = await makeUser();
    const chance = { groupIds: [byChance], opensAt: soon(60), closesAt: soon(120), reason: '', by: newId() };
    const [batch, seriesBatch, otherBatch] = [await makeOffering(), await makeOffering(), await makeOffering()];
    const learnsIn = async (offeringId: Types.ObjectId, over = {}) => {
      const person = await makeUser();
      await Enrollment.create({ offeringId, studentId: person._id, ...over });
      return person;
    };
    const { aid } = await standalone([choice('One')], {
      givenTo: { everyone: false, groupIds: [mine], batchIds: [batch._id] },
      chances: [{ ...chance, _id: newId(), userIds: [named._id], at: new Date() }],
    });
    const people = {
      grouped: await inGroups([mine]),
      candidate: await inGroups([mine], { candidate: true }),
      elsewhere: await inGroups([other]),
      nobody: await makeUser(),
      granted: await makeUser(),
      series: await inGroups([bySeries]),
      seriesGranted: await makeUser(),
      named,
      chanceGroup: await inGroups([byChance]),
      suspended: await inGroups([mine]),
      over: await inGroups([mine]),
      guest: await makeUser({ candidate: true }),
      staff: await makeUser({ presets: ['teacher'] }),
      // M23 (INS-05): by a batch, while they learn in it and what they paid for is open.
      batch: await learnsIn(batch._id),
      seriesBatch: await learnsIn(seriesBatch._id, { accessUntil: soon(60) }),
      otherBatch: await learnsIn(otherBatch._id),
      dropped: await learnsIn(batch._id, { status: 'dropped' }),
      paidOver: await learnsIn(batch._id, { accessUntil: soon(-1) }),
      grantOver: await makeUser(),
      seriesGrantOver: await makeUser(),
    };
    await Membership.updateOne({ userId: people.suspended._id }, { $set: { status: 'suspended' } });
    await Membership.updateOne({ userId: people.over._id }, { $set: { endsAt: soon(-1) } });
    const given = { status: 'published' as const, createdBy: newId() };
    const series = await TestSeries.create({
      ...given,
      title: 'Mocks',
      testIds: [aid],
      givenTo: { everyone: false, groupIds: [bySeries], batchIds: [seriesBatch._id] },
    });
    await TestGrant.create({ assessmentId: aid, userId: people.granted._id, by: newId(), grantedAt: new Date() });
    await TestGrant.create({ assessmentId: aid, userId: people.suspended._id, by: newId(), grantedAt: new Date() });
    const inSeries = { seriesId: series._id, by: newId(), grantedAt: new Date() };
    await TestGrant.create({ ...inSeries, userId: people.seriesGranted._id });
    const bought = { orderId: newId(), grantedAt: soon(-60), accessUntil: soon(-1) };
    await TestGrant.create({ ...bought, assessmentId: aid, userId: people.grantOver._id });
    await TestGrant.create({ ...bought, seriesId: series._id, userId: people.seriesGrantOver._id });

    // One by one, as a start asks, and all at once, as the job does.
    const compared = async () => {
      const [asked, all]: string[][] = [[], []];
      const test = (await Assessment.findById(aid).lean()) ?? expect.fail('no test');
      const everybody = Object.values(people).map((person) => person._id);
      const can = await takersAmong(test, everybody);
      for (const [name, person] of Object.entries(people)) {
        if (can.has(String(person._id))) all.push(name);
        const viewer = await loadViewer(String(person._id), person.sessionVersion, { learner: true });
        if (!viewer?.workspace) continue;
        const access = await assessmentAccess(viewer, aid).catch(() => null);
        if (access?.given) asked.push(name);
      }
      expect(all).toEqual(asked);
      return all;
    };
    const chosen = [
      ...['grouped', 'candidate', 'granted', 'series', 'seriesGranted', 'named', 'chanceGroup'],
      ...['batch', 'seriesBatch'],
    ];
    expect(await compared()).toEqual(chosen);
    await Assessment.updateOne({ _id: aid }, { $set: { 'givenTo.everyone': true } });
    const students = ['elsewhere', 'nobody', 'otherBatch', 'dropped', 'paidOver', 'grantOver', 'seriesGrantOver'];
    expect((await compared()).toSorted()).toEqual([...chosen, ...students].toSorted());
  });

  it('is told to the room when the test is given to fewer people', async () => {
    const [stays, goes] = [await group(), await group()];
    const [keeps, named, dropped] = [await inGroups([stays]), await inGroups([goes]), await inGroups([goes])];
    const { teacher, aid } = await standalone([choice('One')], {
      givenTo: { everyone: false, groupIds: [stays, goes] },
    });
    await packPaper({ assessmentId: aid });
    await signInAs(teacher);
    const to = { assessmentId: aid, to: 'chosen' as const, names: '' };
    const before = Date.now();
    const fewer = { ...to, 'groupIds[]': [String(stays)], 'userIds[]': [String(named._id)] };
    expect(await giveTest(fewer)).toMatchObject({ ok: true });
    const [job] = await computeQueue().getJobs(['waiting']);
    expect(TakenOutJob.parse(job.data)).toMatchObject({ assessmentId: aid });
    expect(TakenOutJob.parse(job.data).at).toBeGreaterThanOrEqual(before);
    const told = (await run())(aid);
    expect(told).toContain(String(dropped._id));
    for (const person of [keeps, named]) expect(told).not.toContain(String(person._id));
    // A test no room waits for is not asked about.
    await Assessment.updateOne({ _id: aid }, { $set: { 'pack.settledAt': new Date() } });
    await giveTest({ ...to, 'groupIds[]': [], 'userIds[]': [] });
    expect((await run())(aid).size).toBe(0);
  });

  it('is told when they leave a group, or the group goes', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const batch = await group();
    const [one, two, three] = [await inGroups([batch]), await inGroups([batch]), await inGroups([batch])];
    const { aid } = await standalone([choice('One')], { givenTo: { everyone: false, groupIds: [batch] } });
    await TestGrant.create({ assessmentId: aid, userId: three._id, by: newId(), grantedAt: new Date() });
    await packPaper({ assessmentId: aid });
    await signInAs(admin);
    const member = await Membership.findOne({ userId: one._id }).lean();
    expect(await takeFromGroup({ groupId: String(batch), memberId: String(member?._id) })).toMatchObject({ ok: true });
    expect((await run())(aid)).toEqual(ids(one));
    expect(await deleteGroup({ groupId: String(batch) })).toMatchObject({ ok: true });
    // Named besides, the third still takes it.
    expect((await run())(aid)).toEqual(ids(two));
  });

  it('is told when they are suspended in the workspace, removed from it, or dropped from the course', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const [one, two, three] = [await makeUser(), await makeUser(), await makeUser({ rollNo: 'R903' })];
    const { aid } = await standalone([choice('One')]);
    await packPaper({ assessmentId: aid });
    const course = await makeCourse();
    const offering = await makeOffering({ courseId: course._id, facultyIds: [admin._id] });
    const enrolment = await enroll(offering._id, one._id);
    for (const person of [two, three]) await enroll(offering._id, person._id);
    const quiz = String(
      (await makeAssessment({ offeringId: offering._id, durationMin: 10, items: [choice('One')] }))._id,
    );
    await packPaper({ assessmentId: quiz });
    await signInAs(admin);
    const drop = { offeringId: String(offering._id), enrollmentId: String(enrolment._id), status: 'dropped' } as const;
    expect(await setEnrollmentStatus(drop)).toMatchObject({ ok: true });
    let told = await run();
    expect([told(quiz), told(aid)]).toEqual([ids(one), new Set()]);
    const list = new FormData();
    list.set('offeringId', String(offering._id));
    list.set('file', new File(['rollno,action\nR903,drop\n'], 'people.csv', { type: 'text/csv' }));
    expect(await changeEnrollments(list)).toMatchObject({ ok: true, data: { dropped: 1 } });
    told = await run();
    expect([told(quiz), told(aid)]).toEqual([ids(three), new Set()]);
    expect(await setMemberStatus({ memberId: String(one._id), status: 'suspended' })).toMatchObject({ ok: true });
    told = await run();
    expect(told(aid)).toEqual(ids(one));
    expect(await removeMember({ memberId: String(two._id) })).toMatchObject({ ok: true });
    told = await run();
    expect([told(quiz), told(aid)]).toEqual([ids(two), ids(two)]);
  });

  it('is told when a series gave it: given to fewer, without the test, or gone', async () => {
    const admin = await makeUser({ presets: ['admin'] });
    const batch = await group();
    const one = await inGroups([batch]);
    const { aid } = await standalone([choice('One')], { givenTo: { everyone: false, groupIds: [] } });
    await packPaper({ assessmentId: aid });
    await signInAs(admin);
    const start = async () => {
      const over = { title: 'Mocks', testIds: [aid], status: 'published' as const, createdBy: admin._id };
      return String((await TestSeries.create({ ...over, givenTo: { everyone: false, groupIds: [batch] } }))._id);
    };
    const nobody = { to: 'chosen' as const, 'groupIds[]': [], 'userIds[]': [], names: '' };
    for (const less of [
      (seriesId: string) => giveSeries({ seriesId, ...nobody }),
      (seriesId: string) => takeFromSeries({ seriesId, testId: aid }),
      (seriesId: string) => deleteSeries({ seriesId }),
    ]) {
      const seriesId = await start();
      expect(await less(seriesId)).toMatchObject({ ok: true });
      expect((await run())(aid)).toContain(String(one._id));
      await TestSeries.deleteOne({ _id: seriesId });
    }
  });
});
