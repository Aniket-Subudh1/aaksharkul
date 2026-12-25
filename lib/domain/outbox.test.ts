import { describe, expect, it } from 'vitest';
import type { Held, Sheet, Terms } from '@/lib/schemas/sitting';
import { applySave, newSheet } from './sitting';
import {
  changed,
  draftOf,
  emptyOutbox,
  fromDraft,
  looked,
  nextSave,
  rejoined,
  saved,
  unsent,
  type Outbox,
} from './outbox';

const [Q1, Q2, Q3] = ['1', '2', '3'].map((n) => n.repeat(24));
const pick = (option: string) => ({ type: 'mcq' as const, optionId: option.repeat(24) });
const held = (c: number, option: string, over: Partial<Held> = {}): Held => ({
  c,
  sectionId: null,
  answer: pick(option),
  flagged: false,
  spentSec: 0,
  ...over,
});
const answer = (box: Outbox, id: string, option: string, seconds = 0) =>
  changed(box, id, null, { answer: pick(option) }, seconds);
const send = (box: Outbox, all = false) => {
  const next = nextSave(box, all);
  if (!next) throw new Error('nothing to send');
  return next;
};

describe('the answers a device owes', () => {
  it('an answer is owed until the service says it is stored', () => {
    const { box, n, changes } = send(answer(emptyOutbox, Q1, 'a', 12));
    expect(changes).toEqual([{ itemId: Q1, ...held(1, 'a', { spentSec: 12 }) }]);
    expect(Object.keys(box.owed)).toEqual([Q1]);
    expect(nextSave(box)).toBeNull();
    const after = saved(box, n, {});
    expect(after).toMatchObject({ box: { owed: {}, under: null }, replaced: [] });
    expect(nextSave(after.box)).toBeNull();
  });

  it('counts changes that never left the device as one', () => {
    const twice = answer(answer(emptyOutbox, Q1, 'a'), Q1, 'b');
    expect(send(twice).changes).toEqual([{ itemId: Q1, ...held(1, 'b') }]);
  });

  it('a change made while its question is under way goes in the next message, and is not taken for stored', () => {
    const first = send(answer(emptyOutbox, Q1, 'a'));
    const again = answer(first.box, Q1, 'b');
    const after = saved(again, first.n, {});
    expect(send(after.box).changes).toEqual([{ itemId: Q1, ...held(2, 'b') }]);
  });

  it('what was under way when the connection went is sent again, the same', () => {
    const first = send(answer(emptyOutbox, Q1, 'a'));
    const again = send(unsent(first.box));
    expect(again.changes).toEqual(first.changes);
    expect(again.n).toBe(first.n + 1);
    // An answer to the first message, arriving late, says nothing of the second.
    expect(saved(again.box, first.n, {}).box.owed).toEqual({ [Q1]: 'sent' });
  });

  it('a flag alone is a change, and keeps the answer', () => {
    const { box, n } = send(answer(emptyOutbox, Q1, 'a'));
    const flagged = changed(saved(box, n, {}).box, Q1, null, { flagged: true });
    expect(send(flagged).changes).toEqual([{ itemId: Q1, ...held(2, 'a', { flagged: true }) }]);
    expect(send(changed(emptyOutbox, Q2, null, { flagged: true })).changes[0]).toMatchObject({ answer: null, c: 1 });
  });

  it('time on a question asks for no message of its own, and goes with the next or when all is asked for', () => {
    const waiting = looked(looked(emptyOutbox, Q2, null, 20), Q2, null, 5);
    expect(nextSave(waiting)).toBeNull();
    expect(send(waiting, true).changes).toEqual([
      { itemId: Q2, c: 1, sectionId: null, answer: null, flagged: false, spentSec: 25 },
    ]);
    const { box, changes } = send(answer(waiting, Q1, 'a'));
    expect(changes.map(({ itemId, spentSec }) => [itemId, spentSec])).toEqual([
      [Q1, 0],
      [Q2, 25],
    ]);
    expect(box.idle).toEqual({});
    // Time that waited for a question counts with that question's own next change.
    expect(send(answer(waiting, Q2, 'b', 3)).changes).toEqual([{ itemId: Q2, ...held(1, 'b', { spentSec: 28 }) }]);
  });

  it('time never passes what a message may hold', () => {
    expect(send(answer(emptyOutbox, Q1, 'a', 1e9)).changes[0].spentSec).toBe(86_400);
  });

  it('shows what the service keeps where it kept another answer, or none', () => {
    const { box, n } = send(answer(answer(answer(emptyOutbox, Q1, 'a'), Q2, 'a'), Q3, 'a'));
    const theirs = held(4, 'c');
    const after = saved(box, n, { [Q1]: theirs, [Q2]: null });
    expect(after.replaced).toEqual([Q1, Q2]);
    expect(after.box.items).toEqual({ [Q1]: theirs, [Q3]: held(1, 'a') });
    expect(after.box.owed).toEqual({});
  });

  it('splits what one message cannot hold, and sends all of it', () => {
    const long = { type: 'text' as const, text: JSON.stringify('x'.repeat(100_000)) };
    const ids = Array.from({ length: 24 }, (_, i) => String(i).padStart(24, '0'));
    let box = ids.reduce((b, id) => changed(b, id, null, { answer: long }), emptyOutbox);
    const sizes: number[] = [];
    const sent: string[] = [];
    for (let next = nextSave(box); next; next = nextSave(box)) {
      sizes.push(JSON.stringify(next.changes).length);
      sent.push(...next.changes.map((c) => c.itemId));
      box = saved(next.box, next.n, {}).box;
    }
    expect(Math.max(...sizes)).toBeLessThan(1_010_000);
    expect(sizes).toHaveLength(3);
    expect(sent.toSorted()).toEqual(ids);
  });
});

describe('a device that comes back', () => {
  const sheet = (items: Sheet['items']) => ({ items });

  it.each([
    ['nothing there yet: it is sent', {}, [Q1], held(3, 'a')],
    ['an older one there: it is sent', { [Q1]: held(2, 'b') }, [Q1], held(3, 'a')],
    ['the same one there: it had arrived', { [Q1]: held(3, 'a') }, [], held(3, 'a')],
    ['another device’s under the same number: theirs', { [Q1]: held(3, 'b') }, [], held(3, 'b')],
    ['another device’s newer one: theirs', { [Q1]: held(5, 'b') }, [], held(5, 'b')],
  ])('%s', (_, items, owed, shown) => {
    const back = rejoined(fromDraft({ [Q1]: held(3, 'a') }), sheet(items));
    expect(Object.keys(back.owed)).toEqual(owed);
    expect(back.items[Q1]).toEqual(shown);
  });

  it('writes down only what is owed, and takes the rest from the service', () => {
    const first = send(answer(emptyOutbox, Q1, 'a'));
    const box = answer(saved(first.box, first.n, {}).box, Q2, 'b');
    expect(draftOf(box)).toEqual({ [Q2]: held(1, 'b') });
    const back = rejoined(fromDraft(draftOf(box)), sheet({ [Q1]: held(1, 'a') }));
    expect(back.items).toEqual({ [Q1]: held(1, 'a'), [Q2]: held(1, 'b') });
    // It may have been sent before the reload, so a change after it counts as a new one.
    expect(send(answer(back, Q2, 'c')).changes[0].c).toBe(2);
  });
});

// The device against the service's own rules, with messages and answers lost at random on a poor connection.
describe('a poor connection', () => {
  const terms: Terms = {
    at: 0,
    closesAt: 1e9,
    durationMin: null,
    extraMin: 0,
    sections: [],
    messages: [],
    endedAt: null,
  };
  const ids = Array.from({ length: 8 }, (_, i) => String(i).repeat(24));
  const options = ['a', 'b', 'c', 'd'];

  it.each(Array.from({ length: 200 }, (_, seed) => seed))('loses no answer (%i)', (seed) => {
    let state = seed + 1;
    const below = (n: number) => (state = (state * 48_271) % 2_147_483_647) % n;
    let sheet = newSheet(terms, 0);
    let box = emptyOutbox;
    const given: Record<string, string> = {};
    const exchange = (all: boolean, may: boolean) => {
      const next = nextSave(box, all);
      if (!next) return;
      box = next.box;
      if (may && below(3) === 0) box = rejoined(unsent(box), sheet);
      else {
        const taken = applySave(sheet, next.changes, terms, 1e9, 1);
        sheet = taken.sheet;
        // The answer to a message is lost at times: the device cannot know that it arrived.
        if (may && below(3) === 0) box = rejoined(below(2) === 0 ? box : fromDraft(draftOf(box)), sheet);
        else {
          if (may && below(3) === 0) change();
          box = saved(box, next.n, taken.held).box;
        }
      }
    };
    const change = () => {
      const [id, option] = [ids[below(ids.length)], options[below(options.length)]];
      given[id] = option;
      box = answer(box, id, option, below(30));
    };
    for (let step = 0; step < 60; step++) {
      if (below(2) === 0) change();
      else exchange(false, true);
    }
    for (let i = 0; i < 3; i++) exchange(true, false);
    expect(box.owed).toEqual({});
    expect(Object.fromEntries(Object.entries(sheet.items).map(([id, item]) => [id, item.answer]))).toEqual(
      Object.fromEntries(Object.entries(given).map(([id, option]) => [id, pick(option)])),
    );
  });
});
