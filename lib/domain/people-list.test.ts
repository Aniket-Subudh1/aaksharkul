import { describe, expect, it } from 'vitest';
import { isAddress, readPeopleSheet, splitPeople } from './people-list';

// M20 T16 (SMP-05).
describe('splitPeople', () => {
  it.each([
    ['one address', ' Riya.Patel@Example.com ', ['riya.patel@example.com']],
    ['a column of a spreadsheet', 'a@x.com\r\nb@x.com\r\n', ['a@x.com', 'b@x.com']],
    [
      'commas, semicolons and spaces',
      'a@x.com, b@x.com; c@x.com d@x.com',
      ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com'],
    ],
    [
      'an e-mail’s To line',
      '"Rao, Kiran" <kiran@x.com>, Riya Patel <riya@x.com>; asha@x.com',
      ['kiran@x.com', 'riya@x.com', 'asha@x.com'],
    ],
    ['a repeat', 'a@x.com A@X.com', ['a@x.com']],
    ['an ID, with its spaces', 's 014, 2501cse004', ['S014', '2501CSE004']],
    ['an address cut short', 'arjun@gmail', ['arjun@gmail']],
    ['a name beside it, and a full stop after', 'Riya Patel riya@x.com. S014', ['riya@x.com', 'S014']],
    ['nothing', ' , ;\n', []],
  ])('%s', (_, typed, people) => {
    expect(splitPeople(typed)).toEqual(people);
  });
});

describe('isAddress', () => {
  it.each([
    ['riya.patel@example.com', true],
    ['arjun@gmail', false],
    ['priya@', false],
    ['S014', false],
  ])('%s: %s', (typed, right) => {
    expect(isAddress(typed)).toBe(right);
  });
});

describe('readPeopleSheet', () => {
  const read = (rows: unknown[][]) => readPeopleSheet(rows, 1000);

  it('reads the column headed E-mail and names the rows to fix as the spreadsheet numbers them', () => {
    expect(
      read([
        ['Name', 'E-mail'],
        ['Riya', 'riya@x.com'],
        ['Priya', 'priya@'],
        [null, null],
        ['Kiran', null],
        ['Asha', ' ASHA@x.com '],
      ]),
    ).toEqual({
      people: ['riya@x.com', 'asha@x.com'],
      problems: ['Row 3: “priya@” is not a full e-mail address.', 'Row 4 is empty.', 'Row 5 has no e-mail address.'],
      // One a row of the spreadsheet, so a row refused later is named as it numbers them.
      lines: ['', 'riya@x.com', '', '', '', 'asha@x.com'],
    });
  });

  it('takes the column with addresses where there is no heading', () => {
    expect(
      read([
        ['Riya', 'riya@x.com'],
        ['Kiran', 'kiran@x.com'],
      ]),
    ).toEqual({
      people: ['riya@x.com', 'kiran@x.com'],
      problems: [],
      lines: ['riya@x.com', 'kiran@x.com'],
    });
  });

  it('reads IDs, numbers among them, and counts a repeat once', () => {
    expect(read([['Roll number'], [250114], ['2501cse004'], ['2501CSE004']])).toEqual({
      people: ['250114', '2501CSE004'],
      problems: [],
      lines: ['', '250114', '2501CSE004', '2501CSE004'],
    });
  });

  it('refuses two people in a row, an empty file, a heading alone and too many rows', () => {
    expect(read([['E-mail'], ['a@x.com, b@x.com']]).problems).toEqual([
      'Row 2 has more than one person. Give each a row.',
    ]);
    expect(read([]).problems).toEqual(['The file is empty.']);
    expect(read([['E-mail'], [null]]).problems).toEqual(['The file has no rows under its heading.']);
    expect(readPeopleSheet([['E-mail'], ['a@x.com'], ['b@x.com'], ['c@x.com']], 2)).toEqual({
      people: [],
      problems: ['The file has more than 2 rows. Split it in two.'],
      lines: [],
    });
  });
});
