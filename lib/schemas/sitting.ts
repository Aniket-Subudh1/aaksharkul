import { z } from 'zod';
import { Answer, ASSESSMENT_LIMITS, DIFFICULTIES, OBJECTIVE_TYPES, PROCTOR_LIMITS } from '@/lib/schemas/assessment';
import { objectId } from '@/lib/schemas/common';
import { LANGUAGE_CODES } from '@/lib/schemas/languages';

// M20c: a test taken at the edge. What the device, the edge service (`edge/`) and our server say to each other. Times
// are milliseconds on the service's clock, never the device's.

export const SITTING_LIMITS = {
  // A save sent just before the end may arrive a moment after it (M20c §10).
  graceMs: 15_000,
  // Characters of a sheet, and of a message from a device. A stored value may be 8 MB, two bytes a character.
  size: 2_000_000,
  // Characters of the bank questions a test may draw from, which a sitting reads whole when it starts.
  pool: 16_000_000,
  // Messages a sitting takes: one a second, and this many at once after a lost connection.
  burst: 5,
  // Seconds on one question in all.
  spentSec: 24 * 60 * 60,
  // How old a call from our server may be, and how far its clock and the service's may be apart.
  callMs: 5 * 60_000,
} as const;

const ms = z.int().min(0);
// Everyone's extra minutes and a person's own, together.
const minutes = z
  .int()
  .min(0)
  .max(2 * ASSESSMENT_LIMITS.extraMin);
const id = objectId;
const sha256 = z.string().regex(/^[a-f\d]{64}$/);

// --- The paper, packed (EXM-01) ---

// The questions a test at the edge may hold; a written answer is at most 100 KB.
export const EDGE_ITEM_TYPES = [...OBJECTIVE_TYPES, 'text'] as const;

// A question as a student sees it. What is not named here is left out when it is packed, so a new field of a question
// reaches no device by itself. Steps and right sides stand in the order of their ids, which says nothing. The words are
// ready HTML, made by our server from the question's checked document (`renderRichText`), so a phone needs nothing to
// show them.
const Named = z.object({ id, text: z.string() });
export const PackedItem = z.object({
  id,
  type: z.enum(EDGE_ITEM_TYPES),
  prompt: z.string().nullable(),
  maxMarks: z.number(),
  negativeMarks: z.number(),
  partialCredit: z.boolean(),
  sectionId: id.nullable(),
  options: z.array(Named).nullable(),
  template: z.string().nullable(),
  pairs: z.object({ lefts: z.array(Named), rights: z.array(Named) }).nullable(),
  // M23 (INS-07): `SecondText` of lib/data/questions.ts. A paper packed before M23 does not name it.
  second: z
    .object({
      first: z.enum(LANGUAGE_CODES),
      language: z.enum(LANGUAGE_CODES),
      prompt: z.string().nullable(),
      template: z.string().nullable(),
      texts: z.record(id, z.string()),
    })
    .nullable()
    .default(null),
});
export type PackedItem = z.output<typeof PackedItem>;

// The test's own questions, which a device holds, locked, before the start. `paperId` is the paper with the keys, in
// our database.
export const Pack = z.object({
  v: z.literal(1),
  paperId: id.nullable(),
  shuffleItems: z.boolean(),
  shuffleOptions: z.boolean(),
  sections: z.array(
    z.object({
      id,
      title: z.string(),
      durationMin: z.int().nullable(),
      locked: z.boolean(),
      passage: z.string().nullable(),
    }),
  ),
  items: z.array(PackedItem),
});
export type Pack = z.output<typeof Pack>;

// The order one attempt has its questions and each question's options in (`inOrder`), worked out by our server.
export const PaperOrder = z.array(z.object({ id, order: z.string().nullable() }));
export type PaperOrder = z.output<typeof PaperOrder>;

// The bank questions its sections may draw, as they were when it was packed. No device is given it: a sitting reads
// it at the start and sends its student the questions they draw.
export const Pool = z.object({
  v: z.literal(1),
  sections: z.array(
    z.object({
      id,
      rule: z.object({ count: z.int(), mix: z.object({ easy: z.number(), medium: z.number(), hard: z.number() }) }),
      marksEach: z.number(),
      negativeEach: z.number(),
      pool: z.array(z.object({ id, difficulty: z.enum(DIFFICULTIES).nullable() })),
    }),
  ),
  items: z.record(id, z.object({ paperId: id, item: PackedItem })),
});
export type Pool = z.output<typeof Pool>;

// Which paper: a pack and a pool are named by their contents, so a paper that did not change is the same paper.
const PaperNames = z.object({ pack: sha256, pool: sha256.nullable() });
export type PaperNames = z.output<typeof PaperNames>;
const OpenPaper = PaperNames.extend({ key: sha256 });

// --- The ticket ---

// Given by our server after the checks of a start, before the test or during it. `submissionId` is the attempt the
// sheet becomes, so its number and its second chance (M20b, TST-06) travel with it. It holds no name or address. Whoever
// is taken out of the test after `givenAt` cannot begin with it.
export const Ticket = z.object({
  v: z.literal(1),
  workspaceId: id,
  assessmentId: id,
  submissionId: id,
  studentId: id,
  attemptNo: z.int().min(1),
  chanceId: id.nullable(),
  givenAt: ms,
  notAfter: ms,
});
export type Ticket = z.output<typeof Ticket>;

// What our server gives a device to sit a test with (`sittingTicket`; the student app's `…/ticket`). The device keeps it,
// so that the test can be started and gone on with while our server does not answer: the ticket, where the sitting is
// spoken to and until when, the locked paper, this attempt's order (`PaperOrder`) under the same lock, and what its page
// says. `path` is the test's own page; `atOnce`, that marks show as soon as they are worked out (TP-11).
export const Kit = z.object({
  ticket: z.string().min(1),
  socket: z.string().min(1),
  notAfter: ms,
  submissionId: id,
  pack: z.object({ url: z.string().min(1), sha256, bytes: z.int().min(1) }),
  order: z.string().min(1),
  title: z.string(),
  path: z.string().startsWith('/'),
  takerName: z.string(),
  timed: z.boolean(),
  shared: z.boolean(),
  atOnce: z.boolean(),
  // M27 (EXM-09): the test counts late answers by itself. A kit from before M27 does not say.
  countsLate: z.boolean().default(false),
});
export type Kit = z.output<typeof Kit>;

// --- The room: what our server tells the service about a test ---

// A section's own time and its "no going back" (TP-06).
const SectionTerms = z.object({ id, durationMin: z.int().min(1).max(600).nullable(), locked: z.boolean() });

// What a teacher told everyone who takes it, the newest last.
const Messages = z
  .array(z.object({ text: z.string().max(PROCTOR_LIMITS.message), at: ms }))
  .max(PROCTOR_LIMITS.messages);
export type Messages = z.output<typeof Messages>;

// Everything a room knows of a test, sent whole each time something changes; the newest `at` stands, so a call sent
// twice or out of order does no harm. The paper's `key` opens the locked pack. A window is the test's own (`chanceId`
// null) or a second chance's, and ends when hand-ins end; `endedAt` is when it was ended for everyone, from when nobody
// begins in it and whoever was writing is handed in. `minutes` are the extra minutes everyone has in all; `people`, a
// person's own.
export const RoomOpening = z.object({
  t: z.literal('open'),
  at: ms,
  paper: OpenPaper,
  windows: z
    .array(z.object({ chanceId: id.nullable(), opensAt: ms, closesAt: ms, endedAt: ms.nullable() }))
    .min(1)
    .max(ASSESSMENT_LIMITS.chances + 1),
  durationMin: z.int().min(1).max(600).nullable(),
  sections: z.array(SectionTerms).max(ASSESSMENT_LIMITS.sections),
  minutes,
  people: z.array(z.object({ studentId: id, minutes })).max(ASSESSMENT_LIMITS.extraTime),
  messages: Messages,
});
export type RoomOpening = z.output<typeof RoomOpening>;

// People taken out of the test at `at` (J4). A ticket given to one of them later stands: they were put back. So an `at`
// of 0 takes nobody out. Either way the room answers which of them had begun.
export const RoomPeople = z.object({ t: z.literal('people'), at: ms, studentIds: z.array(id).min(1).max(500) });
export type RoomPeople = z.output<typeof RoomPeople>;
export const Begun = z.object({ begun: z.array(id) });
export type Begun = z.output<typeof Begun>;
export const RoomCall = z.discriminatedUnion('t', [RoomOpening, RoomPeople]);
export type RoomCall = z.output<typeof RoomCall>;

export const RoomCounts = z.object({ started: z.int(), answering: z.int(), handedIn: z.int() });
export type RoomCounts = z.output<typeof RoomCounts>;

// What a room tells one sitting: the test's rules as they stand for that person, since `at`.
export type Terms = Pick<RoomOpening, 'at' | 'durationMin' | 'sections' | 'messages'> &
  Pick<RoomOpening['windows'][number], 'closesAt' | 'endedAt'> & { extraMin: number };

// What a room tells a sitting that has not begun, and tells it again when it changes: all it needs to begin without
// asking. No device is given it. `terms` are null once the second chance it is for was taken back.
export type Permission = Pick<RoomOpening, 'at' | 'paper'> & {
  opensAt: number | null;
  terms: Terms | null;
  removedAt: number | null;
};

// --- The sheet ---

// Checked here and kept as the device sent it: our server reads it with `Answer` when it is handed in, as it reads a
// save that comes to it directly.
export const SentAnswer = z.custom<z.input<typeof Answer>>(
  (value) => Answer.safeParse(value).success,
  'Invalid answer',
);

// A question as the student has left it. `c` goes up by one each time the device changes it. `spentSec` is the time on
// the question in all, so a change sent twice adds nothing. The section is the device's word for it: the service does
// not know the paper, and our server leaves out an answer whose section is not its question's.
const Held = z.object({
  c: z.int().min(1),
  sectionId: id.nullable(),
  answer: SentAnswer.nullable(),
  flagged: z.boolean(),
  spentSec: z.int().min(0).max(SITTING_LIMITS.spentSec),
});
export type Held = z.output<typeof Held>;
// What a device writes down of the answers it still owes (`draftOf`), and all that is needed to send them from any page
// (M27, EXM-09): who sends, where to and until when, and what a line about them names.
export const Owed = z.object({
  ...Kit.pick({ ticket: true, socket: true, notAfter: true, title: true, path: true, shared: true }).shape,
  items: z.record(id, Held),
});
export type Owed = z.output<typeof Owed>;
export const Change = Held.extend({ itemId: id });
export type Change = z.output<typeof Change>;

const Visit = z.object({ sectionId: id, startedAt: ms, closedAt: ms.nullable() });
const Paging = z.object({ visits: z.array(Visit), currentSectionId: id.nullable() });
export type Paging = z.output<typeof Paging>;

// The question changed last is where another device goes on (J1).
export const Sheet = Paging.extend({ items: z.record(id, Held), lastItemId: id.nullable() });
export type Sheet = z.output<typeof Sheet>;

// M27 (EXM-09): what came once the test was over, or for a section whose time was, as the device had it. It stands
// beside the sheet and never in it. `at` and `lastAt` are when the first and the newest of it came.
const Late = z.object({ at: ms, lastAt: ms, items: z.record(id, Held) });
export type Late = z.output<typeof Late>;

export const HANDED_BY = ['student', 'deadline', 'teacher'] as const;
const HandedIn = z.object({ handedInAt: ms, by: z.enum(HANDED_BY) });
export type HandedIn = z.output<typeof HandedIn>;

// The sealed sheet, as it is stored in the bucket, and the notice of it on the queue: once, and again with what came
// late. `paper` is the one this student was given, also when the test was packed again after they started.
export const SealedSheet = z.object({
  v: z.literal(1),
  ...Ticket.omit({ v: true, givenAt: true, notAfter: true }).shape,
  startedAt: ms,
  deadlineAt: ms,
  extraMin: minutes,
  paper: PaperNames,
  ...HandedIn.shape,
  ...Sheet.shape,
  // When the last change before the end came; the start, if none did. A sheet from before M27 names neither.
  heardAt: ms.optional(),
  late: Late.nullable().default(null),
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
  'not_ready', // the questions this student draws could not be read: ask again
  'not_started',
  'over', // past the deadline; the sheet hands itself in
  'section_closed',
  'section_gated', // a section with no going back comes first
  'too_fast',
  'too_big',
  'unreadable',
] as const;
export type Refusal = (typeof REFUSALS)[number];

// `drawn` are the questions this student draws from a bank: the others are in the pack, which the key opens. `told` comes
// unasked, when the teacher gave minutes or sent a message.
// `held` names the questions of a save that were not taken, each with what the sheet keeps instead (null: nothing), so
// "Saved" is never shown over an answer the sheet does not have.
// M27 (EXM-09): a save that comes after the end is answered by `handed-in` with its number: all of it is kept. `late`
// says when the first of them came, and how many answers say something else than the sheet.
export const SittingReply = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('started'),
    now: ms,
    startedAt: ms,
    deadlineAt: ms,
    paper: OpenPaper,
    drawn: z.array(PackedItem),
    messages: Messages,
    ...Sheet.shape,
  }),
  z.object({ t: z.literal('saved'), n: z.int(), held: z.record(id, Held.nullable()) }),
  z.object({ t: z.literal('section'), ...Paging.shape }),
  z.object({ t: z.literal('told'), now: ms, deadlineAt: ms, messages: Messages }),
  z.object({
    t: z.literal('handed-in'),
    ...HandedIn.shape,
    n: z.int().optional(),
    late: z.object({ at: ms, answers: z.int() }).nullable().default(null),
  }),
  z.object({ t: z.literal('refused'), why: z.enum(REFUSALS), n: z.int().optional(), opensAt: ms.optional() }),
]);
export type SittingReply = z.output<typeof SittingReply>;
