import { roundHalfUp } from '@/lib/domain/round';
import { COMPONENTS, type Component } from '@/lib/schemas/exams';
import type { BLOOM_LEVELS, SESSION_KINDS } from '@/lib/schemas/structure';

export type Credits = { theory: number; practice: number; project: number };
export type BloomLevel = (typeof BLOOM_LEVELS)[number];
export type SessionKind = (typeof SESSION_KINDS)[number];

export const creditTotal = (c: Credits) => c.theory + c.practice + c.project;

// What a course is taught and marked in.
export const componentsOf = (c: Credits): Component[] => COMPONENTS.filter((component) => c[component] > 0);

// "3-0-1": theory, practice and project credits, as a syllabus prints them.
export const formatCredits = (c: Credits) => `${c.theory}-${c.practice}-${c.project}`;

// Decision 3 (15 Oct 2026): a course with credits gets the full academic set; 0-0-0 is a non-credit course.
export const courseMode = (c: Credits): 'credit' | 'noncredit' => (creditTotal(c) > 0 ? 'credit' : 'noncredit');

export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[\s_-]+/g, '');

// CPP-02's PSO titles, given to a new programme until an admin changes them (Q-08).
export const DEFAULT_OUTCOME_TITLES = [
  { code: 'PSO1', title: 'Higher education' },
  { code: 'PSO2', title: 'Entrepreneurship' },
  { code: 'PSO3', title: 'Placement' },
] as const;

const KIND_PREFIX = /^(practice|practical|lab|project)\s*:\s*/i;

// The session plan as the form posts it (a row each in its editor): one session per line, "Practice:" or "Project:"
// in front for those sessions.
export function parseSessionLines(text: string): { topic: string; kind: SessionKind }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const prefix = KIND_PREFIX.exec(line)?.[1]?.toLowerCase();
      const kind: SessionKind = prefix === 'project' ? 'project' : prefix ? 'practice' : 'theory';
      return { topic: line.replace(KIND_PREFIX, '').trim() || line, kind };
    });
}

// The number in "CO7"; 0 for anything else.
export const coNumber = (code: string) => Number(/^CO(\d+)$/.exec(code)?.[1] ?? 0);

// "CO7" after CO1–CO6, even if CO3 or CO6 was deleted: `seq` is the highest number the course has ever given
// (`courses.coSeq`), so a code is never reused and cannot later refer to a different outcome in old records.
export function nextCoCode(existing: readonly { code: string }[], seq: number): string {
  return `CO${existing.reduce((max, co) => Math.max(max, coNumber(co.code)), seq) + 1}`;
}

// The syllabus's teaching hours: each module's "6" or "4+0+2" added up; a module without hours counts 0.
export function syllabusHours(modules: readonly { hours: string | null }[]): number {
  return modules.reduce(
    (total, m) => total + (m.hours ?? '').split('+').reduce((sum, part) => sum + (Number(part) || 0), 0),
    0,
  );
}

export type OutcomeCoverage = { code: string; links: number; average: number | null };

// The course's articulation of each PO and PSO: how many COs link to it and their mean level over those links
// (2 decimals), null with none. Also the codes no CO supports and the COs linked to nothing. Cells are keyed
// `<coId>:<code>` as in the mapping grid.
export function mappingCoverage(
  coIds: readonly string[],
  codes: readonly string[],
  cells: Readonly<Record<string, number>>,
): { outcomes: OutcomeCoverage[]; uncovered: string[]; unmappedCoIds: string[] } {
  const outcomes = codes.map((code) => {
    const levels = coIds.flatMap((id) => cells[`${id}:${code}`] ?? []);
    const sum = levels.reduce((total, level) => total + level, 0);
    return { code, links: levels.length, average: levels.length ? roundHalfUp(sum / levels.length, 2) : null };
  });
  return {
    outcomes,
    uncovered: outcomes.filter((o) => o.links === 0).map((o) => o.code),
    unmappedCoIds: coIds.filter((id) => codes.every((code) => !cells[`${id}:${code}`])),
  };
}

export type ReadinessInput = {
  credits: Credits;
  hasCoordinator: boolean;
  objectives: number;
  cos: readonly { id: string; bloomLevels: readonly string[] }[];
  mappedCoIds: ReadonlySet<string>;
  modules: number;
  hasSyllabusFile: boolean;
  textbooks: number;
  sessions: number;
};
export type ReadinessKey =
  'coordinator' | 'objectives' | 'outcomes' | 'bloom' | 'mapping' | 'syllabus' | 'books' | 'sessions';

// The course page's "Course readiness" checklist, in the order a coordinator works through it.
export function courseReadiness(c: ReadinessInput): { key: ReadinessKey; done: boolean }[] {
  const credit = courseMode(c.credits) === 'credit';
  const steps: { key: ReadinessKey; done: boolean; show: boolean }[] = [
    { key: 'coordinator', done: c.hasCoordinator, show: true },
    { key: 'objectives', done: c.objectives > 0, show: true },
    { key: 'outcomes', done: c.cos.length > 0, show: credit },
    { key: 'bloom', done: c.cos.length > 0 && c.cos.every((co) => co.bloomLevels.length > 0), show: credit },
    { key: 'mapping', done: c.cos.length > 0 && c.cos.every((co) => c.mappedCoIds.has(co.id)), show: credit },
    { key: 'syllabus', done: c.modules > 0 || c.hasSyllabusFile, show: true },
    { key: 'books', done: c.textbooks > 0, show: credit },
    { key: 'sessions', done: c.sessions > 0, show: true },
  ];
  return steps.filter((s) => s.show).map(({ key, done }) => ({ key, done }));
}
