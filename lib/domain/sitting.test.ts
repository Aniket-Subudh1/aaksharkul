import { describe, expect, it } from 'vitest';
import {
  admit,
  alarmFor,
  applySave,
  deadlineOf,
  handedInAt,
  lastEnd,
  packKey,
  isOurCall,
  isOver,
  keyName,
  lateAnswers,
  newSheet,
  newest,
  openSection,
  partOf,
  permissionFor,
  readTicket,
  signCall,
  signTicket,
  spend,
  takeLate,
  termsFor,
} from './sitting';
import {
  SittingMessage,
  type Change,
  type Late,
  type RoomOpening,
  type Sheet,
  type Terms,
  type Ticket,
} from '@/lib/schemas/sitting';

const KEY = 'a-key-both-sides-hold';
const id = (n: number) => n.toString(16).padStart(24, '0');
const at = (time: string) => new Date(`2027-01-10T${time.length === 5 ? `${time}:00` : time}+05:30`).getTime();
const RIYA = id(1);
const CHANCE = id(7);

const ticket: Ticket = {
  v: 1,
  workspaceId: id(100),
  assessmentId: id(101),
  submissionId: id(102),
  studentId: RIYA,
  attemptNo: 1,
  chanceId: null,
  givenAt: at('09:00'),
  notAfter: at('14:00'),
};

describe('a ticket', () => {
  it('is read back as it was given, from when it is given until it ends', async () => {
    const token = await signTicket(ticket, KEY);
    // The service's clock may be five minutes behind ours.
    expect(await readTicket(token, KEY, at('08:55'))).toEqual(ticket);
    expect(await readTicket(token, KEY, at('13:59:59'))).toEqual(ticket);
    expect(await readTicket(token, KEY, at('08:54:59'))).toBeNull();
    expect(await readTicket(token, KEY, at('14:00'))).toBeNull();
  });

  it('is refused when a field was changed, the signature is wrong, or the key is another', async () => {
    const [payload, signature] = (await signTicket(ticket, KEY)).split('.');
    const [other] = (await signTicket({ ...ticket, assessmentId: id(999) }, KEY)).split('.');
    const [longer] = (await signTicket({ ...ticket, notAfter: at('23:00') }, KEY)).split('.');
    const flipped = `${signature.slice(0, -1)}${signature.endsWith('0') ? '1' : '0'}`;
    for (const token of [
      `${other}.${signature}`,
      `${longer}.${signature}`,
      `${payload}.${flipped}`,
      `${payload}.`,
      payload,
      '',
      'not a ticket.at all',
    ]) {
      expect(await readTicket(token, KEY, at('10:00'))).toBeNull();
    }
    expect(await readTicket(`${payload}.${signature}`, 'another key', at('10:00'))).toBeNull();
  });
});

// M27: a setting that holds two keys while one is changed, the new one first.
describe('a key being changed', () => {
  const NEW = 'the-key-that-takes-its-place';

  it('signs with the new one and accepts both', async () => {
    const call = { at: at('10:00'), method: 'GET', path: `/sit/room/${id(101)}/counts`, body: '' };
    const both = `${NEW} ${KEY}`;
    const [before, after] = [await signTicket(ticket, KEY), await signTicket(ticket, both)];
    expect(after).toBe(await signTicket(ticket, NEW));
    expect(await readTicket(before, both, at('10:00'))).toEqual(ticket);
    expect(await readTicket(after, both, at('10:00'))).toEqual(ticket);
    expect(await isOurCall(call, await signCall(call, KEY), both, at('10:00'))).toBe(true);
    // The old one taken away.
    expect(await readTicket(before, NEW, at('10:00'))).toBeNull();
    expect(await isOurCall(call, await signCall(call, KEY), NEW, at('10:00'))).toBe(false);
  });

  it('has a name that says which it is', async () => {
    expect(await keyName(KEY)).toMatch(/^[a-f\d]{8}$/);
    expect(await keyName(KEY)).toBe(await keyName(KEY));
    expect(await keyName(NEW)).not.toBe(await keyName(KEY));
  });
});

describe('a call from our server', () => {
  const call = { at: at('10:00'), method: 'POST', path: `/sit/room/${id(101)}`, body: '{"t":"open"}' };

  it('is ours for five minutes, and only as it was sent', async () => {
    const signature = await signCall(call, KEY);
    expect(await isOurCall(call, signature, KEY, at('10:05'))).toBe(true);
    expect(await isOurCall(call, signature, KEY, at('09:55'))).toBe(true);
    expect(await isOurCall(call, signature, KEY, at('10:05:01'))).toBe(false);
    expect(await isOurCall({ ...call, body: '{"t":"people"}' }, signature, KEY, at('10:00'))).toBe(false);
    expect(await isOurCall({ ...call, path: `/sit/room/${id(5)}` }, signature, KEY, at('10:00'))).toBe(false);
    expect(await isOurCall({ ...call, method: 'GET' }, signature, KEY, at('10:00'))).toBe(false);
    expect(await isOurCall(call, signature, 'another key', at('10:00'))).toBe(false);
  });

  it('has a key of its own for each paper of each test', async () => {
    const [pack, changed] = ['a'.repeat(64), 'b'.repeat(64)];
    const mine = await packKey(id(101), pack, KEY);
    expect(mine).toMatch(/^[a-f\d]{64}$/);
    expect(await packKey(id(101), pack, KEY)).toBe(mine);
    expect(await packKey(id(102), pack, KEY)).not.toBe(mine);
    expect(await packKey(id(101), changed, KEY)).not.toBe(mine);
    expect(await packKey(id(101), pack, 'another key')).not.toBe(mine);
  });

  it("does not pass with a ticket's signature", async () => {
    const [payload, signature] = (await signTicket(ticket, KEY)).split('.');
    expect(await isOurCall({ ...call, body: payload }, signature, KEY, at('10:00'))).toBe(false);
  });
});

// Open from 10:00 to 13:00, an hour each, with a second chance from 16:00 to 18:00 for whoever has one.
const paper = { pack: 'a'.repeat(64), pool: null, key: 'b'.repeat(64) };
const opening: RoomOpening = {
  t: 'open',
  at: at('09:00'),
  paper,
  windows: [
    { chanceId: null, opensAt: at('10:00'), closesAt: at('13:00'), endedAt: null },
    { chanceId: CHANCE, opensAt: at('16:00'), closesAt: at('18:00'), endedAt: null },
  ],
  durationMin: 60,
  sections: [],
  minutes: 0,
  people: [{ studentId: id(2), minutes: 20 }],
  messages: [],
};
const riya = { studentId: RIYA, chanceId: null, givenAt: at('09:00') };
// The test's own window ended at eleven by its teacher, and its second chance still to come.
const ended = {
  windows: [{ ...opening.windows[0], closesAt: at('11:00'), endedAt: at('11:00') }, opening.windows[1]],
};

// As the service does it: the room says what it knows, and the sitting decides.
const begin = (
  test: RoomOpening,
  who: Pick<Ticket, 'studentId' | 'chanceId' | 'givenAt'>,
  removedAt: number | null,
  now: number,
) => admit(permissionFor(test, who, removedAt), who.givenAt, now);

describe('beginning', () => {
  it.each([
    ['a second before it opens', '09:59:59', {}, { ok: false, why: 'not_open', opensAt: at('10:00') }],
    ['as it opens', '10:00', {}, { ok: true, paper }],
    ['a second before it closes', '12:59:59', {}, { ok: true }],
    ['as it closes', '13:00', {}, { ok: false, why: 'closed' }],
    ['as it closes, with minutes for everyone', '13:00', { minutes: 10 }, { ok: false, why: 'closed' }],
    ['when it was ended', '11:00', ended, { ok: false, why: 'closed' }],
    ['a moment before the end by a clock that is behind', '10:59:59', ended, { ok: false, why: 'closed' }],
  ])('%s', (_, time, change, expected) => {
    expect(begin({ ...opening, ...change }, riya, null, at(time))).toMatchObject(expected);
  });

  it('is refused to someone taken out of the test, until they get a ticket after that', () => {
    const removed = { ok: false, why: 'removed' };
    expect(begin(opening, riya, at('09:30'), at('10:30'))).toEqual(removed);
    expect(begin(opening, { ...riya, givenAt: at('09:30') }, at('09:30'), at('10:30'))).toEqual(removed);
    expect(begin(opening, { ...riya, givenAt: at('09:31') }, at('09:30'), at('10:30'))).toMatchObject({ ok: true });
  });

  it("follows a second chance's own time, and ends with it when it is taken back", () => {
    const who = { ...riya, chanceId: CHANCE };
    expect(begin(opening, who, null, at('10:30'))).toEqual({ ok: false, why: 'not_open', opensAt: at('16:00') });
    expect(begin(opening, who, null, at('16:30'))).toMatchObject({ ok: true, terms: { closesAt: at('18:00') } });
    const takenBack = { ...opening, windows: opening.windows.slice(0, 1) };
    expect(begin(takenBack, who, null, at('16:30'))).toEqual({ ok: false, why: 'removed' });
    // Still to come when the teacher ended the test, it opens as it was set.
    expect(begin({ ...opening, ...ended }, who, null, at('16:30'))).toMatchObject({ ok: true });
  });

  it('goes by what was told last, in whichever order it came', () => {
    const before = permissionFor(opening, riya, null);
    const longer = permissionFor({ ...opening, at: at('09:10'), minutes: 5 }, riya, null);
    // Taken out in between: the room's rules were still those from before.
    const out = permissionFor(opening, riya, at('09:05'));
    expect(newest(undefined, before)).toEqual(before);
    expect(newest(before, longer)).toEqual(longer);
    expect(newest(longer, before)).toEqual(longer);
    for (const both of [newest(longer, out), newest(out, longer)]) {
      expect(both).toEqual({ ...longer, removedAt: at('09:05') });
      expect(admit(both, riya.givenAt, at('10:30'))).toEqual({ ok: false, why: 'removed' });
    }
  });

  it("adds a person's own minutes to everyone's", () => {
    expect(termsFor(opening, riya)?.extraMin).toBe(0);
    expect(termsFor({ ...opening, minutes: 5 }, riya)?.extraMin).toBe(5);
    expect(termsFor({ ...opening, minutes: 5 }, { studentId: id(2), chanceId: null })?.extraMin).toBe(25);
  });

  it('is told what the teacher wrote since it opened, and not what was for others before', () => {
    const messages = [
      { text: 'Question 12: read 5 for 6', at: at('10:20') },
      { text: 'Five minutes left', at: at('16:40') },
    ];
    expect(termsFor({ ...opening, messages }, riya)?.messages).toEqual(messages);
    expect(termsFor({ ...opening, messages }, { ...riya, chanceId: CHANCE })?.messages).toEqual(messages.slice(1));
  });
});

const terms: Terms = {
  at: at('09:00'),
  closesAt: at('13:00'),
  durationMin: 60,
  extraMin: 0,
  sections: [],
  messages: [],
  endedAt: null,
};

describe('the deadline', () => {
  it.each([
    ['its own hour', '10:00', {}, '11:00'],
    ['the close, when that comes first', '12:30', {}, '13:00'],
    ['ten more minutes on the hour', '10:00', { extraMin: 10 }, '11:10'],
    ['ten more minutes past the close', '12:30', { extraMin: 10 }, '13:10'],
    ['no time limit: the close', '10:00', { durationMin: null }, '13:00'],
    ['no time limit, ten more minutes', '10:00', { durationMin: null, extraMin: 10 }, '13:10'],
    ['the end the teacher gave it, whatever the minutes', '10:00', { endedAt: at('10:40'), extraMin: 10 }, '10:40'],
    ['its own hour, when the teacher ended it later', '10:00', { endedAt: at('11:30') }, '11:00'],
  ])('is %s', (_, started, change, expected) => {
    expect(deadlineOf(at(started), { ...terms, ...change })).toBe(at(expected));
  });

  it('of a whole test is the last window with the longest extra time', () => {
    expect(lastEnd(opening)).toBe(at('18:20'));
    expect(lastEnd({ ...opening, minutes: 5, people: [] })).toBe(at('18:05'));
  });

  it('takes a save for fifteen seconds more', () => {
    expect(isOver(at('11:00'), at('11:00'))).toBe(false);
    expect(isOver(at('11:00'), at('11:00:14'))).toBe(false);
    expect(isOver(at('11:00'), at('11:00:15'))).toBe(true);
  });

  it('is the time of a hand-in that comes after it', () => {
    expect(handedInAt(at('11:00'), at('10:40'))).toBe(at('10:40'));
    expect(handedInAt(at('11:00'), at('11:00:09'))).toBe(at('11:00'));
  });

  it('rings after the last save can arrive, spread over twenty seconds', () => {
    // The last four digits of the id: 0x0000 → 0 ms, 0x4e20 (20,000) → 20,000 ms, 0x4e21 → 0 ms.
    expect(alarmFor(at('11:00'), id(0))).toBe(at('11:00:15'));
    expect(alarmFor(at('11:00'), id(0x4e20))).toBe(at('11:00:35'));
    expect(alarmFor(at('11:00'), id(0x4e21))).toBe(at('11:00:15'));
  });
});

const Q1 = id(11);
const Q2 = id(12);
const [B, C] = [id(22), id(23)];
const change = (itemId: string, c: number, option: number | null, more: Partial<Change> = {}): Change => ({
  itemId,
  c,
  sectionId: null,
  answer: option === null ? null : { type: 'mcq', optionId: id(option) },
  flagged: false,
  spentSec: 0,
  ...more,
});
const save = (sheet: Sheet, changes: Change[], t: Terms = terms, now = at('10:10')) =>
  applySave(sheet, changes, t, at('11:00'), now);

describe('merging a save', () => {
  const empty = newSheet(terms, at('10:00'));

  it('keeps each question, and remembers the last one changed', () => {
    const { sheet, held } = save(empty, [change(Q1, 1, 31), change(Q2, 1, null, { flagged: true })]);
    expect(held).toEqual({});
    expect(sheet.lastItemId).toBe(Q2);
    expect(sheet.items[Q1]).toMatchObject({ c: 1, answer: { optionId: id(31) } });
    expect(sheet.items[Q2]).toMatchObject({ answer: null, flagged: true });
  });

  // A row: what the sheet has, what comes, what the sheet has then, and whether the device is told otherwise.
  it.each([
    ['a higher counter wins', change(Q1, 1, 31), change(Q1, 2, 32), 32, false],
    ['a counter may skip', change(Q1, 1, 31), change(Q1, 5, 32), 32, false],
    ['the same save twice changes nothing', change(Q1, 2, 31), change(Q1, 2, 31), 31, false],
    ['an older one is not taken', change(Q1, 3, 31), change(Q1, 2, 32), 31, true],
    ['another tab with the same counter is not taken', change(Q1, 2, 31), change(Q1, 2, 32), 31, true],
    ['clearing an answer is a change', change(Q1, 1, 31), change(Q1, 2, null), null, false],
  ])('%s', (_, first, second, kept, told) => {
    const before = save(empty, [first]).sheet;
    const { sheet, held } = save(before, [second]);
    expect(sheet.items[Q1].answer).toEqual(kept === null ? null : { type: 'mcq', optionId: id(kept) });
    expect(held).toEqual(told ? { [Q1]: sheet.items[Q1] } : {});
  });

  it('gives back the same sheet when nothing changed, so nothing is written', () => {
    const before = save(empty, [change(Q1, 2, 31)]).sheet;
    expect(save(before, [change(Q1, 2, 31)]).sheet).toBe(before);
    expect(save(before, [change(Q1, 1, 32)]).sheet).toBe(before);
  });

  it('counts the time on a question once, however often it is sent', () => {
    const one = save(empty, [change(Q1, 1, 31, { spentSec: 40 })]).sheet;
    const two = save(one, [change(Q1, 2, 32, { spentSec: 65 })]).sheet;
    expect(save(two, [change(Q1, 2, 32, { spentSec: 65 })]).sheet.items[Q1].spentSec).toBe(65);
    // A second device that began counting later does not take time away.
    expect(save(two, [change(Q1, 3, 31, { spentSec: 5 })]).sheet.items[Q1].spentSec).toBe(65);
  });

  it('holds two hundred questions and no more', () => {
    const all = Array.from({ length: 200 }, (_, n) => change(id(1000 + n), 1, 31));
    const full = save(empty, all).sheet;
    expect(Object.keys(full.items)).toHaveLength(200);
    expect(save(full, [change(id(5000), 1, 31)]).held).toEqual({ [id(5000)]: null });
    expect(save(full, [change(id(1000), 2, 32)]).held).toEqual({});
  });
});

describe('sections', () => {
  // Physics: twenty minutes, no going back. Chemistry: as long as the test.
  const timed: Terms = {
    ...terms,
    sections: [
      { id: B, durationMin: 20, locked: true },
      { id: C, durationMin: null, locked: false },
    ],
  };
  const begun = newSheet(timed, at('10:00'));
  const inB = change(Q1, 1, 31, { sectionId: B });
  const inC = change(Q2, 1, 31, { sectionId: C });

  it('begin with the first', () => {
    expect(begun).toMatchObject({ currentSectionId: B, visits: [{ sectionId: B, closedAt: null }] });
  });

  it.each([
    ['before its time is up', inB, '10:19:59', true],
    ['sent as its time ended', inB, '10:20:14', true],
    ['fifteen seconds after', inB, '10:20:15', false],
    ['in one not opened yet', inC, '10:05', false],
    ['in one the test does not have', { ...inB, sectionId: id(99) }, '10:05', false],
  ])('take an answer %s', (_, sent, time, taken) => {
    const { sheet, held } = save(begun, [sent], timed, at(time));
    expect(Object.keys(sheet.items)).toEqual(taken ? [sent.itemId] : []);
    expect(held).toEqual(taken ? {} : { [sent.itemId]: null });
  });

  // M27: what its time shut out is for the teacher; what the student left for good, or never opened, is not.
  it('name what came after their own time', () => {
    expect(save(begun, [inB, inC], timed, at('10:20:15')).late).toEqual([inB]);
    const answered = save(begun, [inB], timed).sheet;
    const later = change(Q1, 2, 32, { sectionId: B });
    expect(save(answered, [inB, later], timed, at('10:25')).late).toEqual([later]);
    const left = openSection(answered, C, timed, at('11:00'), at('10:15'));
    if (!left.ok) throw new Error(left.why);
    expect(save(left.sheet, [later], timed, at('10:25')).late).toEqual([]);
  });

  it('keep what they had once closed, also from a save that claims another section', () => {
    const answered = save(begun, [inB], timed).sheet;
    const moved = openSection(answered, C, timed, at('11:00'), at('10:15'));
    if (!moved.ok) throw new Error(moved.why);
    expect(moved.sheet).toMatchObject({
      currentSectionId: C,
      visits: [
        { sectionId: B, closedAt: at('10:15') },
        { sectionId: C, startedAt: at('10:15'), closedAt: null },
      ],
    });
    const later = [change(Q1, 2, 32, { sectionId: B })];
    expect(save(moved.sheet, later, timed, at('10:16')).held).toEqual({ [Q1]: answered.items[Q1] });
    const claimed = [change(Q1, 2, 32, { sectionId: C })];
    expect(save(moved.sheet, claimed, timed, at('10:16')).held).toEqual({ [Q1]: answered.items[Q1] });
    // The same save as before, sent again after the section closed, is already on the sheet.
    expect(save(moved.sheet, [inB], timed, at('10:16')).held).toEqual({});
    expect(openSection(moved.sheet, B, timed, at('11:00'), at('10:17'))).toEqual({ ok: false, why: 'section_closed' });
  });

  it('do not let one with no going back be passed over', () => {
    const three = { ...timed, sections: [timed.sections[1], timed.sections[0], { ...timed.sections[1], id: id(24) }] };
    expect(openSection(newSheet(three, at('10:00')), id(24), three, at('11:00'), at('10:05'))).toEqual({
      ok: false,
      why: 'section_gated',
    });
  });
});

describe('after the end', () => {
  const Q3 = id(13);
  const sheet = save(newSheet(terms, at('10:00')), [change(Q1, 3, 31), change(Q2, 1, 31)]).sheet;
  const take = (late: Late | null, changes: Change[], time: string) => {
    const taken = takeLate(sheet, late, changes, at(time));
    if (!taken) throw new Error('too big');
    return taken.late;
  };
  const sent = [change(Q1, 3, 31), change(Q2, 2, 32), change(Q3, 1, 33)];
  const first = take(null, sent, '11:07');

  it('what is newer than the sheet stands beside it, with when it came', () => {
    expect(first).toMatchObject({ at: at('11:07'), lastAt: at('11:07'), items: { [Q2]: { c: 2 }, [Q3]: { c: 1 } } });
    expect(Object.keys(first?.items ?? {})).toEqual([Q2, Q3]);
  });

  it('the same once more, or something older, changes nothing', () => {
    expect(take(first, sent, '11:08')).toBe(first);
    expect(take(first, [change(Q1, 2, 32)], '11:09')).toBe(first);
    expect(take(null, [change(Q1, 3, 32)], '11:09')).toBeNull();
  });

  it('a newer one takes the place of the late one before it', () => {
    const next = take(first, [change(Q2, 4, 33)], '11:09');
    expect(next).toMatchObject({ at: at('11:07'), lastAt: at('11:09'), items: { [Q2]: { c: 4 }, [Q3]: { c: 1 } } });
  });

  it('more than a paper can hold is not taken, nor any part of it', () => {
    const many = Array.from({ length: 201 }, (_, n) => change(id(1000 + n), 1, 31));
    expect(takeLate(sheet, null, many, at('11:07'))).toBeNull();
    expect(takeLate(sheet, null, many.slice(1), at('11:07'))?.late?.at).toBe(at('11:07'));
    const long = { type: 'text' as const, text: 'g'.repeat(2_000_000) };
    expect(takeLate(sheet, null, [change(Q3, 1, null, { answer: long })], at('11:07'))).toBeNull();
  });

  it('only an answer that says something else counts as one', () => {
    // The sheet: q1 = B, q2 = A, q3 empty. Late: q1 = B with a flag, q2 = C, q3 empty with 40 seconds more, q4 = D.
    const [A, D] = [change(Q2, 1, 41), change(id(14), 1, 44)];
    const before = save(newSheet(terms, at('10:00')), [change(Q1, 1, 42), A, change(Q3, 1, null)]).sheet;
    const late = takeLate(
      before,
      null,
      [change(Q1, 2, 42, { flagged: true }), change(Q2, 2, 43), change(Q3, 2, null, { spentSec: 40 }), D],
      at('11:07'),
    );
    expect(lateAnswers(before, late?.late ?? null)).toEqual([Q2, D.itemId]);
    expect(lateAnswers(before, null)).toEqual([]);
  });

  it('an empty answer of any kind is none, and emptying one is a change', () => {
    const none = { type: 'msq' as const, optionIds: [] };
    const blank = { type: 'fill_blank' as const, texts: ['', ''] };
    const late = takeLate(
      sheet,
      null,
      [change(Q1, 4, null), change(Q3, 1, null, { answer: none }), change(id(14), 1, null, { answer: blank })],
      at('11:07'),
    );
    expect(lateAnswers(sheet, late?.late ?? null)).toEqual([Q1]);
    const zero = { type: 'numeric' as const, value: 0 };
    const wrong = { type: 'true_false' as const, truth: false };
    const said = [change(Q3, 1, null, { answer: zero }), change(id(14), 1, null, { answer: wrong })];
    expect(lateAnswers(sheet, take(null, said, '11:07'))).toEqual([Q3, id(14)]);
  });
});

describe('what a sitting takes', () => {
  it('is five messages at once, then one a second', () => {
    let allowance = { left: 5, at: at('10:00') };
    for (let n = 0; n < 5; n++) {
      const next = spend(allowance, at('10:00'));
      if (!next) throw new Error('refused too soon');
      allowance = next;
    }
    expect(spend(allowance, at('10:00'))).toBeNull();
    expect(spend(allowance, at('10:00') + 999)).toBeNull();
    expect(spend(allowance, at('10:00:01'))).toEqual({ left: 0, at: at('10:00:01') });
    expect(spend(allowance, at('10:30'))).toEqual({ left: 4, at: at('10:30') });
  });

  it('is what the runner can answer, and nothing else', () => {
    const message = (answer: unknown) => ({ t: 'save', n: 1, changes: [{ ...change(Q1, 1, null), answer }] });
    expect(SittingMessage.safeParse(message({ type: 'mcq', optionId: id(3) })).success).toBe(true);
    expect(SittingMessage.safeParse(message({ type: 'numeric', value: 9.8 })).success).toBe(true);
    expect(SittingMessage.safeParse(message(null)).success).toBe(true);
    expect(SittingMessage.safeParse(message({ type: 'mcq', optionId: 'B' })).success).toBe(false);
    expect(SittingMessage.safeParse(message('B')).success).toBe(false);
    expect(SittingMessage.safeParse({ t: 'save', n: 1, changes: [] }).success).toBe(false);
  });

  it('keeps a written answer as it was sent, for our server to read', () => {
    const text = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'g' }] }],
    });
    const sent = { ...change(Q1, 1, null), answer: { type: 'text', text } };
    const read = SittingMessage.parse({ t: 'save', n: 1, changes: [sent] });
    expect(read).toEqual({ t: 'save', n: 1, changes: [sent] });
  });
});

describe("a test's room", () => {
  it('spreads its students over its parts', () => {
    const counts = new Array(64).fill(0);
    for (let n = 0; n < 6400; n++) counts[partOf(id(n), 64)]++;
    expect(counts).toEqual(new Array(64).fill(100));
  });
});
