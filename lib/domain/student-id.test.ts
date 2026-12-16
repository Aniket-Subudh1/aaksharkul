import { describe, expect, it } from 'vitest';
import { cleanLoginId, contactOf, loginIdAt } from './student-id';

// M19 §10.5.
describe('cleanLoginId', () => {
  it.each([
    ['s001', 'S001'],
    [' 21 cs 045 ', '21CS045'],
    ['21/CSE/045', '21/CSE/045'],
    ['ab', 'AB'],
    ['A'.repeat(30), 'A'.repeat(30)],
  ])('%s → %s', (typed, id) => {
    expect(cleanLoginId(typed)).toBe(id);
  });

  it.each([['-S1'], ['S1-'], ['S'], ['S_1'], ['A'.repeat(31)], [''], ['  ']])('%s → null', (typed) => {
    expect(cleanLoginId(typed)).toBeNull();
  });
});

describe('loginIdAt', () => {
  it.each([
    [1, 'S001'],
    [42, 'S042'],
    [999, 'S999'],
    [1000, 'S1000'],
  ])('%i → %s', (n, id) => {
    expect(loginIdAt(n)).toBe(id);
  });

  it('gives an ID cleanLoginId keeps as it is', () => {
    for (const n of [1, 999, 1000, 123456]) expect(cleanLoginId(loginIdAt(n))).toBe(loginIdAt(n));
  });
});

describe('contactOf', () => {
  it('is the e-mail, else the ID', () => {
    expect(contactOf({ email: 'meera@example.com', loginId: 'S001' })).toBe('meera@example.com');
    expect(contactOf({ email: null, loginId: 'S001' })).toBe('ID S001');
    expect(contactOf({})).toBe('');
  });
});
