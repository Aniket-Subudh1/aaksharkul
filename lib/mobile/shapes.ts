import 'server-only';
import { workspaceUrl } from '@/lib/auth/address';
import type { Viewer } from '@/lib/auth/session';
import type { AssessmentSummary, TestFileState } from '@/lib/data/assessments';
import type { LearnerProgress } from '@/lib/data/content';
import type { SheetView } from '@/lib/data/exams';
import type { LiveSessionRow, RecordingRow, RoomPoll } from '@/lib/data/live';
import type { MyMarks } from '@/lib/data/marks';

// M16 (MOB-04…07): small conversions from the DAL's DTOs to the shapes of the student
// app's contract (lms-student-app/docs/05-API-CONTRACT.md). Dates go out as ISO strings through Response.json.

const IST_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

// A calendar day with no time, as the app's `Day` (YYYY-MM-DD in IST).
export const dayOf = (date: Date): string => IST_DAY.format(date);

export const progressOf = (p: LearnerProgress) => ({
  completed: p.completed,
  published: p.published,
  attendancePct: p.attendancePct,
  watchedMin: p.watchedMin,
  next: p.next
    ? {
        id: p.next.id,
        title: p.next.title,
        moduleId: p.next.moduleId,
        thumbKey: p.next.thumb,
        progressPct: p.next.progressPct,
      }
    : null,
  modules: p.modules,
});

export const noProgress = { completed: 0, published: 0, attendancePct: null, watchedMin: 0, next: null, modules: [] };

// A key's last path part, for a FileRef whose name the DAL does not keep.
export const fileNameOf = (key: string): string => key.split('/').pop() ?? key;

export function page<T>(items: T[], pageNo: number, pageSize: number, total: number) {
  return { items, page: pageNo, pageSize, total };
}

// M20c: where a test at the edge is taken by someone whose app cannot yet.
export const inBrowser = ({ workspace }: Viewer, path: string) =>
  `Take this test in your browser${workspace ? `: ${workspaceUrl(workspace.slug, path)}` : '.'}`;

// A class's or meeting's row as the app's `SessionRow`.
export const sessionRowOf = (row: LiveSessionRow) => ({
  id: row.id,
  title: row.title,
  status: row.status,
  state: row.state,
  scheduledStart: row.scheduledStart,
  scheduledEnd: row.scheduledEnd,
  startedAt: row.startedAt,
  endedAt: row.endedAt,
});

export const recordingOf = ({ key, startedAt, durationSec }: RecordingRow) => ({ key, startedAt, durationSec });

export const pollOf = (poll: RoomPoll) => poll;

// A made scorecard or certificate (TP-12): the app downloads it by key through GET /files/url.
export const fileStateOf = (file: TestFileState) =>
  file.state === 'ready'
    ? { state: 'ready', key: file.href.replace(/^\/api\/files\//, ''), madeAt: file.madeAt }
    : file;

export const assessmentRowOf = (
  offeringId: string | null,
  row: AssessmentSummary & { mine: { status: string; attemptsUsed: number; counted: number | null } },
) => ({
  id: row.id,
  offeringId,
  title: row.title,
  mode: row.mode,
  questions: row.questions,
  maxMarks: row.maxMarks,
  opensAt: row.opensAt,
  closesAt: row.closesAt,
  lateUntil: row.lateUntil,
  durationMin: row.durationMin,
  attemptsAllowed: row.attemptsAllowed,
  state: row.state,
  mine: row.mine,
});

// M24: the app knows the parts of theory, and the rest as rubrics. A class without a marking policy has nothing yet.
export const marksOf = (marks: MyMarks | null) => ({
  computedAt: marks?.computedAt ?? null,
  components: (marks?.components ?? []).map(({ key, max, marks }) => ({ key, max, marks })),
  parts: (marks?.components ?? [])
    .filter(({ key }) => key === 'theory')
    .flatMap(({ parts }) =>
      parts.map(({ key, name, max, marks, assessments }) => ({ key, label: name, max, marks, assessments })),
    ),
  attendance: marks?.attendance ?? { attended: 0, held: 0, pct: null },
  rubrics: (marks?.components ?? [])
    .filter(({ key }) => key !== 'theory')
    .map(({ key, parts }) => ({
      component: key,
      criteria: parts.map(({ name, max, marks }) => ({ label: name, max, marks })),
    })),
  internalPct: marks?.internalPct ?? null,
  complete: marks?.complete ?? false,
  trend: marks?.trend ?? null,
  points: marks?.points ?? [],
});

// The app takes an exam without marks for an absence. One that is not held, and one a student may not sit, give it the 0
// they count instead. Its contract has no word for the university's name on a printed sheet nor for the least marks not
// reached, and what is undefined is not sent.
export const sheetOf = (sheet: SheetView) => ({
  ...sheet,
  university: undefined,
  rows: sheet.rows.map((row) => ({
    ...row,
    below: undefined,
    components: row.components.map((c) => ({ ...c, external: c.absent ? null : (c.external ?? 0) })),
  })),
});
