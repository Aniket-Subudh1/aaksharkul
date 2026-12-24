import { SITTING_LIMITS, type Change, type Held, type Sheet } from '@/lib/schemas/sitting';

// M20c (EXM-03): what a device keeps of its answers while a test is taken at the edge. An answer stays owed until the
// service has said it is stored; what is owed is what the device writes down for itself, and what it sends again after a
// lost connection. The service keeps the higher counter of a question, so sending twice changes nothing.

export type Outbox = {
  // Each question as its student has it now.
  items: Record<string, Held>;
  // The questions the service has not said it keeps: `fresh` since the last change was never sent, `sent` when it was,
  // or may have been.
  owed: Record<string, 'fresh' | 'sent'>;
  // Seconds on a question whose answer did not change. They wait for the next message and ask for none of their own.
  idle: Record<string, { sectionId: string | null; seconds: number }>;
  // The message under way: its number, and the counter each question in it had. One at a time.
  under: { n: number; counters: Record<string, number> } | null;
  n: number;
};

export const emptyOutbox: Outbox = { items: {}, owed: {}, idle: {}, under: null, n: 0 };

const NOTHING: Omit<Held, 'sectionId'> = { c: 0, answer: null, flagged: false, spentSec: 0 };

// A change by the student. The counter goes up only once the last one may have reached the service: a question changed
// ten times without a connection counts once, so what another device did later still wins over it.
export function changed(
  box: Outbox,
  itemId: string,
  sectionId: string | null,
  change: Partial<Pick<Held, 'answer' | 'flagged'>>,
  seconds = 0,
): Outbox {
  const mine = box.items[itemId] ?? { ...NOTHING, sectionId };
  const { [itemId]: waited, ...idle } = box.idle;
  return {
    ...box,
    items: {
      ...box.items,
      [itemId]: {
        ...mine,
        ...change,
        c: box.owed[itemId] === 'fresh' ? mine.c : mine.c + 1,
        spentSec: Math.min(SITTING_LIMITS.spentSec, mine.spentSec + seconds + (waited?.seconds ?? 0)),
      },
    },
    owed: { ...box.owed, [itemId]: 'fresh' },
    idle,
  };
}

export function looked(box: Outbox, itemId: string, sectionId: string | null, seconds: number): Outbox {
  if (seconds <= 0) return box;
  const waited = box.idle[itemId]?.seconds ?? 0;
  return { ...box, idle: { ...box.idle, [itemId]: { sectionId, seconds: waited + seconds } } };
}

// The next message: everything owed, with the time that waited, as far as one message holds. Null while one is under
// way or when nothing is owed; `all` sends the time alone too (before a section is left or the test handed in).
export function nextSave(box: Outbox, all = false): { box: Outbox; n: number; changes: Change[] } | null {
  if (box.under || (Object.keys(box.owed).length === 0 && !(all && Object.keys(box.idle).length > 0))) return null;
  let ready = box;
  for (const [itemId, { sectionId }] of Object.entries(box.idle)) ready = changed(ready, itemId, sectionId, {});
  const changes: Change[] = [];
  let size = 0;
  for (const itemId of Object.keys(ready.owed)) {
    const change = { itemId, ...ready.items[itemId] };
    size += JSON.stringify(change).length;
    if (changes.length > 0 && size > SITTING_LIMITS.size / 2) break;
    changes.push(change);
  }
  const n = box.n + 1;
  const counters = Object.fromEntries(changes.map(({ itemId, c }) => [itemId, c]));
  const sent = Object.fromEntries(changes.map(({ itemId }) => [itemId, 'sent' as const]));
  return { box: { ...ready, n, under: { n, counters }, owed: { ...ready.owed, ...sent } }, n, changes };
}

// The service stored message `n`, but for the questions in `held`, where it keeps something else: another device's
// newer answer, or nothing, because the section had closed. The student is shown that (`replaced`), unless they have
// changed the question again meanwhile: then their change is sent and answered in its turn.
export function saved(
  box: Outbox,
  n: number,
  held: Readonly<Record<string, Held | null>>,
): { box: Outbox; replaced: string[] } {
  if (box.under?.n !== n) return { box, replaced: [] };
  const items = { ...box.items };
  const owed = { ...box.owed };
  const replaced: string[] = [];
  for (const [itemId, c] of Object.entries(box.under.counters)) {
    if (owed[itemId] === 'fresh' || items[itemId]?.c !== c) continue;
    delete owed[itemId];
    if (!(itemId in held)) continue;
    replaced.push(itemId);
    const kept = held[itemId];
    if (kept) items[itemId] = kept;
    else delete items[itemId];
  }
  return { box: { ...box, items, owed, under: null }, replaced };
}

// The connection went, or the message was refused for now: it is owed as before, and sent again.
export const unsent = (box: Outbox): Outbox => ({ ...box, under: null });

// The service's sheet, at the start and after every new connection, with what this device still owes laid over it. What
// the service has under the same or a higher counter stands.
export function rejoined(box: Outbox, sheet: Pick<Sheet, 'items'>): Outbox {
  const ahead = Object.keys(box.owed).filter((itemId) => box.items[itemId].c > (sheet.items[itemId]?.c ?? 0));
  return {
    ...box,
    items: { ...sheet.items, ...Object.fromEntries(ahead.map((itemId) => [itemId, box.items[itemId]])) },
    owed: Object.fromEntries(ahead.map((itemId) => [itemId, 'sent' as const])),
    under: null,
  };
}

// What the device writes down, so that a reload or a flat battery loses nothing: the questions owed. Read back, any of
// them may have been sent before.
export const draftOf = (box: Outbox): Record<string, Held> =>
  Object.fromEntries(Object.keys(box.owed).map((itemId) => [itemId, box.items[itemId]]));
export const fromDraft = (draft: Readonly<Record<string, Held>>): Outbox => ({
  ...emptyOutbox,
  items: { ...draft },
  owed: Object.fromEntries(Object.keys(draft).map((itemId) => [itemId, 'sent' as const])),
});
