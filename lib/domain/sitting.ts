import { deadlineAt, handInDelay, planSectionMove, sectionOpen, type SectionVisit } from '@/lib/domain/attempts';
import { ASSESSMENT_LIMITS } from '@/lib/schemas/assessment';
import {
  SITTING_LIMITS,
  Ticket,
  type Change,
  type Held,
  type Paging,
  type Permission,
  type Refusal,
  type RoomOpening,
  type Sheet,
  type Terms,
} from '@/lib/schemas/sitting';

// M20c: the rules of a test taken at the edge, the same for the service (`edge/`) and for our server. Times are
// milliseconds, as the service keeps them.

// --- Signatures (HMAC-SHA-256, by the key both sides hold) ---

const bytes = (text: string) => new TextEncoder().encode(text);
const keyOf = (key: string) =>
  crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

export const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const sign = async (key: string, text: string) => hex(await crypto.subtle.sign('HMAC', await keyOf(key), bytes(text)));

async function signedBy(key: string, text: string, signature: string): Promise<boolean> {
  if (!/^[a-f\d]{64}$/.test(signature)) return false;
  const given = Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(signature.slice(i * 2, i * 2 + 2), 16));
  return crypto.subtle.verify('HMAC', await keyOf(key), given, bytes(text));
}

// A ticket and a call are signed as different things, so neither passes for the other.
const ticketText = (payload: string) => `ticket.${payload}`;
const callText = (call: Call) => ['call', call.at, call.method, call.path, call.body].join('\n');

export async function signTicket(ticket: Ticket, key: string): Promise<string> {
  const payload = btoa(JSON.stringify(ticket)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `${payload}.${await sign(key, ticketText(payload))}`;
}

// The ticket, when it is ours, unchanged and in its time; else null.
export async function readTicket(token: string, key: string, now: number): Promise<Ticket | null> {
  const [payload = '', signature = ''] = token.split('.');
  if (!(await signedBy(key, ticketText(payload), signature))) return null;
  const ticket = Ticket.safeParse(JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))));
  if (!ticket.success) return null;
  const { givenAt, notAfter } = ticket.data;
  return now >= givenAt - SITTING_LIMITS.callMs && now < notAfter ? ticket.data : null;
}

// What opens a packed paper: worked out from the key both sides hold, so it is stored nowhere of ours. The room gives
// it to a sitting that begins.
export const packKey = (assessmentId: string, pack: string, key: string) => sign(key, `pack.${assessmentId}.${pack}`);

export type Call = { at: number; method: string; path: string; body: string };
export const signCall = (call: Call, key: string) => sign(key, callText(call));
export async function isOurCall(call: Call, signature: string, key: string, now: number): Promise<boolean> {
  return Math.abs(now - call.at) <= SITTING_LIMITS.callMs && (await signedBy(key, callText(call), signature));
}

// The attempt a ticket is for. Worked out, not made up: until the hand-in is brought in our database does not know that
// someone has begun, and their second device must be given the same sitting as their first.
export const attemptId = async (
  who: Omit<Ticket, 'v' | 'workspaceId' | 'submissionId' | 'givenAt' | 'notAfter'>,
  key: string,
) =>
  (await sign(key, ['attempt', who.assessmentId, who.studentId, who.attemptNo, who.chanceId ?? ''].join('.'))).slice(
    0,
    24,
  );

// Where a packed paper stands in the bucket, by the hash of what it holds.
export const paperFile = (test: Pick<Ticket, 'workspaceId' | 'assessmentId'>, name: string, kind: 'pack' | 'pool') =>
  `${test.workspaceId}/packs/${test.assessmentId}/${name}.${kind}`;
// Where a test's sealed sheets stand, each named by its attempt and the hash of what it holds.
export const sheetsOf = (test: Pick<Ticket, 'workspaceId' | 'assessmentId'>) =>
  `${test.workspaceId}/sheets/${test.assessmentId}/`;

// --- The room ---

// The part of a test's room a student belongs to, with every sitting of theirs.
export const partOf = (studentId: string, parts: number) => Number.parseInt(studentId.slice(-8), 16) % parts;

type Sitter = Pick<Ticket, 'studentId' | 'chanceId'>;
const windowOf = (opening: RoomOpening, who: Sitter) => opening.windows.find((w) => w.chanceId === who.chanceId);

// The rules as they stand for one person; null when the second chance they hold was taken back. A message is for those
// who could be writing when it was sent, not for a second chance that opens later.
export function termsFor(opening: RoomOpening, who: Sitter): Terms | null {
  const window = windowOf(opening, who);
  if (!window) return null;
  return {
    at: opening.at,
    closesAt: window.closesAt,
    durationMin: opening.durationMin,
    extraMin: opening.minutes + (opening.people.find((p) => p.studentId === who.studentId)?.minutes ?? 0),
    sections: opening.sections,
    messages: opening.messages.filter((message) => message.at >= window.opensAt),
    endedAt: window.endedAt,
  };
}

// What one person's sitting is told before it begins (`removedAt`: when they were taken out of the test).
export const permissionFor = (opening: RoomOpening, who: Sitter, removedAt: number | null): Permission => ({
  at: opening.at,
  paper: opening.paper,
  opensAt: windowOf(opening, who)?.opensAt ?? null,
  terms: termsFor(opening, who),
  removedAt,
});

// Of two, whichever came first: the test as it was told last, and the last time they were taken out.
export function newest(held: Permission | undefined, told: Permission): Permission {
  if (!held) return told;
  const removedAt = Math.max(held.removedAt ?? 0, told.removedAt ?? 0);
  return { ...(held.at > told.at ? held : told), removedAt: removedAt || null };
}

// Whether someone may begin now, with a ticket from before or after they were taken out. As with today's start, extra
// minutes lengthen a sitting and do not reopen the test.
export type Admission =
  { ok: true; paper: RoomOpening['paper']; terms: Terms } | { ok: false; why: Refusal; opensAt?: number };
export function admit({ paper, opensAt, terms, removedAt }: Permission, givenAt: number, now: number): Admission {
  const removed = removedAt !== null && givenAt <= removedAt;
  if (removed || opensAt === null || !terms) return { ok: false, why: 'removed' };
  if (terms.endedAt !== null || now >= terms.closesAt) return { ok: false, why: 'closed' };
  if (now < opensAt) return { ok: false, why: 'not_open', opensAt };
  return { ok: true, paper, terms };
}

// When the last sitting of a test can end.
export const lastEnd = (opening: RoomOpening) =>
  Math.max(...opening.windows.map((w) => w.closesAt)) +
  (opening.minutes + Math.max(0, ...opening.people.map((p) => p.minutes))) * 60_000;

// --- The clock ---

export function deadlineOf(startedAt: number, terms: Terms): number {
  const { closesAt, endedAt, durationMin, extraMin } = terms;
  const deadline = deadlineAt({
    startedAt: new Date(startedAt),
    durationMin,
    closesAt: new Date(closesAt),
    lateUntil: null,
    extraMin,
  }).getTime();
  return endedAt === null ? deadline : Math.min(deadline, endedAt);
}

// Past the end and the time a last save needs to arrive.
export const isOver = (deadline: number, now: number) => now >= deadline + SITTING_LIMITS.graceMs;
// When a sitting hands itself in: once nothing more can be saved, and not all of a test's in one second.
export const alarmFor = (deadline: number, submissionId: string) =>
  deadline + SITTING_LIMITS.graceMs + handInDelay(submissionId);
// Handed in at or after the deadline is handed in at the deadline, as `handInAttempts` has it.
export const handedInAt = (deadline: number, now: number) => Math.min(deadline, now);

// --- The sheet ---

const visitsOf = (paging: Paging): SectionVisit[] =>
  paging.visits.map((visit) => ({
    sectionId: visit.sectionId,
    startedAt: new Date(visit.startedAt),
    closedAt: visit.closedAt === null ? null : new Date(visit.closedAt),
  }));

export function newSheet(terms: Terms, startedAt: number): Sheet {
  const first = terms.sections.at(0);
  return {
    items: {},
    lastItemId: null,
    visits: first ? [{ sectionId: first.id, startedAt, closedAt: null }] : [],
    currentSectionId: first?.id ?? null,
  };
}

const sameChange = (held: Held, change: Change) =>
  held.c === change.c &&
  held.flagged === change.flagged &&
  JSON.stringify(held.answer) === JSON.stringify(change.answer);

// Takes a save's changes into the sheet. For each question the higher counter wins, so a save sent twice, or late,
// changes nothing. A question keeps the section it was first answered in, and a section that was left for good or ran
// out of time takes nothing more; its time has the same grace as the test's. `held` names what was not taken, with
// what the sheet has instead. The sheet comes back as the same object when nothing changed.
export function applySave(
  sheet: Sheet,
  changes: readonly Change[],
  terms: Terms,
  deadline: number,
  now: number,
): { sheet: Sheet; held: Record<string, Held | null> } {
  const visits = visitsOf(sheet);
  const sent = new Date(now - SITTING_LIMITS.graceMs);
  const takes = (sectionId: string | null) => {
    if (sectionId === null) return true;
    const rule = terms.sections.find((section) => section.id === sectionId);
    const visit = visits.find((v) => v.sectionId === sectionId);
    return rule !== undefined && sectionOpen(rule, visit, sent, new Date(deadline));
  };
  const items = { ...sheet.items };
  let count = Object.keys(items).length;
  let lastItemId = sheet.lastItemId;
  let changed = false;
  const held: Record<string, Held | null> = {};
  for (const change of changes) {
    const { itemId, ...next } = change;
    const mine = items[itemId];
    if (mine && sameChange(mine, change)) continue;
    const newer = mine ? change.c > mine.c && change.sectionId === mine.sectionId : count < ASSESSMENT_LIMITS.items;
    if (!newer || !takes(change.sectionId)) {
      held[itemId] = mine ?? null;
      continue;
    }
    if (!mine) count++;
    items[itemId] = { ...next, spentSec: Math.max(next.spentSec, mine?.spentSec ?? 0) };
    lastItemId = itemId;
    changed = true;
  }
  return { sheet: changed ? { ...sheet, items, lastItemId } : sheet, held };
}

// Opens a section, by the rules of today's `enterSection`.
export function openSection(
  sheet: Sheet,
  to: string,
  terms: Terms,
  deadline: number,
  now: number,
): { ok: true; sheet: Sheet } | { ok: false; why: Refusal } {
  const from = sheet.currentSectionId;
  const move = planSectionMove(terms.sections, visitsOf(sheet), from, to, new Date(now), new Date(deadline));
  if (!move.ok) return { ok: false, why: move.reason === 'closed' ? 'section_closed' : 'section_gated' };
  const visits = sheet.visits.map((v) => (move.close.includes(v.sectionId) ? { ...v, closedAt: now } : v));
  if (!visits.some((v) => v.sectionId === to)) visits.push({ sectionId: to, startedAt: now, closedAt: null });
  return { ok: true, sheet: { ...sheet, visits, currentSectionId: to } };
}

// --- How often a device may speak ---

// One message a second, and a few at once after a lost connection. Null when there is none left.
export type Allowance = { left: number; at: number };
export function spend(allowance: Allowance, now: number): Allowance | null {
  const left = Math.min(SITTING_LIMITS.burst, allowance.left + Math.max(0, now - allowance.at) / 1000);
  return left < 1 ? null : { left: left - 1, at: now };
}
