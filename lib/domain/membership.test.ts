import { describe, expect, it } from 'vitest';
import { accessOf, endOfDay, holdsSentence, invitationsWait, lastDayOf, needsHeir } from './membership';

const none = { runs: 0, courses: 0, tests: 0, questions: 0, meetings: 0 };

describe('a membership’s last day (WSP-16)', () => {
  const endsAt = endOfDay('2026-12-31');

  it('runs to midnight in India, whatever the server’s zone', () => {
    expect(endsAt.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(lastDayOf(endsAt)).toBe('2026-12-31');
  });

  it.each([
    ['active', undefined, '2030-01-01T00:00:00Z', 'active'],
    ['active', null, '2030-01-01T00:00:00Z', 'active'],
    ['active', endsAt, '2026-12-31T18:29:59Z', 'active'],
    ['active', endsAt, '2026-12-31T18:30:00Z', 'ended'],
    ['suspended', undefined, '2026-12-31T00:00:00Z', 'suspended'],
    ['suspended', endsAt, '2027-06-01T00:00:00Z', 'suspended'],
  ])('%s until %s, at %s: %s', (status, until, now, access) => {
    expect(accessOf({ status, endsAt: until }, new Date(now))).toBe(access);
  });
});

describe('what someone who leaves has (WSP-15)', () => {
  it.each([
    [
      { runs: 3, courses: 0, tests: 5, questions: 120, meetings: 2 },
      'Ravi teaches or helps in 3 courses, has 5 tests and 120 questions, and hosts 2 meetings to come.',
    ],
    [{ ...none, runs: 1 }, 'Ravi teaches or helps in 1 course.'],
    [{ ...none, courses: 2, questions: 1 }, 'Ravi looks after 2 courses in the catalogue and has 1 question.'],
    [{ ...none, questions: 1200 }, 'Ravi has 1,200 questions.'],
    [none, 'Ravi has nothing to hand over.'],
  ])('%j', (holds, sentence) => {
    expect(holdsSentence('Ravi', holds)).toBe(sentence);
  });

  it('needs someone to take over, for good or only while suspended', () => {
    expect(needsHeir(none, 'removed')).toBe(false);
    expect(needsHeir({ ...none, meetings: 1 }, 'removed')).toBe(true);
    expect(needsHeir({ ...none, meetings: 1 }, 'suspended')).toBe(true);
    expect(needsHeir({ ...none, questions: 4, courses: 1 }, 'removed')).toBe(true);
    expect(needsHeir({ ...none, questions: 4, courses: 1 }, 'suspended')).toBe(false);
  });
});

describe('invitations that come back (M26, LCH-09)', () => {
  it('waits past 5 in 100, once 40 were sent', () => {
    expect(invitationsWait({ sent: 39, bounced: 39 })).toBe(false);
    expect(invitationsWait({ sent: 40, bounced: 2 })).toBe(false);
    expect(invitationsWait({ sent: 40, bounced: 3 })).toBe(true);
    expect(invitationsWait({ sent: 1_000, bounced: 50 })).toBe(false);
    expect(invitationsWait({ sent: 1_000, bounced: 51 })).toBe(true);
    expect(invitationsWait({ sent: 0, bounced: 0 })).toBe(false);
  });
});
