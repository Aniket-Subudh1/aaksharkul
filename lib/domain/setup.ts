// M24 (§10.5): what a university's structure follows from: the names of its batches and terms, the semester a batch is
// in, and how far it is set up.

// "BTCSE 2026–30": its programme, and the years it runs from and to.
export function intakeName(programme: string, startYear: number, semesters: number): string {
  return `${programme} ${startYear}–${String((startYear + Math.ceil(semesters / 2)) % 100).padStart(2, '0')}`;
}

// A batch's sections by their number, in letters: three are A, B and C. One is the whole batch, which needs no name.
export const sectionNames = (count: number): string[] =>
  count < 2 ? [] : Array.from({ length: count }, (_, i) => String.fromCharCode(65 + i));

const yearAndMonth = (day: string) => day.split('-').map(Number);
// The academic year a day lies in, by the year it began in: it turns in June.
const yearOf = (day: string) => {
  const [year, month] = yearAndMonth(day);
  return month >= 6 ? year : year - 1;
};

// "2026-27".
export function academicYearOf(day: string): string {
  const start = yearOf(day);
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// The semester a batch is in during a term, from the term's first day: June to November begins an odd one, December to
// May an even one. Below 1 the batch has not started yet.
export function semesterAt(startYear: number, termFirstDay: string): number {
  const [, month] = yearAndMonth(termFirstDay);
  return (yearOf(termFirstDay) - startYear) * 2 + (month >= 6 && month <= 11 ? 1 : 2);
}

// The years in which a programme's students began who are here on a day, the latest first, each with the year of study it
// is in. From January the students of the coming June are among them, in no year yet (0).
export function startYears(day: string, semesters: number): { startYear: number; year: number }[] {
  const [now] = yearAndMonth(day);
  const first = yearOf(day);
  const years = Math.ceil(semesters / 2);
  return Array.from({ length: now - first + years }, (_, i) => ({ startYear: now - i, year: first - now + i + 1 }));
}

// What a term that begins on this day is called until someone calls it otherwise, or with `after` the one that follows
// it half a year later: "Odd semester 2026", then "Even semester 2027".
export function termName(firstDay: string, after = false): string {
  const [year, month] = yearAndMonth(firstDay);
  const months = year * 12 + month - 1 + (after ? 6 : 0);
  const [y, m] = [Math.floor(months / 12), (months % 12) + 1];
  if (m >= 6 && m <= 11) return `Odd semester ${y}`;
  return `Even semester ${m === 12 ? y + 1 : y}`;
}

// The short code its classes carry in their titles: "Odd semester 2026" is 2026-ODD. A name in another script gives the
// month it begins in. One that another term has (`taken`) gets a number.
export function termCode(name: string, firstDay: string, taken: ReadonlySet<string> = new Set()): string {
  const words = name.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  const year = words.find((word) => /^20\d\d$/.test(word));
  const rest = words.filter((word) => word !== year && word !== 'SEMESTER' && word !== 'TERM');
  const latin = !/[^\p{Script=Latin}\P{L}]/u.test(name);
  const code = (latin && [...(year ? [year] : []), ...rest].join('-').slice(0, 20)) || firstDay.slice(0, 7);
  let free = code;
  for (let n = 2; taken.has(free); n++) free = `${code.slice(0, 17)}-${n}`;
  return free;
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
// two, the one that ended last, whose marks are being closed, or with `ahead` the one to come, whose classes are being
// got ready. Where there is only the other, that one.
export function termNow<T extends Dates>(terms: readonly T[], now: Date, ahead = false): T | null {
  const by = (status: TermStatus, at: (term: T) => number) =>
    terms
      .filter((term) => termStatus(term, now) === status)
      .toSorted((a, b) => at(b) - at(a))
      .at(0);
  const last = by('closed', (term) => term.endsOn.getTime());
  const next = by('upcoming', (term) => -term.startsOn.getTime());
  return by('current', (term) => term.startsOn.getTime()) ?? (ahead ? (next ?? last) : (last ?? next)) ?? null;
}

// --- How far a university is set up ---

export const SETUP_STEPS = [
  'departments',
  'programmes',
  'intakes',
  'terms',
  'courses',
  'people',
  'marking',
  'classes',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];
// The steps a university has, each done or not: the marking policy is one only where marks are kept.
export type SetupDone = Partial<Record<SetupStep, boolean>>;

// Which steps are done. Its people are there once a student has a batch, as classes are made for a batch's students.
export function setupDone(state: {
  departments: number;
  programs: number;
  intakes: number;
  terms: number;
  courses: number;
  students: number;
  unplaced: number;
  policies: number | null;
  classes: number;
}): SetupDone {
  return {
    departments: state.departments > 0,
    programmes: state.programs > 0,
    intakes: state.intakes > 0,
    terms: state.terms > 0,
    courses: state.courses > 0,
    people: state.students > state.unplaced,
    ...(state.policies !== null && { marking: state.policies > 0 }),
    classes: state.classes > 0,
  };
}

// "4 departments added, 2 already here."
export function addedWords([one, many]: readonly [string, string], added: number, here: number): string {
  const count = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
  if (added === 0) return `${count(here)} ${here === 1 ? 'was' : 'were'} here already.`;
  return `${count(added)} added${here > 0 ? `, ${here.toLocaleString('en-IN')} here already` : ''}.`;
}
