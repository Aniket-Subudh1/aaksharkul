import { describe, expect, it } from 'vitest';
import {
  filledIn,
  lettersOf,
  linesOf,
  nextInLine,
  readDate,
  readLine,
  repeatsOf,
  valuesOf,
  type Row,
  type RowRule,
  type Values,
} from './rows';

const rowsOf = (...typed: Values[]): Row[] => typed.map((one, key) => ({ key, typed: one, taken: {} }));

describe('linesOf', () => {
  it('reads what a spreadsheet copies: a record a line, its values between tabs', () => {
    expect(linesOf('Civil Engineering\tCE\r\nMechanical Engineering\tME\r\n')).toEqual([
      ['Civil Engineering', 'CE'],
      ['Mechanical Engineering', 'ME'],
    ]);
  });
  it('keeps the place of a value that is missing, and of a line that is empty but at the end', () => {
    expect(linesOf('26CSE001\t\tasha@example.com\n26CSE002')).toEqual([
      ['26CSE001', '', 'asha@example.com'],
      ['26CSE002'],
    ]);
    expect(linesOf('26CSE001\n26CSE002\n\n26CSE004\n\n  \n')).toEqual([['26CSE001'], ['26CSE002'], [''], ['26CSE004']]);
    expect(linesOf('\n \t \n')).toEqual([]);
  });
  it('reads a cell with line breaks in it as one value', () => {
    expect(linesOf('"Computer Science\nand Engineering"\tCSE\r\nCivil\tCE')).toEqual([
      ['Computer Science and Engineering', 'CSE'],
      ['Civil', 'CE'],
    ]);
    expect(linesOf('"A\r\nB"\t"C\nD"')).toEqual([['A B', 'C D']]);
    expect(linesOf('"The ""new""\nschool"')).toEqual([['The "new" school']]);
    // Quote marks that a person wrote.
    expect(linesOf('"Honours" Physics\t"Core"\n"Open')).toEqual([['"Honours" Physics', '"Core"'], ['"Open']]);
  });
  it('leaves a comma in a name alone', () => {
    expect(linesOf('Rao, Asha')).toEqual([['Rao, Asha']]);
  });
});

describe('readDate', () => {
  it.each([
    ['15-07-2026', '2026-07-15'],
    ['5/1/2027', '2027-01-05'],
    ['2026-07-15', '2026-07-15'],
    ['29-02-2028', '2028-02-29'],
  ])('reads %s', (typed, day) => expect(readDate(typed)).toBe(day));
  it.each(['31-02-2026', '15 July', '15-07-26', '2026-7-15', ''])('does not read "%s"', (typed) =>
    expect(readDate(typed)).toBeNull(),
  );
});

describe('lettersOf', () => {
  it.each([
    ['Computer Science and Engineering', 'CSE'],
    ['Science and Humanities', 'SH'],
    ['B.Tech. Computer Science and Engineering', 'BTCSE'],
    ['Master of Business Administration', 'MBA'],
    ['MBA Finance', 'MBAF'],
    ['CSE (AI & ML)', 'CSEAIML'],
    ['MCA', 'MCA'],
    ['Mathematics', 'MAT'],
  ])('shortens %s to %s', (name, code) => expect(lettersOf(name, 20)).toBe(code));
  it('is no longer than a code may be, and gives nothing where it reads no letters', () => {
    expect(lettersOf('Artificial Intelligence and Data Science', 3)).toBe('AID');
    expect(lettersOf('संगणक विज्ञान', 10)).toBe('');
    expect(lettersOf('', 10)).toBe('');
  });
});

describe('nextInLine', () => {
  it.each([
    ['26CSE009', '26CSE010'],
    ['26CSE099', '26CSE100'],
    ['999', '1000'],
    ['2026-A-07', '2026-A-08'],
    ['20260000000000000001', '20260000000000000002'],
  ])('comes after %s: %s', (one, next) => expect(nextInLine(one)).toBe(next));
  it('has nothing to count on in one without a number at its end', () => {
    expect(nextInLine('RAVI')).toBe('');
    expect(nextInLine('')).toBe('');
  });
});

const STUDENT: RowRule[] = [
  { key: 'rollNo', follows: 'next', once: true },
  { key: 'name' },
  { key: 'email', once: true },
];
const DEPARTMENT: RowRule[] = [
  { key: 'name' },
  { key: 'code', letters: 'name', once: true, max: 10 },
  {
    key: 'school',
    follows: 'same',
    none: 'No school',
    options: [{ value: 's1', label: 'SE · School of Engineering' }],
  },
];

describe('readLine', () => {
  it('empties the box of an empty cell, but for one that follows the row above or another box', () => {
    expect(readLine(['', 'Meera Iyer', '', 'more than there are boxes'], STUDENT)).toEqual({
      rollNo: '',
      name: 'Meera Iyer',
      email: '',
    });
    expect(readLine(['Physics', '', ''], DEPARTMENT)).toEqual({ name: 'Physics' });
  });
  it('finds an option by its name or a part of it, and keeps a name that is none of them', () => {
    const school = (text: string) => readLine([text], DEPARTMENT.slice(2)).school;
    expect(['se', 'School of Engineering', 'SE · School of Engineering'].map(school)).toEqual(['s1', 's1', 's1']);
    expect([school('No school'), school('Engg')]).toEqual(['', 'Engg']);
    const byCode = { key: 'school', options: [{ value: 's1', label: 'SE', detail: 'School of Engineering' }] };
    expect(readLine(['school of engineering'], [byCode])).toEqual({ school: 's1' });
  });
  it('reads a day, and nothing that is not one', () => {
    const boxes = [{ key: 'on', kind: 'date' }];
    expect([readLine(['1/6/2026'], boxes), readLine(['June'], boxes)]).toEqual([{ on: '2026-06-01' }, { on: '' }]);
  });
});

describe('valuesOf', () => {
  it('writes a code from the name until a row above has it', () => {
    const rows = rowsOf(
      { name: 'Civil Engineering' },
      { name: 'Chemical Engineering' },
      { name: 'Physics', code: 'PH' },
    );
    expect(valuesOf(rows, DEPARTMENT).map((row) => row.code)).toEqual(['CE', '', 'PH']);
  });
  it('takes a name from the first day, until someone writes another or the day is not finished', () => {
    const boxes: RowRule[] = [
      {
        key: 'name',
        once: true,
        start: 'Even semester 2027',
        from: { box: 'on', as: (day) => (day >= '2000' ? `Term of ${day.slice(0, 4)}` : '') },
      },
      { key: 'on' },
    ];
    const names = (...typed: Values[]) => valuesOf(rowsOf(...typed), boxes).map((row) => row.name);
    // What a list starts with stands in one row, as no two may hold it.
    expect(names({}, {})).toEqual(['Even semester 2027', '']);
    expect(names({ on: '2026-06-01' }, { on: '2027-01-05' })).toEqual(['Term of 2026', 'Term of 2027']);
    expect(names({ on: '0202-06-01' })).toEqual(['Even semester 2027']);
    expect(names({ on: '2026-06-01', name: 'Monsoon' }, { on: '2026-06-01', name: '' })).toEqual(['Monsoon', '']);
  });
});

describe('filledIn', () => {
  const above = rowsOf({ rollNo: '26CSE001', name: 'Asha Rao' });
  const row: Row = { key: 1, typed: {}, taken: {} };
  const shown = (one: Row) => valuesOf([...above, one], STUDENT)[1].rollNo;
  it('takes the next number when a row is begun, and lets go of it when the row is emptied again', () => {
    const begun = filledIn(row, above, { name: 'Ravi' }, STUDENT);
    expect(shown(begun)).toBe('26CSE002');
    const emptied = filledIn(begun, above, { name: '' }, STUDENT);
    expect(shown(emptied)).toBe('');
    expect(shown(filledIn(emptied, above, { name: 'Ravi' }, STUDENT))).toBe('26CSE002');
  });
  it('lets an empty pasted cell win over the next number and over what stood there', () => {
    const line = readLine(['', 'Meera Iyer', 'meera@example.com'], STUDENT);
    expect(shown(filledIn(row, above, line, STUDENT))).toBe('');
    const before: Row = { key: 1, typed: { rollNo: '26CSE009', name: 'Ravi' }, taken: {} };
    expect(filledIn(before, above, line, STUDENT).typed).toEqual({
      rollNo: '',
      name: 'Meera Iyer',
      email: 'meera@example.com',
    });
  });
  it('takes over what the row above has', () => {
    const [first, second] = rowsOf({ name: 'Physics', school: 's1' }, {});
    expect(filledIn(second, [first], { name: 'Chemistry' }, DEPARTMENT).taken).toEqual({ name: '', school: 's1' });
  });
});

describe('repeatsOf', () => {
  const repeats = (rows: Row[], boxes: RowRule[]) => [...repeatsOf(rows, valuesOf(rows, boxes), boxes)];
  it('names each box that holds what a row above holds, whatever its capitals', () => {
    const rows = rowsOf(
      { rollNo: '26CSE001' },
      { rollNo: '26cse001 ' },
      { rollNo: '26CSE002' },
      { rollNo: '26CSE001' },
    );
    expect(repeats(rows, STUDENT)).toEqual(['rollNo_1', 'rollNo_3']);
    // The first one gone, the third still repeats the second.
    expect(repeats(rows.slice(1), STUDENT)).toEqual(['rollNo_3']);
  });
  it('follows a code to its name, and leaves out empty boxes and rows that send nothing', () => {
    const rows = rowsOf({ name: 'Civil Engineering' }, { name: 'Physics', code: 'CE' }, { name: ' ', code: '' });
    expect(repeats(rows, DEPARTMENT)).toEqual(['code_1']);
    expect(repeats(rowsOf({ name: 'Botany' }, ...rows.slice(1).map((row) => row.typed)), DEPARTMENT)).toEqual([]);
    const unsent: RowRule[] = [{ key: 'name', once: true, start: 'Even semester 2027' }, { key: 'on' }];
    expect(repeats(rowsOf({}, { name: 'Even semester 2027' }), unsent)).toEqual([]);
  });
});
