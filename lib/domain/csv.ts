import Papa from 'papaparse';
import type { Credits } from '@/lib/domain/catalog';
import type { CourseProgress } from '@/lib/domain/completion';
import type { External } from '@/lib/domain/grades';
import { roundHalfUp } from '@/lib/domain/round';
import { istDayKey } from '@/lib/domain/time';
import { BANK_CSV_COLUMNS, BANK_LIMITS, BankCsvRow } from '@/lib/schemas/bank';
import {
  COMPONENT_WORD,
  COMPONENTS,
  EndSemCsvRow,
  EXAM_CSV_COLUMNS,
  EXAM_LIMITS,
  type Component,
} from '@/lib/schemas/exams';
import { EnrollmentCsvRow } from '@/lib/schemas/structure';
import { MemberCsvRow, PersonCsvRow } from '@/lib/schemas/workspace';

// `row` is the number a spreadsheet shows beside the row, so the header is row 1; 0 means the file as a whole.

// M21 (STO-10): a run's file for the bank, one row a payout: who is paid, where, how much (rupees, to the paisa),
// and the reference its statement will show. A name a spreadsheet would read as a formula is escaped. The columns
// are ours until the company's bank gives its own.
export const BANK_FILE_COLUMNS = [
  'Beneficiary name',
  'Account number',
  'IFSC',
  'Amount',
  'Reference',
  'E-mail',
] as const;
export type BankFileRow = {
  holder: string;
  number: string;
  ifsc: string;
  amount: string;
  reference: string;
  email: string;
};
export function buildBankFile(rows: readonly BankFileRow[]): string {
  return Papa.unparse(
    {
      fields: [...BANK_FILE_COLUMNS],
      data: rows.map((r) => [r.holder, r.number, r.ifsc, r.amount, r.reference, r.email]),
    },
    { escapeFormulae: true },
  );
}
export type CsvError = { row: number; message: string };
export type CsvResult<T> = { ok: true; rows: T[] } | { ok: false; errors: CsvError[] };

export const MAX_CSV_ROWS = 5000;

// `titles` are the columns' names as the file has them, `columns` their letters and digits alone: "Roll No." is rollno.
type Records = {
  titles: string[];
  columns: string[];
  records: { row: number; record: Record<string, string> }[];
};

// Empty rows are left out, wherever they are, but counted, as the spreadsheet counts them.
function readCsv(
  text: string,
  maxRows = MAX_CSV_ROWS,
): { ok: true; data: Records } | { ok: false; errors: CsvError[] } {
  const wrong = (row: number, message: string) => ({ ok: false as const, errors: [{ row, message }] });
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { delimiter: ',' });
  const open = parsed.errors.at(0);
  if (open) return wrong((open.row ?? -1) + 1, 'The quotation marks in this row do not pair up.');
  const [header, ...rows] = parsed.data.flatMap((cells, at) =>
    cells.some((one) => one.trim()) ? [{ row: at + 1, cells }] : [],
  );
  if (rows.length === 0) return wrong(0, 'The file has no data rows.');
  if (rows.length > maxRows) {
    return wrong(0, `The file has more than ${maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`);
  }
  const columns = header.cells.map((title) => title.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const long = rows.filter(({ cells }) => cells.slice(columns.length).some((one) => one.trim()));
  if (long.length > 0) {
    return {
      ok: false,
      errors: long.map(({ row }) => ({ row, message: 'This row has more cells than there are columns.' })),
    };
  }
  const records = rows.map(({ row, cells }) => ({
    row,
    // Of two columns with one name the first is read.
    record: Object.fromEntries(columns.map((column, i): [string, string] => [column, cells[i] ?? '']).reverse()),
  }));
  return { ok: true, data: { titles: header.cells.map((title) => title.trim()), columns, records } };
}

const missingColumns = (columns: string[], required: readonly string[]): CsvError[] =>
  required.filter((c) => !columns.includes(c)).map((c) => ({ row: 0, message: `Missing column "${c}".` }));

const cell = (record: Record<string, string>, column: string) => (record[column] ?? '').trim();

// A value that must be unique inside the file; later rows are the ones reported.
function claim(seen: Map<string, number>, value: string, row: number, what: string): CsvError | null {
  const first = seen.get(value);
  if (first !== undefined) return { row, message: `${what} "${value}" already appears in row ${first}.` };
  seen.set(value, row);
  return null;
}

export type MemberImportRow = PersonCsvRow & { row: number };
// The rows that can be read and what is wrong with the others, so that one try names everything to put right. `unread`:
// columns of the file that mean nothing here, which the person is told.
export type MembersCsv = { rows: MemberImportRow[]; errors: CsvError[]; unread: string[] };

// The people file's columns, with other names a college's spreadsheet has for them.
const MEMBER_COLUMNS = { email: 'email', emailid: 'email', name: 'name', role: 'role' } as const;
const PERSON_COLUMNS = {
  ...MEMBER_COLUMNS,
  rollno: 'rollNo',
  rollnumber: 'rollNo',
  programme: 'programme',
  program: 'programme',
  batch: 'batch',
  section: 'section',
  apaar: 'apaarId',
  apaarid: 'apaarId',
  employeeid: 'employeeId',
  department: 'department',
} as const;
// Each is one person's here, so a file names it once.
const ONE_PERSON = [
  ['email', 'The e-mail'],
  ['rollNo', 'Roll number'],
  ['employeeId', 'Employee id'],
  ['apaarId', 'APAAR id'],
] as const;

// M19 T8 (J2 step 4): `email`, and `name` and `role` when given (Student when empty). M24 (UNI-01): where the workspace
// has the academic structure, a roll number does in place of an e-mail, and a row may say where someone belongs. Pure:
// `matchPeople` reads the names against what is here, and an Individual workspace passes its smaller limit.
export function parseMembersCsv(
  text: string,
  { maxRows = MAX_CSV_ROWS, structure = false }: { maxRows?: number; structure?: boolean } = {},
): MembersCsv {
  const read = readCsv(text, maxRows);
  if (!read.ok) return { rows: [], errors: read.errors, unread: [] };
  const { columns, titles, records } = read.data;
  const fields = new Map<string, string>(Object.entries(structure ? PERSON_COLUMNS : MEMBER_COLUMNS));
  const columnOf = new Map<string, string>();
  for (const column of columns) {
    const field = fields.get(column);
    if (field && !columnOf.has(field)) columnOf.set(field, column);
  }
  const used = new Set([...columnOf.values()].map((column) => columns.indexOf(column)));
  if (!columnOf.has('email') && !columnOf.has('rollNo')) {
    const message = structure ? 'Missing column "Roll number" or "E-mail".' : 'Missing column "email".';
    return { rows: [], errors: [{ row: 0, message }], unread: [] };
  }

  const errors: CsvError[] = [];
  const rows: MemberImportRow[] = [];
  const seen = { email: new Map(), rollNo: new Map(), employeeId: new Map(), apaarId: new Map() };
  records.forEach(({ row, record }) => {
    const cells = Object.fromEntries(
      [...new Set(fields.values())].map((field) => {
        const column = columnOf.get(field);
        return [field, column === undefined ? '' : cell(record, column)];
      }),
    );
    const parsed = (structure ? PersonCsvRow : MemberCsvRow).safeParse(cells);
    if (!parsed.success) {
      errors.push({ row, message: [...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ') });
      return;
    }
    const data: PersonCsvRow = parsed.data;
    const twice = ONE_PERSON.flatMap(([field, what]) => {
      const value = data[field];
      return value ? (claim(seen[field], value, row, what) ?? []) : [];
    });
    if (twice.length > 0) errors.push({ row, message: twice.map((one) => one.message).join(' ') });
    else rows.push({ ...data, row });
  });
  return { rows, errors, unread: titles.filter((_, i) => columns[i] && !used.has(i)) };
}

export type EnrollmentRow = EnrollmentCsvRow & { row: number };

// The action matches roll numbers to students. Their column has either name the people file takes for it, so one list
// does for both.
export function parseEnrollmentCsv(text: string): CsvResult<EnrollmentRow> {
  const read = readCsv(text);
  if (!read.ok) return read;
  const { columns, records } = read.data;
  const rollNo = columns.find((column) => column === 'rollno' || column === 'rollnumber');
  const missing = missingColumns(columns, ['action']);
  if (rollNo === undefined) {
    return { ok: false, errors: [{ row: 0, message: 'Missing column "Roll number".' }, ...missing] };
  }
  if (missing.length > 0) return { ok: false, errors: missing };

  const errors: CsvError[] = [];
  const rows: EnrollmentRow[] = [];
  const rollNos = new Map<string, number>();
  records.forEach(({ row, record }) => {
    const parsed = EnrollmentCsvRow.safeParse({
      rollNo: cell(record, rollNo),
      action: cell(record, 'action').toLowerCase(),
    });
    if (!parsed.success) {
      errors.push({ row, message: [...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ') });
      return;
    }
    const clash = claim(rollNos, parsed.data.rollNo.toUpperCase(), row, 'Roll number');
    if (clash) errors.push(clash);
    else rows.push({ ...parsed.data, row });
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

export type BankRow = BankCsvRow & { row: number };

// (M04b, TP-05): questions for a bank. Every row is checked before any is saved; CO codes are matched by the
// action, against the course's outcomes.
export function parseBankCsv(text: string): CsvResult<BankRow> {
  const read = readCsv(text);
  if (!read.ok) return read;
  const { columns, records } = read.data;
  const missing = missingColumns(columns, BANK_CSV_COLUMNS);
  if (missing.length > 0) return { ok: false, errors: missing };
  if (records.length > BANK_LIMITS.csvRows) {
    return { ok: false, errors: [{ row: 0, message: `Import at most ${BANK_LIMITS.csvRows} questions at a time.` }] };
  }
  const errors: CsvError[] = [];
  const rows: BankRow[] = [];
  records.forEach(({ row, record }) => {
    const parsed = BankCsvRow.safeParse({
      type: cell(record, 'type'),
      question: cell(record, 'question'),
      options: cell(record, 'options'),
      answer: cell(record, 'answer'),
      marks: cell(record, 'marks'),
      negative: cell(record, 'negative') || undefined,
      difficulty: cell(record, 'difficulty').toLowerCase(),
      topic: cell(record, 'topic'),
      bloom: cell(record, 'bloom'),
      cos: cell(record, 'cos'),
    });
    if (!parsed.success) {
      errors.push({ row, message: [...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ') });
      return;
    }
    rows.push({ ...parsed.data, row });
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

export type EndSemRow = EndSemCsvRow & { row: number };

// (M08 decision 1): the export with its external columns filled in by the exam section. Only the values are
// checked here; the action finds each row's enrolment and checks it against that course (`checkEndSemRow`).
export function parseEndSemCsv(text: string): CsvResult<EndSemRow> {
  const read = readCsv(text, EXAM_LIMITS.endSemRows);
  if (!read.ok) return read;
  const { columns, records } = read.data;
  const missing = missingColumns(columns, [
    'rollno',
    'coursecode',
    'termcode',
    'theoryexternal',
    'practiceexternal',
    'projectexternal',
  ]);
  if (missing.length > 0) return { ok: false, errors: missing };

  const errors: CsvError[] = [];
  const rows: EndSemRow[] = [];
  const keys = new Map<string, number>();
  records.forEach(({ row, record }) => {
    const parsed = EndSemCsvRow.safeParse({
      rollNo: cell(record, 'rollno'),
      courseCode: cell(record, 'coursecode'),
      termCode: cell(record, 'termcode'),
      theory: cell(record, 'theoryexternal'),
      practice: cell(record, 'practiceexternal'),
      project: cell(record, 'projectexternal'),
    });
    if (!parsed.success) {
      errors.push({ row, message: [...new Set(parsed.error.issues.map((issue) => issue.message))].join(' ') });
      return;
    }
    const { rollNo, courseCode, termCode } = parsed.data;
    const key = `${rollNo.toUpperCase()}|${courseCode}|${termCode}`;
    const first = keys.get(key);
    if (first !== undefined)
      errors.push({ row, message: `${rollNo} in ${courseCode} already appears in row ${first}.` });
    else {
      keys.set(key, row);
      rows.push({ ...parsed.data, row });
    }
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

// One row against its course: a mark (or AB) for each exam the course has, within what its paper is marked out of, and
// nothing for a component it lacks or one without an exam (a maximum of 0). Whoever may not sit the exam (`barred`) may
// be left blank.
export function checkEndSemRow(
  row: EndSemRow,
  course: { code: string; credits: Credits; maxima: Record<Component, number>; barred: boolean },
): { ok: true; externals: External[] } | { ok: false; message: string } {
  const problems: string[] = [];
  const externals: External[] = [];
  for (const component of COMPONENTS) {
    const value = row[component];
    const column = `${component}external`;
    const max = course.maxima[component];
    if (course.credits[component] === 0 || max === 0) {
      const lacks = `${COMPONENT_WORD[component]} ${max === 0 ? 'exam' : 'part'}`;
      if (value !== null) problems.push(`${column} has a mark, but ${course.code} has no ${lacks}.`);
      continue;
    }
    if (value === null) {
      if (!course.barred) problems.push(`${column} is empty: give the mark, or AB.`);
    } else if (value === 'AB') externals.push({ component, marks: null, max, absent: true });
    else if (value > max) problems.push(`${column} ${value} is more than ${max}.`);
    else externals.push({ component, marks: value, max, absent: false });
  }
  return problems.length > 0 ? { ok: false, message: problems.join(' ') } : { ok: true, externals };
}

export type InternalMarksRow = {
  rollNo: string;
  name: string;
  courseCode: string;
  termCode: string;
  internals: Partial<Record<Component, number | null>>;
};

// The file for the exam section, the same header for every course. Internal marks at 2 dp, blank where the
// course has no such component or the mark is missing; the external columns are left for the exam section. A cell
// that a spreadsheet would read as a formula (a name starting with =) is escaped.
export function buildInternalMarksCsv(rows: readonly InternalMarksRow[]): string {
  const mark = (value: number | null | undefined) =>
    value === null || value === undefined ? '' : roundHalfUp(value, 2);
  return Papa.unparse(
    {
      fields: [...EXAM_CSV_COLUMNS],
      data: rows.map((r) => [
        r.rollNo,
        r.name,
        r.courseCode,
        r.termCode,
        mark(r.internals.theory),
        mark(r.internals.practice),
        mark(r.internals.project),
        '',
        '',
        '',
      ]),
    },
    { escapeFormulae: true },
  );
}

export type CourseProgressRow = {
  name: string;
  email: string | null;
  rollNo: string | null;
  status: 'active' | 'dropped';
  joinedAt: Date;
  progress: Pick<CourseProgress, 'done' | 'total' | 'pct'>;
  completedAt: Date | null;
  lastActiveAt: Date | null;
};

// M20 (SMP-09): a course's students and how far each has got, in the order given. Dates are IST days, blank when there is
// none; the roll number only where the workspace has the academic structure. A cell a spreadsheet would run as a
// formula is escaped. M23: a long file is made in parts, and only the first has the line of names.
export function buildCourseProgressCsv(
  rows: readonly CourseProgressRow[],
  { rollNo, header = true }: { rollNo: boolean; header?: boolean },
): string {
  const day = (date: Date | null) => (date ? istDayKey(date) : '');
  return Papa.unparse(
    {
      fields: [
        'name',
        'email',
        ...(rollNo ? ['rollno'] : []),
        'status',
        'joined_on',
        'steps_done',
        'steps_total',
        'progress_pct',
        'completed_on',
        'last_active',
      ],
      data: rows.map((r) => [
        r.name,
        r.email ?? '',
        ...(rollNo ? [r.rollNo ?? ''] : []),
        r.status,
        day(r.joinedAt),
        r.progress.done,
        r.progress.total,
        r.progress.pct,
        day(r.completedAt),
        day(r.lastActiveAt),
      ]),
    },
    { escapeFormulae: true, header },
  );
}

// "Row 12: …" lines for the standard `Field`; at most `max` rows are listed (the file-level message has no row).
export function formatCsvErrors(errors: readonly CsvError[], max = 200): string[] {
  const lines = errors.slice(0, max).map((e) => (e.row === 0 ? e.message : `Row ${e.row}: ${e.message}`));
  if (errors.length > max) lines.push(`…and ${errors.length - max} more rows with errors.`);
  return lines;
}
