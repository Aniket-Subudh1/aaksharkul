import { describe, expect, it } from 'vitest';
import { cleanLoginId, contactOf, loginIdAt, maskApaar, parseIdLines } from './student-id';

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

describe('parseIdLines (J2 step 5)', () => {
  it('reads a name, an ID of their own with a comma or a tab, and passes over empty lines', () => {
    expect(parseIdLines('Meera Das\n\n 21 cs 045 ,  Ravi   Kumar \r\nR-7\tAsha Rao, Jr.\n')).toEqual({
      rows: [{ name: 'Meera Das' }, { name: 'Ravi Kumar', ownId: '21CS045' }, { name: 'Asha Rao, Jr.', ownId: 'R-7' }],
    });
  });

  it.each([
    ['  \n ', 'Type at least one name.'],
    [Array.from({ length: 201 }, (_, i) => `P ${i}`).join('\n'), 'Add up to 200 at a time.'],
    ['Meera\n\n21CS045,', 'Line 3: there is no name.'],
    ['Kumar, Ravi', 'Line 1: put the ID first, then the name: 21CS045, Ravi Kumar.'],
    ['21_CS, Ravi', "Line 1: '21_CS' cannot be an ID. Use 2 to 30 letters, digits, / . or -."],
    ['A1, Ravi\nB2, Asha\na1, Meera', 'Line 3: A1 is on line 1 too.'],
    ['N'.repeat(121), 'Line 1: the name is longer than 120 characters.'],
  ])('names the first line that is wrong: %j', (text, error) => {
    expect(parseIdLines(text)).toEqual({ error });
  });
});

describe('maskApaar (M24, UNI-06)', () => {
  it('leaves the last four digits', () => {
    expect(maskApaar('123456789012')).toBe('•••• •••• 9012');
  });
});
