import { roundHalfUp } from '@/lib/domain/round';
import type { AttendanceStatus } from '@/lib/schemas/live';

export type Presence = { joinedAt: Date; leftAt: Date | null };

// (ATT-03, LIV-04): time in the class is the union of the student's connections inside [startedAt, endedAt];
// a connection still open counts until the end. Present from `thresholdPct` of the class's length.
export function deriveAttendance(
  presence: readonly Presence[],
  startedAt: Date,
  endedAt: Date,
  thresholdPct: number,
): { presenceSec: number; status: AttendanceStatus } {
  const start = startedAt.getTime();
  const end = endedAt.getTime();
  const clipped = presence
    .map(({ joinedAt, leftAt }) => [Math.max(start, joinedAt.getTime()), Math.min(end, leftAt?.getTime() ?? end)])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0]);
  let unionMs = 0;
  let reached = start;
  for (const [from, to] of clipped) {
    if (to <= reached) continue;
    unionMs += to - Math.max(from, reached);
    reached = to;
  }
  const presenceSec = Math.round(unionMs / 1000);
  const lengthSec = (end - start) / 1000;
  // A class of no length has no attendance to earn.
  const present = lengthSec > 0 && presenceSec * 100 >= thresholdPct * lengthSec;
  return { presenceSec, status: present ? 'present' : 'absent' };
}

// ATT-02, SKL-04: classes attended over classes held (live classes, or a skill course's published lessons).
export function attendancePct(attended: number, held: number): number | null {
  if (held <= 0) return null;
  return roundHalfUp((100 * attended) / held, 2);
}

// The People tab's "below the minimum" (M03b): with at least one class held, attended under `minPct` of them. Exactly
// the minimum is enough (3 of 4 at 75 % is not short). Whole numbers, so no rounding decides it. Nobody is short where
// no minimum is set (null, M24).
export function shortOfAttendance(attended: number, held: number, minPct: number | null): boolean {
  return minPct !== null && held > 0 && 100 * attended < minPct * held;
}
