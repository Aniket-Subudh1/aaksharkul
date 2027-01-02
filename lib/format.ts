import type { AssessmentMode, ItemType, ProctorEvent } from '@/lib/schemas/assessment';
import type { EngagementBand, EngagementSignal, EngagementTrend } from '@/lib/schemas/engagement';
import { roundHalfUp } from '@/lib/domain/round';
import type { Component } from '@/lib/schemas/exams';
import type { PartSource } from '@/lib/schemas/marking';
import type { DomainStatus } from '@/lib/schemas/sites';
import type { Trend } from '@/lib/schemas/marks';
import type { ClassState, OFFERING_STATUSES } from '@/lib/schemas/structure';

const IST = 'Asia/Kolkata';
const dateFormat = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function formatDate(date: Date): string {
  return dateFormat.format(date);
}

const shortDateFormat = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' });

// `3 Feb`: beside a step of a course, where the year is plain.
export function formatShortDate(date: Date): string {
  return shortDateFormat.format(date);
}

const DAY_MS = 86_400_000;

// How long ago a day (`2026-12-18`) was, seen from `today`: "Today", "Yesterday", "3 days ago", then the date; "Never"
// for none.
export function formatDayAgo(day: string | null, today: string): string {
  if (day === null) return 'Never';
  const days = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return days < 7 ? `${days} days ago` : formatDate(new Date(day));
}

const dayFormat = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' });

// `Wed, 14 Oct`: a session in a course calendar.
export function formatDay(date: Date): string {
  return dayFormat.format(date);
}

const longDateFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

// `Tuesday, 13 October`: the top bar.
export function formatLongDate(date: Date): string {
  return longDateFormat.format(date);
}

const timeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

// `10:30 AM`: a live class's start and end on the day it is listed under.
export function formatTime(date: Date): string {
  return timeFormat.format(date).replace(/\b(am|pm)$/i, (m) => m.toUpperCase());
}

const secondFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

// `10:30:05 AM`: proctoring's log, where seconds matter (TP-08).
export function formatTimeSeconds(date: Date): string {
  return secondFormat.format(date).replace(/\b(am|pm)$/i, (m) => m.toUpperCase());
}

// `12 Oct 2026, 10:30 AM`; en-IN prints the meridiem in lower case.
export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date).replace(/\b(am|pm)$/i, (m) => m.toUpperCase());
}

const weekdayFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: IST,
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});

// `Sunday 10 Jan, 10:00 AM to 1:00 PM` for a test within one day; over several, both ends with their days (M20b).
export function formatWindow(opensAt: Date, closesAt: Date): string {
  const day = (date: Date) => weekdayFormat.format(date).replace(',', '');
  const until = day(opensAt) === day(closesAt) ? formatTime(closesAt) : `${day(closesAt)}, ${formatTime(closesAt)}`;
  return `${day(opensAt)}, ${formatTime(opensAt)} to ${until}`;
}

type Tone = 'success' | 'warning' | 'danger' | 'secondary' | 'outline';

const TONE: Record<string, Tone> = {
  active: 'success',
  invited: 'warning',
  draft: 'secondary',
  upcoming: 'secondary',
  disabled: 'danger',
  suspended: 'danger',
  archived: 'outline',
  closed: 'outline',
  retired: 'outline',
  dropped: 'outline',
  graduated: 'outline',
  completed: 'outline',
  scheduled: 'secondary',
  live: 'danger',
  ended: 'outline',
  cancelled: 'outline',
  running: 'warning',
  succeeded: 'success',
  partial: 'warning',
  failed: 'danger',
  stopped: 'danger',
  // M04: an assessment's window and results, and an attempt as its student or a grader sees it.
  open: 'success',
  late: 'warning',
  results: 'success',
  not_started: 'secondary',
  in_progress: 'warning',
  submitted: 'success',
  graded: 'success',
  to_grade: 'warning',
  missing: 'outline',
  // M25: a workspace's own domain on its way (connected is `active`, given up `failed`).
  waiting: 'warning',
  issuing: 'warning',
  // M10: an engagement band.
  high: 'success',
  medium: 'warning',
  low: 'danger',
};

// The one place a status becomes a Badge variant.
export function statusTone(status: string): Tone {
  return TONE[status] ?? 'secondary';
}

// A stored word as a label: `to_grade` → "To grade".
export function wordLabel(word: string): string {
  return (word.charAt(0).toUpperCase() + word.slice(1)).replaceAll('_', ' ');
}

const listFormat = new Intl.ListFormat('en-IN', { type: 'conjunction' });

// "BTCSE 2026–30, BTECE 2026–30, BTME 2026–30 and 4 more": the first of what may be many names, within a sentence.
export function someOf(names: readonly string[], most = 3): string {
  const more = names.length - most;
  return listFormat.format([...names.slice(0, most), ...(more > 0 ? [`${more.toLocaleString('en-IN')} more`] : [])]);
}

// Up to two letters for an avatar: "Asha Mohanty" → "AM".
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

const pctFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

const rupeeFormat = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeRupeeFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

// M21: paise as people read them, grouped the Indian way: `₹499`, `₹1,49,999`, and `₹399.20` where there are paise.
// `exact` always prints the paise, for a line of an account: `₹499.00`. An amount below zero leads with a minus sign.
export function formatRupees(paise: number, exact = false): string {
  const whole = Math.abs(paise);
  const figure = !exact && whole % 100 === 0 ? wholeRupeeFormat.format(whole / 100) : rupeeFormat.format(whole / 100);
  return `${paise < 0 ? '−' : ''}₹${figure}`;
}

const dollarFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// M22b: US cents, as what the platform itself pays for storage: `$0.90`, `$1,850.00`.
export function formatDollars(cents: number): string {
  return dollarFormat.format(cents / 100);
}

// `4.6`, `4.0`: a rating out of five, always with one decimal (M21 §10.9).
export function formatRating(average: number): string {
  return average.toFixed(1);
}

// `74%`, `66.67%`: up to two decimals, no trailing zeros.
export function formatPct(value: number): string {
  return `${pctFormat.format(value)}%`;
}

// Marks kept unrounded and shown at 2 dp, with no trailing zeros: `28.53`, `12`.
export function formatMarks(value: number): string {
  return pctFormat.format(roundHalfUp(value, 2));
}

const sizeFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });

// File sizes in decimal units, as phones and upload limits state them: `640 MB`, `1.5 GB`.
export function formatBytes(bytes: number): string {
  const [value, unit] =
    bytes >= 1e9
      ? [bytes / 1e9, 'GB']
      : bytes >= 1e6
        ? [bytes / 1e6, 'MB']
        : bytes >= 1e3
          ? [bytes / 1e3, 'KB']
          : [bytes, 'bytes'];
  return `${sizeFormat.format(value)} ${unit}`;
}

// A countdown: `9:05`, `1:02:09`; never below 0.
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// Video lengths: `45 s`, `12 min`, `1 h 5 min`.
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// A course run's status as a teacher and a student read it.
export const COURSE_STATUS: Record<(typeof OFFERING_STATUSES)[number], string> = {
  draft: 'Draft',
  active: 'Published',
  completed: 'Finished',
};
// The same for a university's class, which whoever runs the term opens and closes.
export const CLASS_STATUS: Record<(typeof OFFERING_STATUSES)[number], string> = {
  draft: 'Not open yet',
  active: 'Open',
  completed: 'Closed',
};

// Said to everyone who reads a course's outcomes or syllabus but may not change them (CRS-07, Q-27).
export const keptBy = (coordinator: { name: string } | null) =>
  coordinator
    ? `Kept by ${coordinator.name}, the course coordinator.`
    : 'Kept by the administrators until the course has a coordinator.';

// What a course has credits in, as its marks name them.
export const COMPONENT_LABEL: Record<Component, string> = {
  theory: 'Theory',
  practice: 'Practical',
  project: 'Project',
};

// Where the marks of a part come from (M24).
export const SOURCE_LABEL: Record<PartSource, string> = {
  assessments: 'Tests and assignments',
  entered: 'Typed by the teacher',
  attendance: 'Attendance in live classes',
  reviews: 'Reviews of the project',
};

// M06: a student's trend.
export const TREND_LABEL: Record<Trend, string> = {
  rising: 'Rising',
  dropping: 'Dropping',
  steady: 'Steady',
  insufficient: 'Too few results',
};

// M10: engagement's bands, signals and trend.
export const BAND_LABEL: Record<EngagementBand, string> = { high: 'High', medium: 'Medium', low: 'Low' };

// M25: how a workspace's own domain stands.
export const DOMAIN_LABEL: Record<DomainStatus, string> = {
  waiting: 'Waiting for its record',
  issuing: 'Getting its certificate',
  active: 'Connected',
  failed: 'Not connected',
};
export const CLASS_STATE: Record<ClassState, string> = {
  no_teacher: 'No teacher',
  draft: 'Not open yet',
  no_students: 'No students',
  no_plan: 'No course plan',
  ready: 'Ready',
  closed: 'Closed',
};
export const SIGNAL_LABEL: Record<EngagementSignal, string> = {
  attendance: 'Live attendance',
  video: 'Videos watched',
  timeliness: 'On-time work',
  practice: 'Practice',
  activity: 'Active days',
};
export const ENGAGEMENT_TREND_LABEL: Record<EngagementTrend, string> = {
  rising: 'Rising',
  steady: 'Steady',
  falling: 'Falling',
  new: 'New',
};

export const MODE_LABEL: Record<AssessmentMode, string> = {
  quiz: 'Quiz',
  written_test: 'Written test',
  assignment: 'Assignment',
  learning_record: 'Learning record',
  lab_record: 'Lab record',
  coding_test: 'Coding test',
  lab_test: 'Lab test',
  coding_competition: 'Coding competition',
};

// The question types in a teacher's words (M04 mock-ups).
export const ITEM_LABEL: Record<ItemType, string> = {
  mcq: 'One answer',
  msq: 'Several answers',
  true_false: 'True or false',
  numeric: 'Number',
  fill_blank: 'Fill in the blanks',
  matching: 'Matching',
  ordering: 'Ordering',
  text: 'Written answer',
  file: 'Upload',
  code: 'Code',
};

// What proctoring noticed, in plain words (TP-08): the grader's log, the monitor and the runner.
export const PROCTOR_EVENT_LABEL: Record<ProctorEvent, string> = {
  fullscreen_exit: 'Left full screen',
  left_page: 'Left the test’s page',
  second_device: 'Opened in a second tab or device',
  copy: 'Tried to copy',
  paste: 'Tried to paste',
  right_click: 'Right-clicked',
  print: 'Tried to print',
  devtools: 'Tried to open developer tools',
  connection_gap: 'Connection lost',
  camera_off: 'Camera off',
};

const ORDINAL = new Intl.PluralRules('en-IN', { type: 'ordinal' });
const ORDINAL_SUFFIX: Record<Intl.LDMLPluralRule, string> = {
  zero: 'th',
  one: 'st',
  two: 'nd',
  few: 'rd',
  many: 'th',
  other: 'th',
};

// 1st, 2nd, 3rd, 11th, 22nd.
export const ordinal = (n: number) => `${n}${ORDINAL_SUFFIX[ORDINAL.select(n)]}`;

// "Due in 2 days" for a deadline badge; minutes in the last hour, hours in the last two days.
export function formatDue(due: Date, now: Date): string {
  const minutes = (due.getTime() - now.getTime()) / 60_000;
  if (minutes <= 0) return 'Closed';
  const [n, unit] =
    minutes < 60
      ? [Math.ceil(minutes), 'minute']
      : minutes < 48 * 60
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day'];
  return `Due in ${n} ${unit}${n === 1 ? '' : 's'}`;
}

// M27 (EXM-09): what late answers came after. The first of them came before the hand-in only when its section's time was
// over by then.
export const lateAfter = (answers: number, at: Date | number, handedInAt: Date | number) =>
  Number(at) < Number(handedInAt) ? `after the time of ${answers === 1 ? 'its' : 'their'} section` : 'after the end';

// "2 answers reached us at 11:07 AM, after the end."
export const formatLate = (late: { at: number; answers: number }, handedInAt: number): string =>
  `${late.answers} ${late.answers === 1 ? 'answer' : 'answers'} reached us at ${formatTime(new Date(late.at))}, ${lateAfter(late.answers, late.at, handedInAt)}.`;

// Who decides on them: the test's own rule, or the teacher.
export const lateDecides = (countsLate: boolean, answers: number): string =>
  countsLate
    ? 'Late answers count in this test, unless the right answers were already out.'
    : `Your teacher decides whether ${answers === 1 ? 'it counts' : 'they count'}.`;
