import { z } from 'zod';
import { Answer, ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import { objectId } from '@/lib/schemas/common';

// M20c: a test taken at the edge. What the device, the edge service (`edge/`) and our server say to each other. Times
// are milliseconds on the service's clock, never the device's.

export const SITTING_LIMITS = {
  // A save sent just before the end may arrive a moment after it (M20c §10).
  graceMs: 15_000,
  // Characters of a sheet, and of a message from a device. A stored value may be 8 MB, two bytes a character.
  size: 2_000_000,
  // Messages a sitting takes: one a second, and this many at once after a lost connection.
  burst: 5,
  // How old a call from our server may be.
  callMs: 5 * 60_000,
} as const;

const ms = z.int().min(0);
const minutes = z.int().min(0).max(1_000);
const id = objectId;

// --- The ticket ---

// Given by our server after the checks of a start, before the test or during it. `submissionId` is the attempt the
// sheet becomes, so its number and its second chance (M20b, TST-06) travel with it. It holds no name or address.
export const Ticket = z.object({
  v: z.literal(1),
  workspaceId: id,
  assessmentId: id,
  submissionId: id,
  studentId: id,
  attemptNo: z.int().min(1),
  chanceId: id.nullable(),
  notBefore: ms,
  notAfter: ms,
});
export type Ticket = z.output<typeof Ticket>;

// --- The room: what our server tells the service about a test ---

// A section's own time and its "no going back" (TP-06).
const SectionTerms = z.object({ id, durationMin: z.int().min(1).max(600).nullable(), locked: z.boolean() });

// Everything a room knows of a test, sent whole each time something changes; the newest `at` stands, so a call sent
// twice or out of order does no harm. `key` opens the locked paper. A window is the test's own (`chanceId` null) or a
// second chance's, and ends when hand-ins end. `minutes` are the extra minutes everyone has in all; `people`, a
// person's own.
export const RoomOpening = z.object({
  t: z.literal('open'),
  at: ms,
  key: z.string().min(1).max(200),
  windows: z
    .array(z.object({ chanceId: id.nullable(), opensAt: ms, closesAt: ms }))
    .min(1)
    .max(ASSESSMENT_LIMITS.chances + 1),
  durationMin: z.int().min(1).max(600).nullable(),
  sections: z.array(SectionTerms).max(ASSESSMENT_LIMITS.sections),
  minutes,
  people: z.array(z.object({ studentId: id, minutes })).max(ASSESSMENT_LIMITS.extraTime),
  ended: z.boolean(),
});
export type RoomOpening = z.output<typeof RoomOpening>;

// People taken out of the test after their ticket was given (J4), or put back.
export const RoomPeople = z.object({
  t: z.literal('people'),
  at: ms,
  studentIds: z.array(id).min(1).max(500),
  removed: z.boolean(),
});
export const RoomCall = z.discriminatedUnion('t', [RoomOpening, RoomPeople]);
export type RoomCall = z.output<typeof RoomCall>;

export const RoomCounts = z.object({ started: z.int(), answering: z.int(), handedIn: z.int() });
export type RoomCounts = z.output<typeof RoomCounts>;

// What a room tells one sitting: the test's rules as they stand for that person, since `at`.
export type Terms = Pick<RoomOpening, 'at' | 'durationMin' | 'sections' | 'ended'> & {
  closesAt: number;
  extraMin: number;
};

// --- The sheet ---

// Checked here and kept as the device sent it: our server reads it with `Answer` when it is handed in, as it reads a
// save that comes to it directly.
const SentAnswer = z.custom<z.input<typeof Answer>>((value) => Answer.safeParse(value).success, 'Invalid answer');

// A question as the student has left it. `c` goes up by one each time the device changes it. `spentSec` is the time on
// the question in all, so a change sent twice adds nothing. The section is the device's word for it: the service does
// not know the paper, and our server leaves out an answer whose section is not its question's.
const Held = z.object({
  c: z.int().min(1),
  sectionId: id.nullable(),
  answer: SentAnswer.nullable(),
  flagged: z.boolean(),
  spentSec: z
    .int()
    .min(0)
    .max(24 * 60 * 60),
});
export type Held = z.output<typeof Held>;
export const Change = Held.extend({ itemId: id });
export type Change = z.output<typeof Change>;

const Visit = z.object({ sectionId: id, startedAt: ms, closedAt: ms.nullable() });
const Paging = z.object({ visits: z.array(Visit), currentSectionId: id.nullable() });
export type Paging = z.output<typeof Paging>;

// The question changed last is where another device goes on (J1).
export const Sheet = Paging.extend({ items: z.record(id, Held), lastItemId: id.nullable() });
export type Sheet = z.output<typeof Sheet>;

export const HANDED_BY = ['student', 'deadline', 'teacher'] as const;
const HandedIn = z.object({ handedInAt: ms, by: z.enum(HANDED_BY) });
export type HandedIn = z.output<typeof HandedIn>;

// The sealed sheet, as it is stored once in the bucket, and the notice of it on the queue.
export const SealedSheet = z.object({
  v: z.literal(1),
  ...Ticket.omit({ v: true, notBefore: true, notAfter: true }).shape,
  startedAt: ms,
  deadlineAt: ms,
  extraMin: minutes,
  ...HandedIn.shape,
  ...Sheet.shape,
});
export type SealedSheet = z.output<typeof SealedSheet>;
export const HandIn = z.object({
  workspaceId: id,
  assessmentId: id,
  submissionId: id,
  sheetKey: z.string().min(1),
  startedAt: ms,
  ...HandedIn.shape,
});
export type HandIn = z.output<typeof HandIn>;

// --- What the device and its sitting say ---

// `start` begins the sitting once the rules are agreed to, and brings a device back to one that runs. `n` tells the
// answers to a device's saves apart and decides nothing.
export const SittingMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('start'), agree: z.boolean() }),
  z.object({
    t: z.literal('save'),
    n: z.int().min(1),
    changes: z.array(Change).min(1).max(ASSESSMENT_LIMITS.items),
  }),
  z.object({ t: z.literal('section'), to: id }),
  z.object({ t: z.literal('hand-in') }),
]);
export type SittingMessage = z.output<typeof SittingMessage>;

export const REFUSALS = [
  'not_open', // the test, or this second chance, has not opened: `opensAt` says when
  'closed',
  'removed',
  'rules', // the rules were not agreed to
  'not_started',
  'over', // past the deadline; the sheet hands itself in
  'section_closed',
  'section_gated', // a section with no going back comes first
  'too_fast',
  'too_big',
  'unreadable',
] as const;
export type Refusal = (typeof REFUSALS)[number];

// `held` names the questions of a save that were not taken, each with what the sheet keeps instead (null: nothing), so
// "Saved" is never shown over an answer the sheet does not have.
export const SittingReply = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('started'),
    now: ms,
    startedAt: ms,
    deadlineAt: ms,
    key: z.string(),
    ...Sheet.shape,
  }),
  z.object({ t: z.literal('saved'), n: z.int(), held: z.record(id, Held.nullable()) }),
  z.object({ t: z.literal('section'), ...Paging.shape }),
  z.object({ t: z.literal('time'), now: ms, deadlineAt: ms }),
  z.object({ t: z.literal('handed-in'), ...HandedIn.shape }),
  z.object({ t: z.literal('refused'), why: z.enum(REFUSALS), n: z.int().optional(), opensAt: ms.optional() }),
]);
export type SittingReply = z.output<typeof SittingReply>;
