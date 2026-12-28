import { describe, expect, it } from 'vitest';
import { MODULE_KEYS } from '@/lib/schemas/modules';
import { enrolmentLimit, joinState, runPhase, WHOLE_CLASS_MODULES } from './runs';

describe('runPhase', () => {
  it.each([
    ['2027-01-05', '2027-06-30', '2027-01-04', 'soon'],
    ['2027-01-05', '2027-06-30', '2027-01-05', 'running'],
    ['2027-01-05', '2027-06-30', '2027-06-30', 'running'],
    ['2027-01-05', '2027-06-30', '2027-07-01', 'ended'],
    ['2027-01-05', null, '2030-01-01', 'running'],
    // A course from before batches has no days.
    [null, null, '2030-01-01', 'running'],
    [null, '2027-06-30', '2027-07-01', 'ended'],
    // A batch of one day.
    ['2027-01-05', '2027-01-05', '2027-01-05', 'running'],
  ] as const)('from %s to %s, on %s: %s', (startsOn, endsOn, today, phase) => {
    expect(runPhase(startsOn, endsOn, today)).toBe(phase);
  });
});

describe('joinState', () => {
  it.each([
    ['running', 4000, 50_000, 'open'],
    ['soon', 0, 50_000, 'open'],
    ['ended', 10, 50_000, 'ended'],
    ['running', 49_999, 50_000, 'open'],
    ['running', 50_000, 50_000, 'full'],
    ['running', 1000, 1000, 'full'],
    // Ended says more than full.
    ['ended', 1000, 1000, 'ended'],
  ] as const)('%s with %i of %i: %s', (phase, enrolled, limit, state) => {
    expect(joinState(phase, enrolled, limit)).toBe(state);
  });
});

describe('enrolmentLimit', () => {
  it('is 50,000 with no module that reads a whole class', () => {
    expect(enrolmentLimit(['core', 'courses', 'batches'])).toBe(50_000);
    const others = MODULE_KEYS.filter((key) => !WHOLE_CLASS_MODULES.some((whole) => whole === key));
    expect(enrolmentLimit(others)).toBe(50_000);
  });
  it.each(['structure', 'evaluation', 'outcomes', 'projects', 'engagement', 'live'] as const)('is 1,000 with %s', (key) => {
    expect(enrolmentLimit(['core', 'courses', key])).toBe(1000);
  });
});
