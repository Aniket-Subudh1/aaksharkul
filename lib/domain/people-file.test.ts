import { describe, expect, it } from 'vitest';
import type { MemberImportRow } from './csv';
import { matchPeople, mayBeCalled, type PersonHere, type Places } from './people-file';

const places: Places = {
  departments: [{ id: 'd-cse', code: 'CSE' }],
  programs: [
    { id: 'p-cse', code: 'BTCSE' },
    { id: 'p-ece', code: 'BTECE' },
  ],
  intakes: [
    { id: 'cse-26', programId: 'p-cse', name: 'BTCSE 2026–30', startYear: 2026, sections: ['A', 'B'] },
    { id: 'cse-25', programId: 'p-cse', name: 'BTCSE 2025–29', startYear: 2025, sections: ['A'] },
    { id: 'ece-26', programId: 'p-ece', name: 'BTECE 2026–30', startYear: 2026, sections: [] },
  ],
};
const asha: PersonHere = {
  userId: 'u-asha',
  name: 'Asha Rao',
  email: 'asha@example.test',
  rollNo: '26CS001',
  programId: 'p-cse',
  intakeId: 'cse-26',
  section: 'B',
};
// Without an e-mail, added by hand with an ID.
const ravi: PersonHere = { userId: 'u-ravi', name: 'Ravi Kumar', loginId: '26CS002' };
const meera: PersonHere = { userId: 'u-meera', name: 'Meera Das', email: 'meera@example.test', employeeId: 'E7' };

const row = (over: Partial<MemberImportRow> & { student?: boolean }) => ({
  row: 1,
  name: '',
  role: '',
  student: true,
  ...over,
});
const match = (rows: ReturnType<typeof row>[], here: PersonHere[] = [asha, ravi, meera]) =>
  matchPeople(rows, here, places);
const problem = (over: Parameters<typeof row>[0], here?: PersonHere[]) => match([row(over)], here).errors[0]?.message;

describe('matchPeople (M24, UNI-01)', () => {
  it('finds a new student a place by the programme and the year, and without an e-mail an ID', () => {
    const { adding, errors } = match([
      row({ email: 'new@example.test', rollNo: '26CS010', programme: 'BTCSE', batch: '2026', section: 'A' }),
      row({ row: 2, name: 'Sita Devi', rollNo: '26 CS/011', programme: 'BTCSE', batch: '2026', section: 'B' }),
    ]);
    expect(errors).toEqual([]);
    expect(adding.map(({ details, loginId }) => ({ details, loginId }))).toEqual([
      { details: { rollNo: '26CS010', programId: 'p-cse', intakeId: 'cse-26', section: 'A' }, loginId: null },
      { details: { rollNo: '26 CS/011', programId: 'p-cse', intakeId: 'cse-26', section: 'B' }, loginId: '26CS/011' },
    ]);
  });

  it.each([
    ['2026', 'cse-26'],
    ['2025-29', 'cse-25'],
    ['BTCSE 2026-30', 'cse-26'],
    ['btcse  2026–30', 'cse-26'],
  ])('reads the batch %s', (batch, intakeId) => {
    const { adding } = match([row({ email: 'new@example.test', programme: 'BTCSE', batch })]);
    expect(adding[0].details).toMatchObject({ programId: 'p-cse', intakeId });
  });

  it('knows the programme from the batch’s name alone', () => {
    const { adding } = match([row({ email: 'new@example.test', batch: 'BTECE 2026-30' })]);
    expect(adding[0].details).toEqual({ programId: 'p-ece', intakeId: 'ece-26' });
  });

  it('changes only what differs of someone here, and leaves what the row does not say', () => {
    const { adding, met } = match([
      row({ email: 'asha@example.test', rollNo: '26CS001', apaarId: '123456789012', section: 'A' }),
      row({ row: 2, email: 'meera@example.test', employeeId: 'E7' }),
    ]);
    expect(adding).toEqual([]);
    expect(met.map(({ row, person, details }) => [row.row, person, details])).toEqual([
      [1, asha, { apaarId: '123456789012', section: 'A' }],
      [2, meera, {}],
    ]);
  });

  it('finds someone here by the roll number, or by an ID that is one when the name agrees', () => {
    const { met } = match([
      row({ rollNo: '26CS001', section: 'A' }),
      row({ row: 2, name: 'RAVI  KUMAR', rollNo: '26CS002', programme: 'BTCSE', batch: '2026' }),
    ]);
    expect(met.map(({ person, details }) => [person.userId, details])).toEqual([
      ['u-asha', { section: 'A' }],
      ['u-ravi', { rollNo: '26CS002', programId: 'p-cse', intakeId: 'cse-26' }],
    ]);
    // An ID we drew may be the roll number of someone else.
    expect(problem({ name: 'Rohan Sahu', rollNo: '26CS002' })).toBe(
      "Roll number 26CS002 is already Ravi Kumar's, who is here without an e-mail.",
    );
  });

  it('moves someone to another batch, and out of a section where the new one has none', () => {
    const { met } = match([row({ email: 'asha@example.test', programme: 'BTECE', batch: '2026' })]);
    expect(met[0].details).toEqual({ programId: 'p-ece', intakeId: 'ece-26', section: null });
  });

  it('takes nobody for someone else whose e-mail or roll number was written', () => {
    const { errors, met } = match([
      row({ name: 'Ravi Das', email: 'asha@example.test', section: 'A' }),
      row({ row: 2, name: 'Asha', email: 'meera@example.test' }),
    ]);
    expect(met).toEqual([]);
    expect(errors).toEqual([
      { row: 1, at: 'name', message: "This e-mail is already Asha Rao's. Write their name, or another e-mail." },
      { row: 2, at: 'name', message: "This e-mail is already Meera Das's. Write their name, or another e-mail." },
    ]);
    // A neighbour in the list with the same surname.
    expect(match([row({ name: 'Priya Rao', rollNo: '26CS001', section: 'A' })]).errors).toEqual([
      {
        row: 1,
        at: 'rollNo',
        message: "Roll number 26CS001 is already Asha Rao's. Write their name, or another number.",
      },
    ]);
    expect(match([row({ name: 'Asha Kumari Rao', rollNo: '26CS001', section: 'A' })]).met).toHaveLength(1);
  });

  it.each([
    [
      { email: 'x@example.test', programme: 'BTME', batch: '2026' },
      'There is no programme BTME. Add it under Programmes first.',
    ],
    [
      { email: 'x@example.test', programme: 'BTCSE', batch: '2027' },
      'Batch 2027 of BTCSE does not exist. Add it under Batches first.',
    ],
    [
      { email: 'x@example.test', programme: 'BTECE', batch: 'BTCSE 2026-30' },
      'Batch BTCSE 2026-30 of BTECE does not exist. Add it under Batches first.',
    ],
    [{ email: 'x@example.test', batch: '2026' }, 'Give the programme of batch 2026.'],
    [{ email: 'x@example.test', section: 'A' }, 'Give the batch of section A.'],
    [
      { email: 'x@example.test', programme: 'BTCSE', batch: '2026', section: 'D' },
      'BTCSE 2026–30 has no section D. Add it to the batch first.',
    ],
    [{ email: 'asha@example.test', programme: 'BTECE' }, 'Give the batch too: Asha Rao is in BTCSE 2026–30.'],
    [{ email: 'asha@example.test', batch: 'BTCSE 2025-29' }, 'Give the section too: BTCSE 2025–29 has no section B.'],
    [{ email: 'x@example.test', department: 'ME' }, 'There is no department ME. Add it under Departments first.'],
    [
      { email: 'x@example.test', rollNo: '26CS001' },
      "Roll number 26CS001 is already Asha Rao's, who is here with another e-mail.",
    ],
    [{ email: 'asha@example.test', employeeId: 'E7' }, "Employee id E7 is already Meera Das's."],
    [{ name: 'Tara', rollNo: '26CS020', student: false }, 'Give an e-mail: only a student signs in with an ID.'],
    [{ rollNo: '26CS020' }, 'Give a name.'],
    [
      { name: 'Tara', rollNo: '26_CS_020' },
      '26_CS_020 cannot be an ID to sign in with. Use letters, digits, / . or -.',
    ],
  ])('refuses %o', (over, message) => {
    expect(problem(over)).toBe(message);
  });

  it('says everything that is wrong with a row, and names every wrong row', () => {
    const { errors, adding } = match([
      row({ email: 'x@example.test', programme: 'BTME', batch: '2026', department: 'ME' }),
      row({ row: 2, email: 'y@example.test' }),
      row({ row: 3, rollNo: '26CS030' }),
    ]);
    expect(errors).toEqual([
      {
        row: 1,
        at: 'batch',
        message:
          'There is no programme BTME. Add it under Programmes first. There is no department ME. Add it under Departments first.',
      },
      { row: 3, at: 'name', message: 'Give a name.' },
    ]);
    expect(adding.map((one) => one.row)).toEqual([2]);
  });

  it('refuses one person in two rows: by their e-mail and their roll number, or with one ID', () => {
    const twice = match([row({ email: 'asha@example.test' }), row({ row: 2, rollNo: '26CS001' })]);
    expect(twice.errors).toEqual([{ row: 2, at: 'rollNo', message: 'Asha Rao is in row 1 too.' }]);
    const oneId = match([row({ name: 'Tara', rollNo: '26 CS 040' }), row({ row: 2, name: 'Uma', rollNo: '26CS040' })]);
    expect(oneId.errors).toEqual([{ row: 2, at: 'rollNo', message: 'The ID 26CS040 is in row 1 too.' }]);
    // Rows written on the page are not told apart by the numbers they are sent with.
    const written = [row({ email: 'asha@example.test' }), row({ row: 2, rollNo: '26CS001' })];
    expect(matchPeople(written, [asha], places, () => 'on a row above already').errors).toEqual([
      { row: 2, at: 'rollNo', message: 'Asha Rao is on a row above already.' },
    ]);
  });

  it('changes nothing of someone whose records went to another account', () => {
    const moved = { ...asha, movedTo: 'a***@example.org' };
    expect(problem({ email: 'asha@example.test', section: 'A' }, [moved])).toBe(
      'Asha Rao was moved to a***@example.org.',
    );
    expect(match([row({ email: 'asha@example.test' })], [moved]).met[0].details).toEqual({});
  });
});

describe('mayBeCalled (M24, UNI-01)', () => {
  // Beside their e-mail, and beside their roll number.
  it.each([
    ['Asha', 'Asha Rao', true, true],
    ['RAO, asha', 'Asha Rao', true, true],
    ['Asha Kumari Rao', 'Asha Rao', true, true],
    ['Priya Rao', 'Asha Rao', true, false],
    ['Ravi Kumar', 'Asha Rao', false, false],
    ['Ash', 'Asha Rao', false, false],
    ['आशा राव', 'आशा', true, true],
    ['आशा राव', 'रवि कुमार', false, false],
    // Invited by e-mail alone, they have not said their name yet.
    ['Asha Rao', 'ar.2026', true, true],
    ['...', '---', false, false],
  ])('%s for %s: %s, %s', (written, name, byEmail, byNumber) => {
    const person = { name, email: 'ar.2026@example.test' };
    expect(mayBeCalled(person, written, 'email')).toBe(byEmail);
    expect(mayBeCalled(person, written, 'rollNo')).toBe(byNumber);
  });
});
