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

const plain = (text: string) => text.toUpperCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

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
  const errors: CsvError[] = [];
  const adding: (R & { details: PersonDetails; loginId: string | null })[] = [];
  const changing: { row: number; person: P; details: PersonDetails }[] = [];
  // Whom a row has named already, by their account or by the ID they will sign in with.
  const named = new Map<string, number>();
  let same = 0;

  for (const row of rows) {
    const problems: string[] = [];
    const loginId = cleanLoginId(row.rollNo ?? '');
    const byRoll = holders.rollNo.get(row.rollNo ?? '');
    // Someone added by hand with their roll number as their ID, if the name says so too: an ID we drew may be another's
    // roll number.
    const byId = byRoll ? undefined : holders.loginId.get(loginId ?? '');
    const sameOne = byId && !byId.rollNo && plain(byId.name) === plain(row.name) ? byId : undefined;
    const person = row.email ? holders.email.get(row.email) : (byRoll ?? sameOne);

    const others = [
      { what: `Roll number ${row.rollNo}`, holder: byRoll ?? byId },
      { what: `Employee id ${row.employeeId}`, holder: holders.employeeId.get(row.employeeId ?? '') },
      { what: 'This APAAR id', holder: holders.apaarId.get(row.apaarId ?? '') },
    ];
    for (const { what, holder } of others) {
      if (!holder || holder === person) continue;
      const how = person ? '' : `, who is here ${holder.email ? 'with another e-mail' : 'without an e-mail'}`;
      problems.push(`${what} is already ${holder.name}'s${how}.`);
    }
    if (!person && !row.email) {
      if (!row.student) problems.push('Give an e-mail: only a student signs in with an ID.');
      else if (!row.name) problems.push('Give a name.');
      else if (!loginId) {
        problems.push(`${row.rollNo} cannot be an ID to sign in with. Use letters, digits, / . or -.`);
      }
    }
    const key = person?.userId ?? (row.email ? null : loginId);
    const before = key ? named.get(key) : undefined;
    if (before !== undefined) problems.push(`${person?.name ?? `The ID ${loginId}`} is in row ${before} too.`);
    else if (key) named.set(key, row.row);

    const place = placeIn(row, person, places);
    if (typeof place === 'string') problems.push(place);
    const department = places.departments.find((one) => one.code === row.department);
    if (row.department && !department) {
      problems.push(`There is no department ${row.department}. Add it under Departments first.`);
    }

    const details = differing(person ?? {}, {
      rollNo: row.rollNo,
      employeeId: row.employeeId,
      apaarId: row.apaarId,
      departmentId: department?.id,
      ...(typeof place === 'string' ? {} : place),
    });
    const changes = Object.keys(details).length > 0;
    if (person?.movedTo && changes) problems.push(`${person.name} was moved to ${person.movedTo}.`);

    if (problems.length > 0) errors.push({ row: row.row, message: problems.join(' ') });
    else if (!person) adding.push({ ...row, details, loginId: row.email ? null : loginId });
    else if (changes) changing.push({ row: row.row, person, details });
    else same += 1;
  }
  return { errors, adding, changing, same };
}
