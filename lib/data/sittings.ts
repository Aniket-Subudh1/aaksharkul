import 'server-only';
import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { paperFromPack, type PaperPlan, type PaperReader } from '@/lib/data/papers';
import { lock, unlock } from '@/lib/domain/pack';
import { paperFile } from '@/lib/domain/sitting';
import {
  attemptIdOf,
  hasEdge,
  packKeyOf,
  packKeysOf,
  roomCounts,
  sittingAddress,
  takeOut,
  ticketOf,
} from '@/lib/integrations/edge';
import { presignDownload, readObject } from '@/lib/integrations/storage';
import { Assessment, type AssessmentDoc } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { objectId } from '@/lib/schemas/common';
import {
  Pack,
  Pool,
  type Kit,
  type PaperNames,
  type PaperOrder,
  type RoomCounts,
  type Ticket,
} from '@/lib/schemas/sitting';

// M20c: a test taken at the edge, seen from our side. The worker uses this too, so it imports nothing from next/* or
// the session.

type InWorkspace = Pick<Ticket, 'workspaceId' | 'assessmentId'>;
type Packed = NonNullable<AssessmentDoc['pack']>;

// Of the two files, what `PaperPlan` keeps: their questions are not read.
const PackHead = Pack.pick({ paperId: true, shuffleItems: true, shuffleOptions: true, sections: true });
const PoolHead = z.object({
  sections: Pool.shape.sections,
  items: z.record(objectId, z.object({ paperId: objectId })),
});

// What a packed paper says of its order and its draw, from the bucket. It never changes: a pack and a pool are named by
// what they hold.
export async function readPack(test: InWorkspace, names: PaperNames): Promise<PaperPlan> {
  const [locked, drawn] = await Promise.all([
    readObject(paperFile(test, names.pack, 'pack')),
    names.pool ? readObject(paperFile(test, names.pool, 'pool')) : null,
  ]);
  // Its seal says which key is the one.
  const keys = await packKeysOf(test.assessmentId, names.pack);
  const head = PackHead.parse(JSON.parse(await Promise.any(keys.map((key) => unlock(locked, key)))));
  const pool = drawn && PoolHead.parse(JSON.parse(new TextDecoder().decode(drawn)));
  return {
    ...head,
    sections: head.sections.map((section) => section.id),
    draws: pool?.sections ?? [],
    paperIds: Object.fromEntries(Object.entries(pool?.items ?? {}).map(([id, { paperId }]) => [id, paperId])),
  };
}

// How long after its test closes a ticket still opens a sitting: for a device that comes back with answers it could not
// send (M27, EXM-09). It begins nothing by then.
export const AFTER_MS = 7 * 24 * 60 * 60_000;
// The checks before a ticket read who the person is some moments before it is given; someone taken out just then must
// not begin with it.
const CHECKED_MS = 5_000;

// What a device needs to sit a test at the edge (EXM-02): a signed ticket, where the locked paper is, and the order this
// attempt has its questions and options in. Only our server can work the order out, because an ordering question never
// starts in its right one. It names the questions that will be drawn, so it is locked with the paper's own key, which
// the test's room gives at the start. `gzip`: whoever asks can open a squeezed paper. Null where the test is taken through
// our server. Nothing is written.
export async function giveTicket(
  test: InWorkspace & { pack: Packed | null | undefined },
  who: Pick<Ticket, 'studentId' | 'attemptNo' | 'chanceId'> & { closesAt: number; gzip: boolean },
  about: Pick<Kit, 'title' | 'path' | 'takerName' | 'timed' | 'shared' | 'atOnce' | 'countsLate'>,
  now: Date,
  planOf: typeof readPack,
  read: PaperReader,
): Promise<Kit | null> {
  const { workspaceId, assessmentId, pack } = test;
  if (!pack || !hasEdge()) return null;
  const { closesAt, gzip, ...person } = who;
  const names = { pack: pack.sha256, pool: pack.pool ?? null };
  const submissionId = await attemptIdOf({ assessmentId, ...person }, pack.keyName);
  const { paper } = await paperFromPack(await planOf({ workspaceId, assessmentId }, names), submissionId, read);
  const order = JSON.stringify(
    paper.map(({ _id, order }) => ({ id: String(_id), order: order ?? null })) satisfies PaperOrder,
  );
  const notAfter = closesAt + AFTER_MS;
  const small = gzip ? pack.small : null;
  const file = paperFile({ workspaceId, assessmentId }, names.pack, small ? 'small' : 'pack');
  const [ticket, url, locked] = await Promise.all([
    ticketOf({
      v: 1,
      workspaceId,
      assessmentId,
      submissionId,
      ...person,
      givenAt: now.getTime() - CHECKED_MS,
      notAfter,
    }),
    presignDownload(file, 'paper'),
    lock(order, await packKeyOf(assessmentId, names.pack, pack.keyName), new Uint8Array(randomBytes(12))),
  ]);
  return {
    ...about,
    ticket,
    socket: sittingAddress(),
    notAfter,
    submissionId,
    pack: { url, sha256: names.pack, bytes: small ?? pack.bytes },
    order: Buffer.from(locked).toString('base64'),
  };
}

// --- Who has begun, while our database knows of nobody until their hand-in is brought in ---

type Test = { _id: Types.ObjectId; pack?: Packed | null };

// Whether anyone has begun a test, here or at the edge: from then on its questions and its rules stay as they are.
export async function hasBegun(test: Test): Promise<boolean> {
  if (await Submission.exists({ assessmentId: test._id })) return true;
  return Boolean(test.pack) && hasEdge() && (await roomCounts(String(test._id))).started > 0;
}

// Whoever waits for this answer waits at a button. Shorter than `CHECKED_MS`, so that a ticket given while the rooms are
// asked begins nothing either.
const ROOM_WAIT_MS = 3_000;

// Whether this person has begun one of these tests at the edge, and it is not an attempt here yet (M21, §10.6). With
// `leaving` they are taken out of all of them by the same call, so what they have not begun by the answer they cannot
// begin after it. Throws when a room does not answer.
export async function begunAtEdge(
  assessmentIds: readonly Types.ObjectId[],
  studentId: string,
  leaving: boolean,
): Promise<boolean> {
  const tests = await Assessment.find(
    { _id: { $in: assessmentIds }, 'pack.sha256': { $gt: '' }, 'pack.settledAt': null },
    { pack: 1 },
  ).lean();
  const at = leaving ? Date.now() : 0;
  const begun = await Promise.all(
    tests
      .filter(awaitsSittings)
      .map((test) => takeOut(String(test._id), { at, studentIds: [studentId] }, ROOM_WAIT_MS)),
  );
  return begun.flat().length > 0;
}

// The sittings at the edge that are not attempts here yet: still being taken, or handed in and on their way.
export async function sittingsOut(test: Test): Promise<number> {
  if (!awaitsSittings(test)) return 0;
  const [{ started }, here] = await Promise.all([roomCounts(String(test._id)), countArrived(test._id)]);
  return Math.max(0, started - here);
}

// M18b (SPD-06): a page waits this long for a room's counts, which it only shows, and then opens without them.
const PAGE_WAIT_MS = 2_000;

// What its room says of a test that is not settled, for a page of its teacher's; null for a test the edge does not take,
// or whose sheets are all attempts here. Nobody has begun before it opens. A page still opens when the service does not
// answer (`unheard`; the adapter logs why).
export async function sittingsNow(test: Test & { opensAt: Date }): Promise<RoomCounts | 'unheard' | null> {
  if (!awaitsSittings(test)) return null;
  if (test.opensAt > new Date()) return { started: 0, answering: 0, handedIn: 0 };
  return roomCounts(String(test._id), PAGE_WAIT_MS).catch(() => 'unheard' as const);
}

// A test the edge takes whose sheets are not all in (`settledAt`, written by `ingestSittings`).
export const awaitsSittings = (test: { pack?: Packed | null }) =>
  Boolean(test.pack && !test.pack.settledAt) && hasEdge();

export const countArrived = (assessmentId: Types.ObjectId) => Submission.countDocuments({ assessmentId, via: 'edge' });
