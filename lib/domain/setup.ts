import Papa from 'papaparse';
import { normalizeCode, type Credits } from '@/lib/domain/catalog';
import { SectionNames, SETUP_LINES } from '@/lib/schemas/structure';

// M24 (§10.5): a university set up from the lists it already has, a record a line. Every wrong line is named at once;
// what depends on what is already here (is there such a department?) is for the action to say.

export type LineError = { line: number; message: string };
export type Lines<T> = { rows: (T & { line: number })[]; errors: LineError[] };
type Say = (problem: string) => void;

// A line's values: between tabs, as a spreadsheet copies them, or between commas, a value with a comma in it in quotes.
export function splitLine(line: string): string[] {
  const tabs = line.includes('\t');
  const { data } = Papa.parse<string[]>(tabs ? line : line.replace(/,\s+"/g, ',"'), { delimiter: tabs ? '\t' : ',' });
  const values = (data.at(0) ?? []).map((value) => value.trim());
  while (values.at(-1) === '') values.pop();
  return values;
}

// The names of the columns, copied along with them.
const HEADER = /^(code|(school|department|programme|program|course|term) ?code|programme|program)$/i;

function readLines<T>(
  text: string,
  most: number,
  [least, atMost]: readonly [number, number],
  read: (values: string[], say: Say) => T,
): Lines<T> {
  const found = text
    .split(/\r\n?|\n/)
    .flatMap((raw, i) => (raw.trim() === '' ? [] : [{ line: i + 1, values: splitLine(raw) }]));
  if (HEADER.test(found.at(0)?.values.at(0) ?? '')) found.shift();
  if (found.length === 0) return { rows: [], errors: [{ line: 0, message: 'Add at least one line.' }] };
  if (found.length > most) {
    return { rows: [], errors: [{ line: 0, message: `Add up to ${most.toLocaleString('en-IN')} lines at a time.` }] };
  }
  const out: Lines<T> = { rows: [], errors: [] };
  for (const { line, values } of found) {
    if (values.length < least || values.length > atMost) {
      const needs = least === atMost ? least : `${least}${atMost - least === 1 ? ' or ' : ' to '}${atMost}`;
      out.errors.push({
        line,
        message: `This line has ${values.length} ${values.length === 1 ? 'value' : 'values'}; it needs ${needs}. If a name has a comma, put it in quotes.`,
      });
      continue;
    }
    const problems: string[] = [];
    const row = read(values, (problem) => problems.push(problem));
    if (problems.length > 0) out.errors.push({ line, message: problems.join(' ') });
    else out.rows.push({ ...row, line });
  }
  return out;
}

// The same record on two lines: the later one is wrong.
function once<T>(lines: Lines<T>, keyOf: (row: T) => string): Lines<T> {
  const first = new Map<string, number>();
  const rows = lines.rows.filter((row) => {
    const key = keyOf(row);
    const at = first.get(key);
    if (at === undefined) first.set(key, row.line);
    else lines.errors.push({ line: row.line, message: `${key} is on line ${at} already.` });
    return at === undefined;
  });
  return { rows, errors: lines.errors };
}

function code(value: string | undefined, what: string, max: number, say: Say): string {
  if (!value) say(`Write the ${what}.`);
  else if (value.length > max || !/^[A-Za-z0-9_-]+$/.test(value)) {
    say(`Write the ${what} with letters, digits, - or _, ${max} at most.`);
  }
  return (value ?? '').toUpperCase();
}

function name(value: string | undefined, what: string, max: number, say: Say): string {
  if (!value) say(`Write the ${what}.`);
  else if (value.length > max) say(`Use at most ${max} characters for the ${what}.`);
  return value ?? '';
}

function whole(value: string | undefined, most: number, otherwise: string, say: Say): number {
  const number = /^\d{1,2}$/.test(value ?? '') ? Number(value) : 0;
  if (number < 1 || number > most) say(otherwise);
  return number;
}

// --- Departments: code, name, and the school's code and name if there are schools ---

export type DepartmentLine = { code: string; name: string; school: { code: string; name: string | null } | null };

export function readDepartments(text: string): Lines<DepartmentLine> {
  const schools = new Map<string, string>();
  return once(
    readLines(text, SETUP_LINES.departments, [2, 4], ([own, title, schoolCode, schoolName], say) => {
      const school = schoolCode ? code(schoolCode, "school's code", 10, say) : null;
      if (school && schoolName) {
        const before = schools.get(school);
        if (before === undefined) schools.set(school, name(schoolName, "school's name", 120, say));
        else if (before !== schoolName) say(`${school} is called ${before} on another line.`);
      } else if (schoolName) say("Write the school's code before its name.");
      return {
        code: code(own, 'code', 10, say),
        name: name(title, 'name', 120, say),
        school: school ? { code: school, name: schoolName || null } : null,
      };
    }),
    (row) => row.code,
  );
}

// --- Programmes: code, name, department, how many semesters ---

export type ProgrammeLine = { code: string; name: string; department: string; semesters: number };

export function readProgrammes(text: string): Lines<ProgrammeLine> {
  return once(
    readLines(text, SETUP_LINES.programmes, [4, 4], ([own, title, department, semesters], say) => ({
      code: code(own, 'code', 20, say),
      name: name(title, 'name', 160, say),
      department: code(department, "department's code", 10, say),
      semesters: whole(semesters, 12, 'Write how long it takes in semesters, from 1 to 12.', say),
    })),
    (row) => row.code,
  );
}

// --- Batches: programme, the year it starts, its sections ---

export type IntakeLine = { programme: string; startYear: number; sections: string[] };

// The year a batch starts: "2026", or "2026-30" as batches are often written.
function starts(value: string | undefined, say: Say): number {
  const year = Number(/^(\d{4})(\s*[-–]\s*(\d{2}|\d{4}))?$/.exec(value ?? '')?.[1] ?? 0);
  if (year < 1990 || year > 2100) say('Write the year the batch starts, like 2026.');
  return year;
}

export function readIntakes(text: string): Lines<IntakeLine> {
  return once(
    readLines(text, SETUP_LINES.intakes, [2, 22], ([programme, year, ...rest], say) => {
      const startYear = starts(year, say);
      const sections = SectionNames.safeParse(rest.join(' '));
      if (!sections.success) say(sections.error.issues[0].message);
      return { programme: code(programme, "programme's code", 20, say), startYear, sections: sections.data ?? [] };
    }),
    (row) => `${row.programme} ${row.startYear}`,
  );
}

// "BTCSE 2026–30": its programme, and the years it runs from and to.
export function intakeName(programme: string, startYear: number, semesters: number): string {
  return `${programme} ${startYear}–${String((startYear + Math.ceil(semesters / 2)) % 100).padStart(2, '0')}`;
}

// --- Terms: code, name, first day, last day ---

export type TermLine = { code: string; name: string; startsOn: string; endsOn: string };

// A day as India writes it (15-07-2026, 15/07/2026) or as computers do, as YYYY-MM-DD; null for anything else.
export function readDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const own = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text);
  if (!iso && !own) return null;
  const [year, month, day] = (iso ? iso.slice(1) : (own ?? []).slice(1).toReversed()).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function readTerms(text: string): Lines<TermLine> {
  return once(
    readLines(text, SETUP_LINES.terms, [4, 4], ([own, title, first, last], say) => {
      const [startsOn, endsOn] = [readDate(first), readDate(last)];
      if (!startsOn || !endsOn) say('Write its first and last day like 15-07-2026.');
      else if (startsOn >= endsOn) say('The first day comes before the last.');
      return {
        code: code(own, 'code', 20, say),
        name: name(title, 'name', 80, say),
        startsOn: startsOn ?? '',
        endsOn: endsOn ?? '',
      };
    }),
    (row) => row.code,
  );
}

// The academic year a day (YYYY-MM-DD) lies in, which turns in June: "2026-27".
export function academicYearOf(day: string): string {
  const [year, month] = day.split('-').map(Number);
  const start = month >= 6 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// The semester a batch is in during a term, from the term's first day: June to November begins an odd one, December to
// May an even one. Below 1 the batch has not started yet.
export function semesterAt(startYear: number, termFirstDay: string): number {
  const [year, month] = termFirstDay.split('-').map(Number);
  const since = (month >= 6 ? year : year - 1) - startYear;
  return since * 2 + (month >= 6 && month <= 11 ? 1 : 2);
}

export type TermStatus = 'upcoming' | 'current' | 'closed';
type Dates = { startsOn: Date; endsOn: Date };
const DAY_MS = 86_400_000;

// A term's days are kept as midnights in India; the last one counts to its end.
export function termStatus({ startsOn, endsOn }: Dates, now: Date): TermStatus {
  if (now < startsOn) return 'upcoming';
  return now.getTime() < endsOn.getTime() + DAY_MS ? 'current' : 'closed';
}

// The term a page shows until another is chosen: the one running now, the latest to start when two overlap; between
// two, the one that ended last; before the first, the first to come.
export function termNow<T extends Dates>(terms: readonly T[], now: Date): T | null {
  const by = (status: TermStatus, at: (term: T) => number) =>
    terms
      .filter((term) => termStatus(term, now) === status)
      .toSorted((a, b) => at(b) - at(a))
      .at(0);
  return (
    by('current', (term) => term.startsOn.getTime()) ??
    by('closed', (term) => term.endsOn.getTime()) ??
    by('upcoming', (term) => -term.startsOn.getTime()) ??
    null
  );
}

// --- Courses: code, title, credits, programme, semester, and the basket when students choose from one ---

export type CourseLine = {
  code: string;
  title: string;
  credits: Credits;
  programme: string;
  semester: number;
  basket: string | null;
};

// "3-1-0" (or 3+1+0): theory, practical and project credits, in halves, 30 at most in all. A spreadsheet turns 3-1-0
// into a date, 03-01-2000, which is read back. Null for anything else.
export function readCredits(text: string): Credits | null {
  const date = /^(\d{1,2})[-/](\d{1,2})[-/]20(\d{2})$/.exec(text);
  const parts = date ?? /^(\d{1,2}(?:\.[05])?)\s*[-+]\s*(\d{1,2}(?:\.[05])?)\s*[-+]\s*(\d{1,2}(?:\.[05])?)$/.exec(text);
  if (!parts) return null;
  const [theory, practice, project] = parts.slice(1).map(Number);
  return theory + practice + project <= 30 ? { theory, practice, project } : null;
}

export function readCourses(text: string): Lines<CourseLine> {
  const first = new Map<string, { title: string; credits: string }>();
  return once(
    readLines(text, SETUP_LINES.courses, [5, 6], ([own, title, written, programme, semester, basket], say) => {
      const typed = name(own, 'code', 20, say);
      if (typed && !/^[A-Za-z0-9 _-]+$/.test(typed)) say('Write the code with letters and digits, like CSE2101.');
      const course = normalizeCode(typed);
      const credits = readCredits(written);
      if (!credits) say('Write the credits as theory-practical-project, like 3-1-0.');
      // One course listed by two programmes is one course.
      const key = Object.values(credits ?? {}).join('-');
      const before = first.get(course);
      if (!before) first.set(course, { title, credits: key });
      else if (before.title !== title) say(`${course} is called ${before.title} on another line.`);
      else if (before.credits !== key) say(`${course} has other credits on another line.`);
      return {
        code: course,
        title: name(title, 'title', 160, say),
        credits: credits ?? { theory: 0, practice: 0, project: 0 },
        programme: code(programme, "programme's code", 20, say),
        semester: whole(semester, 12, 'Write the semester as a number, from 1 to 12.', say),
        basket: basket ? name(basket, "basket's name", 60, say) : null,
      };
    }),
    (row) => `${row.code} in ${row.programme}`,
  );
}

// --- Who teaches a term's classes: programme, the year its batch starts, section, course, and the teacher ---

// `teacher` is an e-mail address or an employee id, written as we keep them. No section is the whole batch's class.
export type TeacherLine = {
  programme: string;
  startYear: number;
  section: string | null;
  course: string;
  teacher: string;
};

// A class with two teachers is on two lines. A line without a teacher asks for nothing, so the list of classes that have
// none can be filled in a part at a time and pasted back whole.
export function readTeachers(text: string): Lines<TeacherLine> {
  const { rows, errors } = readLines(
    text,
    SETUP_LINES.teachers,
    [4, 5],
    ([programme, year, section, course, teacher = ''], say) => {
      if (section.length > 10 || /\s/.test(section)) say('Write one section, like A, or none for the whole batch.');
      return {
        programme: code(programme, "programme's code", 20, say),
        startYear: starts(year, say),
        section: section.toUpperCase() || null,
        course: normalizeCode(name(course, "course's code", 20, say)),
        teacher: teacher.includes('@') ? teacher.toLowerCase() : teacher.toUpperCase(),
      };
    },
  );
  return once(
    { rows: rows.filter((row) => row.teacher), errors },
    ({ programme, startYear, section, course, teacher }) =>
      `${teacher} for ${course} of ${programme} ${startYear}${section ? ` ${section}` : ''}`,
  );
}

// --- What the person is told ---

// What is wrong with the lines beyond how they are written: with a department that is not here, for one.
export const wrongLines = <L extends { line: number }>(lines: readonly L[], wrong: (line: L) => string | null) =>
  lines.flatMap((line): LineError[] => {
    const message = wrong(line);
    return message ? [{ line: line.line, message }] : [];
  });

// The first of the wrong lines in order, "Line 3: …", and how many more there are.
export function lineErrors(errors: readonly LineError[], max = 10): string[] {
  const sorted = errors.toSorted((a, b) => a.line - b.line);
  const said = sorted.slice(0, max).map(({ line, message }) => (line === 0 ? message : `Line ${line}: ${message}`));
  if (sorted.length > max) said.push(`…and ${sorted.length - max} more to put right.`);
  return said;
}

// "4 departments added, 1 changed, 2 already here."
export function importWords(
  [one, many]: readonly [string, string],
  done: Record<'added' | 'changed' | 'same', number>,
) {
  const total = done.added || done.changed || done.same;
  const said = [
    done.added > 0 && 'added',
    done.changed > 0 && (done.added > 0 ? `${done.changed.toLocaleString('en-IN')} changed` : 'changed'),
    done.same > 0 &&
      (done.added + done.changed > 0 ? `${done.same.toLocaleString('en-IN')} already here` : 'already here'),
  ].filter(Boolean);
  return `${total.toLocaleString('en-IN')} ${total === 1 ? one : many} ${said.join(', ')}.`;
}
