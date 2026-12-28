import type { ModuleKey } from '@/lib/schemas/modules';
import { MAX_ENROLLMENTS, MAX_RUN_STUDENTS } from '@/lib/schemas/structure';

// M23 (INS-01): a run of a course for a group, an institute's batch. Its days are IST days (YYYY-MM-DD).

export type RunPhase = 'soon' | 'running' | 'ended';

// The last day itself still runs; a run without a day has no limit on that side.
export function runPhase(startsOn: string | null, endsOn: string | null, today: string): RunPhase {
  if (endsOn && today > endsOn) return 'ended';
  return startsOn && today < startsOn ? 'soon' : 'running';
}

export type JoinState = 'open' | 'ended' | 'full';

// `enrolled` counts the dropped too: their rows stay.
export function joinState(phase: RunPhase, enrolled: number, limit: number): JoinState {
  if (phase === 'ended') return 'ended';
  return enrolled >= limit ? 'full' : 'open';
}

// The modules that read a whole class at once, which a run of tens of thousands would not survive.
export const WHOLE_CLASS_MODULES = [
  'structure',
  'evaluation',
  'outcomes',
  'projects',
  'engagement',
  'live',
] as const satisfies readonly ModuleKey[];

export const enrolmentLimit = (modules: readonly ModuleKey[]): number =>
  WHOLE_CLASS_MODULES.some((key) => modules.includes(key)) ? MAX_ENROLLMENTS : MAX_RUN_STUDENTS;
