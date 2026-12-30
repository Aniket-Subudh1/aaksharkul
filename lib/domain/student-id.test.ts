import { describe, expect, it } from 'vitest';
import { cleanLoginId, contactOf, eitherWay, holderOf, loginIdAt, maskApaar } from './student-id';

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

describe('holderOf', () => {
  const holders = new Map([
    ['21cs1', 'as typed'],
    ['21CS1', 'in capitals'],
    ['21CS2', 'the only one'],
  ]);

  it('is whoever has the number as it is written, else in capitals', () => {
    expect(['21cs1', '21CS1', '21cs2', '21CS2', '21CS3'].map((written) => holderOf(holders, written))).toEqual([
      'as typed',
      'in capitals',
      'the only one',
      'the only one',
      undefined,
    ]);
  });

  it('is looked for under each spelling, once', () => {
    expect(eitherWay(['21cs1', '21CS1', '21CS2'])).toEqual(['21cs1', '21CS1', '21CS2']);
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

describe('maskApaar (M24, UNI-06)', () => {
  it('leaves the last four digits', () => {
    expect(maskApaar('123456789012')).toBe('•••• •••• 9012');
  });
});
