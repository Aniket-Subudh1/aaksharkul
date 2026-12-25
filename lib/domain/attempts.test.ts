import { describe, expect, it } from 'vitest';
import {
  countedScore,
  deadlineAt,
  handInDelay,
  isLate,
  endedIn,
  lastClose,
  lengthened,
  planSectionMove,
  sectionDeadline,
  sectionOpen,
  sectionStanding,
  standing,
  startCheck,
  stepWindow,
  windowsFor,
  windowState,
} from './attempts';

const at = (time: string) => new Date(`2026-10-30T${time}:00+05:30`);

describe('deadlineAt', () => {
  it.each([
    ['60 min, closes 10:30, no late window', 60, '10:30', null, '10:30'],
    ['60 min, late until 11:30', 60, '10:30', '11:30', '11:00'],
    ['untimed, late until 11:30', null, '10:30', '11:30', '11:30'],
    ['untimed, no late window', null, '10:30', null, '10:30'],
    ['20 min, plenty of time', 20, '12:00', null, '10:20'],
  ])('start 10:00, %s → %s', (_, durationMin, closes, late, expected) => {
    expect(
      deadlineAt({ startedAt: at('10:00'), durationMin, closesAt: at(closes), lateUntil: late ? at(late) : null }),
    ).toEqual(at(expected));
  });
});

describe('windowState', () => {
  const window = { opensAt: at('10:00'), closesAt: at('11:00'), lateUntil: at('12:00') };
  it.each([
    ['09:59', 'upcoming'],
    ['10:00', 'open'],
    ['10:59', 'open'],
    ['11:00', 'late'],
    ['12:00', 'closed'],
  ])('%s → %s', (time, state) => {
    expect(windowState({ ...window, now: at(time) })).toBe(state);
  });
  it('closes at closesAt without a late window', () => {
    expect(windowState({ ...window, lateUntil: null, now: at('11:00') })).toBe('closed');
  });
});

describe('startCheck over standing (the test’s own window)', () => {
  const own = { opensAt: at('10:00'), closesAt: at('11:00'), lateUntil: null, chanceId: null };
  const used = (count: number) => Array.from({ length: count }, () => ({ chanceId: null }));
  it.each([
    ['before it opens', own, at('09:30'), 0, false, 'not_open'],
    ['while open', own, at('10:30'), 0, false, 'start'],
    ['after it closes', own, at('11:00'), 0, false, 'closed'],
    ['with every attempt used', own, at('10:30'), 2, false, 'no_attempts_left'],
    ['with one running', own, at('10:30'), 2, true, 'resume'],
    ['in the late window', { ...own, lateUntil: at('12:00') }, at('11:30'), 0, false, 'start'],
  ])('%s → %s', (_, window, now, attempts, inProgress, expected) => {
    expect(startCheck(standing([window], now, used(attempts), 2), inProgress)).toBe(expected);
  });
});

describe('isLate', () => {
  it.each([
    ['10:59', false],
    ['11:00', false],
    ['11:01', true],
  ])('handed in %s, closes 11:00 → %s', (time, late) => {
    expect(isLate(at(time), at('11:00'))).toBe(late);
  });
});

describe('countedScore', () => {
  const graded = (attemptNo: number, total: number) => ({ attemptNo, status: 'graded', total });
  const three = [graded(1, 6), graded(2, 8), graded(3, 7)];
  it.each([
    ['6/10, 8/10, 7/10 with best', three, 'best', 8],
    ['6/10, 8/10, 7/10 with last', three, 'last', 7],
    ['the last one not graded yet', [graded(1, 6), { attemptNo: 2, status: 'submitted', total: null }], 'last', 6],
    ['no graded attempt', [], 'best', 0],
  ] as const)('%s → %d', (_, attempts, policy, expected) => {
    expect(countedScore(attempts, policy)).toBe(expected);
  });
});

describe('extra time (TP-07)', () => {
  const at = (hhmm: string) => new Date(`2026-10-24T${hhmm}:00+05:30`);
  it('lengthens both the time limit and the end of hand-ins', () => {
    const window = { startedAt: at('10:00'), durationMin: 30, closesAt: at('10:20'), lateUntil: null };
    expect(deadlineAt(window)).toEqual(at('10:20'));
    expect(deadlineAt({ ...window, extraMin: 15 })).toEqual(at('10:35'));
    expect(deadlineAt({ ...window, closesAt: at('12:00'), extraMin: 15 })).toEqual(at('10:45'));
  });
});

describe('sections (TP-06)', () => {
  const t = (minutes: number) => new Date(Date.UTC(2026, 9, 24, 4, 30 + minutes));
  const end = t(60);
  const rules = [
    { id: 'apt', durationMin: 15, locked: true },
    { id: 'ds', durationMin: null, locked: false },
    { id: 'code', durationMin: null, locked: false },
  ];
  const visit = (sectionId: string, startedAt: Date, closedAt: Date | null = null) => ({
    sectionId,
    startedAt,
    closedAt,
  });

  it('closes a timed section at its own time, never after the attempt', () => {
    expect(sectionDeadline(rules[0], visit('apt', t(0)), end)).toEqual(t(15));
    expect(sectionDeadline(rules[0], visit('apt', t(50)), end)).toEqual(end);
    expect(sectionOpen(rules[0], visit('apt', t(0)), t(14), end)).toBe(true);
    expect(sectionOpen(rules[0], visit('apt', t(0)), t(15), end)).toBe(false);
    expect(sectionOpen(rules[1], undefined, t(1), end)).toBe(false);
  });

  it.each([
    ['not opened yet', 0, undefined, t(1), { state: 'unvisited', closesAt: null }],
    ['open, with its own time', 0, visit('apt', t(0)), t(14), { state: 'open', closesAt: t(15) }],
    ['its time is up', 0, visit('apt', t(0)), t(15), { state: 'closed', closesAt: t(15) }],
    ['open for as long as the test', 1, visit('ds', t(0)), t(14), { state: 'open', closesAt: null }],
    ['left for good', 1, visit('ds', t(0), t(5)), t(6), { state: 'closed', closesAt: null }],
  ])('a section as its student sees it: %s', (_, rule, seen, now, expected) => {
    expect(sectionStanding(rules[rule], seen, now, end)).toEqual(expected);
  });

  it.each([
    ['opening the first section', [], null, 'apt', t(0), { ok: true, close: [] }],
    ['skipping past an unopened "no going back" section', [], null, 'ds', t(0), { ok: false, reason: 'gated' }],
    ['past it while it is open elsewhere', [visit('apt', t(0))], 'code', 'ds', t(1), { ok: false, reason: 'gated' }],
    ['leaving it closes it', [visit('apt', t(0))], 'apt', 'ds', t(5), { ok: true, close: ['apt'] }],
    [
      'back to it once closed',
      [visit('apt', t(0), t(5)), visit('ds', t(5))],
      'ds',
      'apt',
      t(6),
      { ok: false, reason: 'closed' },
    ],
    ['past it once its time ran out', [visit('apt', t(0))], 'apt', 'code', t(16), { ok: true, close: ['apt'] }],
    [
      'between open sections',
      [visit('apt', t(0), t(5)), visit('ds', t(5))],
      'ds',
      'code',
      t(6),
      { ok: true, close: [] },
    ],
    [
      'back to an open section',
      [visit('apt', t(0), t(5)), visit('ds', t(5)), visit('code', t(6))],
      'code',
      'ds',
      t(7),
      { ok: true, close: [] },
    ],
  ] as const)('%s', (_, visits, from, to, now, expected) => {
    expect(planSectionMove(rules, visits, from, to, now, end)).toEqual(expected);
  });
});

// M20 §10.5.
describe('stepWindow', () => {
  it('opens now and closes ten years later, to the minute', () => {
    expect(stepWindow(new Date('2027-01-01T00:00:00Z'))).toEqual({
      opensAt: new Date('2027-01-01T00:00:00Z'),
      closesAt: new Date('2037-01-01T00:00:00Z'),
    });
  });
});

// M20b §10.2: the test runs on 10 Jan, 10:00 to 13:00, one attempt; Riya has a chance on 12 Jan, 16:00 to 19:00.
describe('second chances (TST-06)', () => {
  const on = (day: number, time: string) => new Date(`2027-01-${day}T${time}:00+05:30`);
  const test = {
    opensAt: on(10, '10:00'),
    closesAt: on(10, '13:00'),
    lateUntil: null,
    chances: [
      { id: 'c1', userIds: ['riya'], groupIds: [], opensAt: on(12, '16:00'), closesAt: on(12, '19:00') },
      { id: 'c2', userIds: [], groupIds: ['g-evening'], opensAt: on(14, '16:00'), closesAt: on(14, '19:00') },
    ],
  };
  const riya = windowsFor(test, { id: 'riya', groupIds: [] });
  const other = windowsFor(test, { id: 'arjun', groupIds: ['g-morning'] });
  const none: { chanceId: string | null }[] = [];
  const took = [{ chanceId: null }];

  it('gives the test’s own window, then the chances that name the person or one of their groups', () => {
    expect(riya.map((w) => w.chanceId)).toEqual([null, 'c1']);
    expect(other.map((w) => w.chanceId)).toEqual([null]);
    expect(windowsFor(test, { id: 'meera', groupIds: ['g-evening'] }).map((w) => w.chanceId)).toEqual([null, 'c2']);
  });

  it.each([
    ['10 Jan 11:00', on(10, '11:00'), 'open until 13:00', 'used', 'open until 13:00'],
    ['11 Jan 09:00', on(11, '09:00'), 'opens 12 Jan 16:00', 'opens 12 Jan 16:00', 'closed'],
    ['12 Jan 17:00', on(12, '17:00'), 'open until 19:00', 'open until 19:00, attempt 2', 'closed'],
    ['13 Jan 09:00', on(13, '09:00'), 'closed', 'closed', 'closed'],
  ])('%s', (_, now, notTaken, taken, anyoneElse) => {
    const ist = (date: Date) =>
      date
        .toLocaleString('en-GB', {
          timeZone: 'Asia/Kolkata',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        .split(', ');
    const say = (s: ReturnType<typeof standing>) => {
      if (s.state === 'closed' || s.state === 'used') return s.state;
      if (s.state === 'upcoming') return `opens ${ist(s.window.opensAt).join(' ')}`;
      return `open until ${ist(s.window.closesAt)[1]}${s.attemptNo > 1 ? `, attempt ${s.attemptNo}` : ''}`;
    };
    expect(say(standing(riya, now, none, 1))).toBe(notTaken);
    expect(say(standing(riya, now, took, 1))).toBe(taken);
    expect(say(standing(other, now, none, 1))).toBe(anyoneElse);
  });

  it('gives someone who is in the test only through a chance that chance’s time alone', () => {
    const guest = windowsFor(test, { id: 'riya', groupIds: [] }, true);
    expect(guest.map((w) => w.chanceId)).toEqual(['c1']);
    expect(standing(guest, on(10, '11:00'), none, 1)).toMatchObject({ state: 'upcoming', window: { chanceId: 'c1' } });
    expect(standing(guest, on(12, '17:00'), none, 1)).toMatchObject({ state: 'open', attemptNo: 1 });
    expect(standing(guest, on(12, '17:00'), [{ chanceId: 'c1' }], 1).state).toBe('used');
    expect(standing(guest, on(13, '09:00'), none, 1).state).toBe('closed');
  });

  it('allows one attempt in a chance, and the test’s own number in its own window', () => {
    expect(standing(riya, on(12, '17:00'), [{ chanceId: null }, { chanceId: 'c1' }], 1).state).toBe('used');
    expect(standing(other, on(10, '11:00'), took, 2)).toMatchObject({ state: 'open', attemptNo: 2 });
    expect(standing(other, on(10, '11:00'), [...took, ...took], 2).state).toBe('used');
  });

  it('counts the time for late hand-ins as open', () => {
    const late = windowsFor({ ...test, lateUntil: on(10, '14:00') }, { id: 'arjun', groupIds: [] });
    expect(standing(late, on(10, '13:30'), none, 1).state).toBe('open');
    expect(standing(late, on(10, '14:00'), none, 1).state).toBe('closed');
  });

  it('lengthens each window by a person’s minutes, after the time for late hand-ins (M20c)', () => {
    const late = windowsFor({ ...test, lateUntil: on(10, '14:00') }, { id: 'riya', groupIds: [] });
    expect(lengthened(late, 20)).toEqual([
      { opensAt: on(10, '10:00'), closesAt: on(10, '14:20'), lateUntil: null, chanceId: null },
      { opensAt: on(12, '16:00'), closesAt: on(12, '19:20'), lateUntil: null, chanceId: 'c1' },
    ]);
    expect(lengthened(riya, 0)[0].closesAt).toEqual(on(10, '13:00'));
  });

  it('ends for the last time with the last chance and the longest extra time', () => {
    const one = { ...test, chances: [test.chances[0]] };
    expect(lastClose({ ...one, extraTime: [] })).toEqual(on(12, '19:00'));
    expect(lastClose({ ...one, extraTime: [{ minutes: 10 }, { minutes: 30 }] })).toEqual(on(12, '19:30'));
    expect(lastClose({ ...one, chances: [], lateUntil: on(10, '14:00'), extraTime: [] })).toEqual(on(10, '14:00'));
    expect(lastClose({ ...one, chances: [], extraTime: [] })).toEqual(on(10, '13:00'));
    // Everyone's minutes and the longest of one person (M20c).
    expect(lastClose({ ...one, minutes: 15, extraTime: [{ minutes: 10 }] })).toEqual(on(12, '19:25'));
  });

  it('ends when its teacher ended it, and a chance still to come as it was set (M20c)', () => {
    const endedAt = on(10, '11:40');
    const ended = { ...test, chances: [], closesAt: endedAt, endedAt, minutes: 15 };
    expect(lastClose(ended)).toEqual(endedAt);
    // The time had passed, and those with extra minutes were still writing.
    expect(lastClose({ ...ended, closesAt: on(10, '11:30') })).toEqual(endedAt);
    expect(lastClose({ ...ended, chances: [test.chances[0]] })).toEqual(on(12, '19:15'));
    // Opened again: its new time stands.
    expect(lastClose({ ...ended, closesAt: on(10, '15:00') })).toEqual(on(10, '15:15'));
    expect(endedIn(on(10, '15:00'), endedAt)).toBeNull();
    expect(endedIn(endedAt, endedAt)).toEqual(endedAt);
    expect(endedIn(endedAt, null)).toBeNull();
  });
});

// M20b §10.3.
describe('handInDelay', () => {
  it.each([
    ['65a1b2c3d4e5f60718290000', 0],
    ['65a1b2c3d4e5f60718294e20', 20_000],
    ['65a1b2c3d4e5f60718294e21', 0],
    ['65a1b2c3d4e5f6071829ffff', 5_532],
  ])('%s waits %d ms', (id, ms) => {
    expect(handInDelay(id)).toBe(ms);
  });
});
