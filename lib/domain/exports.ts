import Papa from 'papaparse';
import { attendancePct, shortOfAttendance } from '@/lib/domain/attendance';
import type { OutcomeValue } from '@/lib/domain/attainment';
import { roundHalfUp } from '@/lib/domain/round';
import { sanitizeFileName } from '@/lib/domain/uploads';
import { EXPORTS, type ExportFormat, type ExportKind, type ExportParams } from '@/lib/schemas/exports';

// UNI-07: what stands in the files a university takes out. A number stays a number, at two decimals; what is not known
// is left empty.

export type Cell = string | number | null;
// `personal`: the national id, there only for whoever may see it.
export type Column<Row> = { name: string; width: number; of: (row: Row) => Cell; personal?: true };

export type Table = { columns: readonly { name: string; width: number }[]; data: Cell[][] };
export const tableOf = <Row>(columns: readonly Column<Row>[], rows: readonly Row[], personal: boolean): Table => {
  const shown = columns.filter((column) => personal || !column.personal);
  return { columns: shown, data: rows.map((row) => shown.map(({ of }) => of(row))) };
};

// As a spreadsheet opens it: the mark in front says that the text is UTF-8, without which a dash or an Odia name comes out
// as other signs, and a cell that would run as a formula is escaped.
export const csvOf = ({ columns, data }: Table): string =>
  `\uFEFF${Papa.unparse({ fields: columns.map(({ name }) => name), data }, { escapeFormulae: true })}`;

const two = (value: number | null) => (value === null ? null : roundHalfUp(value, 2));
const yesNo = (value: boolean) => (value ? 'yes' : 'no');

export type StudentCells = { rollNo: string | null; name: string; apaarId: string | null };
const STUDENT: readonly Column<StudentCells>[] = [
  { name: 'Roll no.', width: 16, of: (row) => row.rollNo },
  { name: 'Name', width: 28, of: (row) => row.name },
  { name: 'APAAR id', width: 16, of: (row) => row.apaarId, personal: true },
];

export type ClassCells = { courseCode: string | null; course: string; term: string; section: string | null };
const COURSE: readonly Column<Pick<ClassCells, 'courseCode' | 'course'>>[] = [
  { name: 'Course code', width: 14, of: (row) => row.courseCode },
  { name: 'Course', width: 32, of: (row) => row.course },
];
const CLASS: readonly Column<ClassCells>[] = [
  ...COURSE,
  { name: 'Term', width: 14, of: (row) => row.term },
  { name: 'Section', width: 10, of: (row) => row.section },
];

const LEVELS: readonly Column<Pick<OutcomeValue, 'direct' | 'indirect' | 'overall' | 'directOnly'>>[] = [
  { name: 'Direct', width: 10, of: (row) => two(row.direct) },
  { name: 'Indirect', width: 10, of: (row) => two(row.indirect) },
  { name: 'Overall', width: 10, of: (row) => two(row.overall) },
  { name: 'Direct only', width: 12, of: (row) => (row.overall === null ? null : yesNo(row.directOnly)) },
];

type OutcomeCells = { programme: string; kind: string; code: string; name: string; statement: string };
export const OUTCOMES: readonly Column<OutcomeCells>[] = [
  { name: 'Programme', width: 14, of: (row) => row.programme },
  { name: 'Kind', width: 8, of: (row) => row.kind },
  { name: 'Code', width: 8, of: (row) => row.code },
  { name: 'Name', width: 32, of: (row) => row.name },
  { name: 'Statement', width: 80, of: (row) => row.statement },
];

type MapCells = Pick<ClassCells, 'courseCode' | 'course'> & {
  programme: string;
  co: string;
  statement: string;
  outcome: string;
  level: number;
};
export const CO_MAP: readonly Column<MapCells>[] = [
  { name: 'Programme', width: 14, of: (row) => row.programme },
  ...COURSE,
  { name: 'Course outcome', width: 16, of: (row) => row.co },
  { name: 'What it says', width: 60, of: (row) => row.statement },
  { name: 'Programme outcome', width: 20, of: (row) => row.outcome },
  { name: 'Level', width: 8, of: (row) => row.level },
];

type BatchCells = { programme: string; batch: string; term: string };
const BATCH: readonly Column<BatchCells>[] = [
  { name: 'Programme', width: 14, of: (row) => row.programme },
  { name: 'Batch', width: 20, of: (row) => row.batch },
  { name: 'Term', width: 14, of: (row) => row.term },
];
export const PROGRAMME_ATTAINMENT: readonly Column<BatchCells & OutcomeValue & { name: string }>[] = [
  ...BATCH,
  { name: 'Outcome', width: 10, of: (row) => row.code },
  { name: 'Name', width: 32, of: (row) => row.name },
  ...LEVELS,
];
export const COURSE_ATTAINMENT: readonly Column<
  BatchCells & OutcomeValue & Pick<ClassCells, 'courseCode' | 'course'> & { sections: number }
>[] = [
  ...BATCH,
  ...COURSE,
  { name: 'Classes', width: 9, of: (row) => row.sections },
  { name: 'Outcome', width: 10, of: (row) => row.code },
  ...LEVELS,
];

type CoCells = ClassCells & {
  co: string;
  statement: string;
  // How many of the students asked about it in tests and assignments reached the target; null when nobody was asked.
  internal: { assessed: number; attained: number; pct: number; level: number } | null;
  examLevel: number | null;
  direct: number | null;
  answers: number | null;
  indirect: number | null;
};
export const CO_ATTAINMENT: readonly Column<CoCells>[] = [
  ...CLASS,
  { name: 'Course outcome', width: 16, of: (row) => row.co },
  { name: 'What it says', width: 60, of: (row) => row.statement },
  { name: 'Students assessed', width: 18, of: (row) => row.internal?.assessed ?? null },
  { name: 'Reached the target', width: 18, of: (row) => row.internal?.attained ?? null },
  { name: 'Reached %', width: 12, of: (row) => two(row.internal?.pct ?? null) },
  { name: 'Level of the tests', width: 18, of: (row) => row.internal?.level ?? null },
  { name: 'Level of the exam', width: 17, of: (row) => row.examLevel },
  { name: 'Direct', width: 10, of: (row) => two(row.direct) },
  { name: 'Survey answers', width: 15, of: (row) => row.answers },
  { name: 'Indirect', width: 10, of: (row) => two(row.indirect) },
];

type MarkCells = StudentCells & ClassCells & { component: string; marks: number | null; max: number };
export const INTERNAL_MARKS: readonly Column<MarkCells & { pct: number | null; complete: boolean; locked: boolean }>[] =
  [
    ...STUDENT,
    ...CLASS,
    { name: 'Kind of teaching', width: 16, of: (row) => row.component },
    { name: 'Internal marks', width: 15, of: (row) => two(row.marks) },
    { name: 'Out of', width: 8, of: (row) => row.max },
    { name: 'Internal % of the course', width: 23, of: (row) => two(row.pct) },
    { name: 'Complete', width: 10, of: (row) => yesNo(row.complete) },
    { name: 'Locked', width: 8, of: (row) => yesNo(row.locked) },
  ];
export const MARK_PARTS: readonly Column<MarkCells & { part: string }>[] = [
  ...STUDENT.filter((column) => !column.personal),
  ...CLASS,
  { name: 'Kind of teaching', width: 16, of: (row) => row.component },
  { name: 'Part', width: 28, of: (row) => row.part },
  { name: 'Marks', width: 8, of: (row) => two(row.marks) },
  { name: 'Out of', width: 8, of: (row) => row.max },
];

type AttendanceCells = StudentCells & ClassCells & { held: number; attended: number; minPct: number | null };
export const ATTENDANCE: readonly Column<AttendanceCells>[] = [
  ...STUDENT,
  ...CLASS,
  { name: 'Classes held', width: 13, of: (row) => row.held },
  { name: 'Attended', width: 10, of: (row) => row.attended },
  { name: 'Attendance %', width: 14, of: (row) => attendancePct(row.attended, row.held) },
  {
    name: 'Below the minimum',
    width: 18,
    of: ({ attended, held, minPct }) =>
      minPct === null || held === 0 ? null : yesNo(shortOfAttendance(attended, held, minPct)),
  },
];

type GradeCells = StudentCells &
  BatchCells &
  Pick<ClassCells, 'courseCode' | 'course'> & {
    credits: number;
    pct: number;
    grade: string;
    gradePoint: number;
    sgpa: number | null;
    publishedOn: string | null;
  };
export const GRADES: readonly Column<GradeCells>[] = [
  ...STUDENT,
  ...BATCH,
  ...COURSE,
  { name: 'Credits', width: 8, of: (row) => row.credits },
  { name: 'Marks %', width: 9, of: (row) => two(row.pct) },
  { name: 'Grade', width: 8, of: (row) => row.grade },
  { name: 'Grade point', width: 12, of: (row) => row.gradePoint },
  { name: 'SGPA', width: 8, of: (row) => two(row.sgpa) },
  { name: 'Published on', width: 13, of: (row) => row.publishedOn },
];

// "BTCSE 2026–30" and "2026-ODD" give "Internal marks - BTCSE 2026-30 - 2026-ODD.xlsx".
export const exportName = (kind: ExportKind, labels: readonly string[], format: ExportFormat): string =>
  sanitizeFileName(`${[EXPORTS[kind].name, ...labels].join(' - ').replaceAll('–', '-')}.${format}`);

// The screen a file was asked for on, with its window open again.
export function exportPage(kind: ExportKind, { programId, intakeId, termId, offeringId }: ExportParams): string {
  if (EXPORTS[kind].of === 'programme') return `/structure/programmes/${programId}?tab=outcomes&new=export`;
  if (offeringId) return `/courses/${offeringId}/${kind === 'attainmentCos' ? 'outcomes' : 'marks'}?new=export`;
  if (kind === 'examExchange') return `/exams/${intakeId}?term=${termId}&step=send`;
  if (kind === 'attainmentProgramme' || kind === 'attainmentCourses' || kind === 'attainmentCos') {
    return `/reports/attainment?program=${programId}&batch=${intakeId}${termId ? `&term=${termId}` : ''}&new=export`;
  }
  return `/exams/${intakeId}?term=${termId}&new=export`;
}
