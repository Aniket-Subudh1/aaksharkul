import type { CsvError, MemberImportRow } from '@/lib/domain/csv';
import { cleanLoginId } from '@/lib/domain/student-id';

// M24 (UNI-01): what each row of a people file means in the workspace it is dropped in: someone new, someone here whose
// details change, or nothing to do; and everything that is wrong with it. Pure: the action reads who and what is here,
// and writes what this answers.

// What a workspace with the academic structure keeps about a person.
const DETAILS = ['rollNo', 'employeeId', 'apaarId', 'departmentId', 'programId', 'intakeId', 'section'] as const;
type Detail = (typeof DETAILS)[number];
export type PersonDetails = { [K in Detail]?: string | null };

// Every one of them as text, whatever it is stored as; null where there is none.
export const detailsOf = (from: { [K in Detail]?: unknown }): PersonDetails =>
  Object.fromEntries(DETAILS.map((detail) => [detail, from[detail] ? String(from[detail]) : null]));

// Of what is told, what differs from what is held; a detail that is not told is left as it is.
export function differing(held: PersonDetails, told: PersonDetails): PersonDetails {
  return Object.fromEntries(
    DETAILS.flatMap((detail) =>
      told[detail] === undefined || told[detail] === (held[detail] ?? null) ? [] : [[detail, told[detail]]],
    ),
  );
}

export type PersonHere = PersonDetails & {
  userId: string;
  name: string;
  email?: string | null;
  loginId?: string | null;
  // The address their records went to, half hidden (M19 §8.11).
  movedTo?: string | null;
};
export type Places = {
  departments: readonly { id: string; code: string }[];
  programs: readonly { id: string; code: string }[];
  intakes: readonly { id: string; programId: string; name: string; startYear: number; sections: readonly string[] }[];
};
// `student`: whether the role the row gives is Student.
type Row = MemberImportRow & { student: boolean };
// What is wrong with a row, and the first fact of it to put right.
export type PersonError = CsvError & { at: Exclude<keyof MemberImportRow, 'row'> };

const plain = (text: string) => text.toUpperCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

// Whether a name written beside someone's e-mail or roll number can be theirs. Beside an e-mail, which is theirs alone,
// one word of it is enough. A wrong number is a neighbour's, who may share a surname, so there every word of one name is
// in the other. Someone invited by e-mail alone goes by what comes before its @ until they say their name: any will do.
export function mayBeCalled(
  { name, email }: Pick<PersonHere, 'name' | 'email'>,
  written: string,
  beside: 'email' | 'rollNo',
): boolean {
  if (name === email?.split('@')[0]) return true;
  const [theirs, told] = [name, written].map((text) => new Set(plain(text).match(/[\p{L}\p{M}\p{N}]+/gu)));
  const shared = [...told].filter((word) => theirs.has(word)).length;
  return shared > 0 && (beside === 'email' || shared === Math.min(theirs.size, told.size));
}

// Where the row says someone belongs. A batch is written by its year, or by its name as every list shows it; an empty
// cell leaves what the person has, and a move that would leave a section the new batch lacks asks for one.
function placeIn(row: Row, person: PersonHere | undefined, { programs, intakes }: Places): PersonDetails | string {
  if (!row.programme && !row.batch && !row.section) return {};
  const program = programs.find((one) => one.code === row.programme);
  if (row.programme && !program) return `There is no programme ${row.programme}. Add it under Programmes first.`;
  const held = intakes.find((one) => one.id === person?.intakeId);
  let intake = held;
  if (row.batch) {
    const year = /^(\d{4})(?:-\d{2,4})?$/.exec(plain(row.batch))?.[1];
    const among = program?.id ?? (year ? person?.programId : null);
    if (year && !among) return `Give the programme of batch ${row.batch}.`;
    const ofProgram = among ? intakes.filter((one) => one.programId === among) : intakes;
    intake = ofProgram.find((one) =>
      year ? one.startYear === Number(year) : plain(one.name) === plain(row.batch ?? ''),
    );
    if (!intake) {
      return `Batch ${row.batch}${row.programme ? ` of ${row.programme}` : ''} does not exist. Add it under Batches first.`;
    }
  } else if (program && held && held.programId !== program.id) {
    return `Give the batch too: ${person?.name} is in ${held.name}.`;
  }
  if (row.section && !intake) return `Give the batch of section ${row.section}.`;
  const section = row.section ?? person?.section ?? null;
  if (intake && section && !intake.sections.includes(section)) {
    if (row.section) return `${intake.name} has no section ${section}. Add it to the batch first.`;
    if (intake.sections.length > 0) return `Give the section too: ${intake.name} has no section ${section}.`;
  }
  return {
    programId: intake?.programId ?? program?.id,
    ...(intake && { intakeId: intake.id, section: intake.sections.length > 0 ? section : null }),
  };
}

export function matchPeople<R extends Row, P extends PersonHere>(
  rows: readonly R[],
  here: readonly P[],
  places: Places,
  // Where someone is named already: in a file, the row's number.
  above = (row: number) => `in row ${row} too`,
) {
  const by = (key: 'email' | 'loginId' | 'rollNo' | 'employeeId' | 'apaarId') =>
    new Map(here.flatMap((person) => (person[key] ? [[person[key], person] as const] : [])));
  const holders = {
    email: by('email'),
    loginId: by('loginId'),
    rollNo: by('rollNo'),
    employeeId: by('employeeId'),
    apaarId: by('apaarId'),
  };
  const errors: PersonError[] = [];
  const adding: (R & { details: PersonDetails; loginId: string | null })[] = [];
  // Those who are here, with what their row changes of them: nothing, where it says what is there.
  const met: { row: R; person: P; details: PersonDetails }[] = [];
  // Whom a row has named already, by their account or by the ID they will sign in with.
  const named = new Map<string, number>();

  for (const row of rows) {
    const problems: Omit<PersonError, 'row'>[] = [];
    const known = row.email ? ('email' as const) : ('rollNo' as const);
    const loginId = cleanLoginId(row.rollNo ?? '');
    const byRoll = holders.rollNo.get(row.rollNo ?? '');
    // Someone added by hand with their roll number as their ID, if the name says so too: an ID we drew may be another's
    // roll number.
    const byId = byRoll ? undefined : holders.loginId.get(loginId ?? '');
    const sameOne = byId && !byId.rollNo && plain(byId.name) === plain(row.name) ? byId : undefined;
    const person = row.email ? holders.email.get(row.email) : (byRoll ?? sameOne);

    const others = [
      { at: 'rollNo' as const, what: `Roll number ${row.rollNo}`, holder: byRoll ?? byId },
      {
        at: 'employeeId' as const,
        what: `Employee id ${row.employeeId}`,
        holder: holders.employeeId.get(row.employeeId ?? ''),
      },
      { at: 'apaarId' as const, what: 'This APAAR id', holder: holders.apaarId.get(row.apaarId ?? '') },
    ];
    for (const { at, what, holder } of others) {
      if (!holder || holder === person) continue;
      const how = person ? '' : `, who is here ${holder.email ? 'with another e-mail' : 'without an e-mail'}`;
      problems.push({ at, message: `${what} is already ${holder.name}'s${how}.` });
    }
    // One typed wrong is somebody else's, and the row would be written on them.
    if (person && row.name && !mayBeCalled(person, row.name, known)) {
      const message = row.email
        ? `This e-mail is already ${person.name}'s. Write their name, or another e-mail.`
        : `Roll number ${row.rollNo} is already ${person.name}'s. Write their name, or another number.`;
      problems.push({ at: row.email ? 'name' : 'rollNo', message });
    }
    if (!person && !row.email) {
      if (!row.student) problems.push({ at: 'email', message: 'Give an e-mail: only a student signs in with an ID.' });
      else if (!row.name) problems.push({ at: 'name', message: 'Give a name.' });
      else if (!loginId) {
        const message = `${row.rollNo} cannot be an ID to sign in with. Use letters, digits, / . or -.`;
        problems.push({ at: 'rollNo', message });
      }
    }
    const key = person?.userId ?? (row.email ? null : loginId);
    const before = key ? named.get(key) : undefined;
    if (before !== undefined) {
      problems.push({ at: known, message: `${person?.name ?? `The ID ${loginId}`} is ${above(before)}.` });
    } else if (key) named.set(key, row.row);

    const place = placeIn(row, person, places);
    if (typeof place === 'string') problems.push({ at: 'batch', message: place });
    const department = places.departments.find((one) => one.code === row.department);
    if (row.department && !department) {
      const message = `There is no department ${row.department}. Add it under Departments first.`;
      problems.push({ at: 'department', message });
    }

    const details = differing(person ?? {}, {
      rollNo: row.rollNo,
      employeeId: row.employeeId,
      apaarId: row.apaarId,
      departmentId: department?.id,
      ...(typeof place === 'string' ? {} : place),
    });
    const changes = Object.keys(details).length > 0;
    if (person?.movedTo && changes) {
      problems.push({ at: known, message: `${person.name} was moved to ${person.movedTo}.` });
    }

    const [first] = problems;
    if (first) errors.push({ row: row.row, at: first.at, message: problems.map((one) => one.message).join(' ') });
    else if (!person) adding.push({ ...row, details, loginId: row.email ? null : loginId });
    else met.push({ row, person, details });
  }
  return { errors, adding, met };
}
