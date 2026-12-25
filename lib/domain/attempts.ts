import type { AttemptPolicy } from '@/lib/schemas/assessment';

type Window = { opensAt: Date; closesAt: Date; lateUntil: Date | null };
export type WindowState = 'upcoming' | 'open' | 'late' | 'closed';

// Whether an assessment is open is derived, never stored. `late` is the window after closesAt while
// lateUntil allows hand-ins (ASG-04).
export function windowState({ now, opensAt, closesAt, lateUntil }: Window & { now: Date }): WindowState {
  if (now < opensAt) return 'upcoming';
  if (now < closesAt) return 'open';
  if (lateUntil && now < lateUntil) return 'late';
  return 'closed';
}

// M20 (SMP-07): a quiz between lessons never closes while its course is published. Ten years (three leap days) keeps
// every reader of `closesAt` as it is.
const STEP_WINDOW_MS = 3653 * 24 * 60 * 60 * 1000;

export function stepWindow(now: Date): { opensAt: Date; closesAt: Date } {
  return { opensAt: now, closesAt: new Date(now.getTime() + STEP_WINDOW_MS) };
}

// The attempt ends at the time limit or when hand-ins end, whichever comes first. Extra time for one person
// (M04b, TP-07) lengthens both.
export function deadlineAt({
  startedAt,
  durationMin,
  closesAt,
  lateUntil,
  extraMin = 0,
}: {
  startedAt: Date;
  durationMin: number | null;
  closesAt: Date;
  lateUntil: Date | null;
  extraMin?: number;
}): Date {
  const extra = extraMin * 60_000;
  const end = (lateUntil ?? closesAt).getTime() + extra;
  return new Date(durationMin === null ? end : Math.min(startedAt.getTime() + durationMin * 60_000 + extra, end));
}

// --- Sections (M04b, TP-06) ---

export type SectionRule = { id: string; durationMin: number | null; locked: boolean };
export type SectionVisit = { sectionId: string; startedAt: Date; closedAt: Date | null };

// A section with its own time limit closes that long after it was first opened, and never after the attempt does.
export function sectionDeadline(rule: SectionRule, visit: SectionVisit, attemptDeadline: Date): Date {
  if (rule.durationMin === null) return attemptDeadline;
  return new Date(Math.min(visit.startedAt.getTime() + rule.durationMin * 60_000, attemptDeadline.getTime()));
}

// Whether a section's answers can still change: it was opened, was not left for good, and its time is not up.
export function sectionOpen(
  rule: SectionRule,
  visit: SectionVisit | undefined,
  now: Date,
  attemptDeadline: Date,
): boolean {
  return Boolean(visit && !visit.closedAt && now < sectionDeadline(rule, visit, attemptDeadline));
}

// A section as its student sees it: not opened yet, open, or closed; and when one with a time of its own closes.
export function sectionStanding(
  rule: SectionRule,
  visit: SectionVisit | undefined,
  now: Date,
  attemptDeadline: Date,
): { state: 'open' | 'closed' | 'unvisited'; closesAt: Date | null } {
  if (!visit) return { state: 'unvisited', closesAt: null };
  return {
    state: sectionOpen(rule, visit, now, attemptDeadline) ? 'open' : 'closed',
    closesAt: rule.durationMin === null ? null : sectionDeadline(rule, visit, attemptDeadline),
  };
}

export type SectionMove = { ok: true; close: string[] } | { ok: false; reason: 'closed' | 'gated' };

// Moving to a section. A section that was left for good or ran out of time cannot be opened again. A "no going back"
// section is a gate: nothing after it opens until it is left, and leaving it closes it for good.
export function planSectionMove(
  rules: readonly SectionRule[],
  visits: readonly SectionVisit[],
  from: string | null,
  to: string,
  now: Date,
  attemptDeadline: Date,
): SectionMove {
  const at = rules.findIndex((rule) => rule.id === to);
  if (at === -1) return { ok: false, reason: 'closed' };
  const visitOf = (id: string) => visits.find((visit) => visit.sectionId === id);
  const target = visitOf(to);
  if (target && !sectionOpen(rules[at], target, now, attemptDeadline)) return { ok: false, reason: 'closed' };
  const gate = rules
    .slice(0, at)
    .find((rule) => rule.locked && rule.id !== from && sectionOpen(rule, visitOf(rule.id), now, attemptDeadline));
  const skipped = rules.slice(0, at).find((rule) => rule.locked && rule.id !== from && !visitOf(rule.id));
  if (gate || skipped) return { ok: false, reason: 'gated' };
  const leaving = rules.find((rule) => rule.id === from);
  return { ok: true, close: leaving && leaving.locked && from !== to ? [leaving.id] : [] };
}

export type StartCheck = 'start' | 'resume' | 'not_open' | 'closed' | 'no_attempts_left';

export function isLate(submittedAt: Date, closesAt: Date): boolean {
  return submittedAt > closesAt;
}

// Only graded attempts count; the best of them (the first of equals) or the last. Null when none is graded.
export function countedAttempt<T extends { attemptNo: number; status: string; total?: number | null }>(
  attempts: readonly T[],
  policy: AttemptPolicy,
): (T & { total: number }) | null {
  const graded = attempts.filter(
    (a): a is T & { total: number } => a.status === 'graded' && typeof a.total === 'number',
  );
  if (graded.length === 0) return null;
  return graded.reduce((kept, a) =>
    policy === 'best'
      ? a.total > kept.total || (a.total === kept.total && a.attemptNo < kept.attemptNo)
        ? a
        : kept
      : a.attemptNo > kept.attemptNo
        ? a
        : kept,
  );
}

// The counted attempt's total; none graded → 0 (a missed assessment counts as zero).
export function countedScore(
  attempts: readonly { attemptNo: number; status: string; total?: number | null }[],
  policy: AttemptPolicy,
): number {
  return countedAttempt(attempts, policy)?.total ?? 0;
}

// --- Second chances (M20b, TST-06) ---

// A time in which someone may take a test: the test's own (`chanceId` null), or a second chance given to them.
export type TestWindow = Window & { chanceId: string | null };
export type Chance = {
  id: string;
  userIds: readonly string[];
  groupIds: readonly string[];
  opensAt: Date;
  closesAt: Date;
};

// The test's own window, then the chances that name the person or one of their groups, the earliest first. Someone
// who is in the test only because a chance names them (`chanceOnly`) has the chances and not the test's own time.
export function windowsFor(
  test: Window & { chances: readonly Chance[] },
  person: { id: string; groupIds: readonly string[] },
  chanceOnly = false,
): TestWindow[] {
  const mine = test.chances
    .filter((c) => c.userIds.includes(person.id) || c.groupIds.some((id) => person.groupIds.includes(id)))
    .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime());
  const chances = mine.map((c) => ({ opensAt: c.opensAt, closesAt: c.closesAt, lateUntil: null, chanceId: c.id }));
  if (chanceOnly) return chances;
  return [{ opensAt: test.opensAt, closesAt: test.closesAt, lateUntil: test.lateUntil, chanceId: null }, ...chances];
}

// The same windows with a person's extra minutes after their ends: someone who began in time may still be writing then
// (M20c), and goes on with another device.
export const lengthened = (windows: readonly TestWindow[], extraMin: number): TestWindow[] =>
  windows.map((w) => ({
    ...w,
    closesAt: new Date((w.lateUntil ?? w.closesAt).getTime() + extraMin * 60_000),
    lateUntil: null,
  }));

export type Standing =
  | { state: 'open'; window: TestWindow; attemptNo: number }
  | { state: 'used'; window: TestWindow }
  | { state: 'upcoming'; window: TestWindow }
  | { state: 'closed' };

// Where someone stands with a test now. The test's own window allows the test's attempts; each second chance allows
// one more, in its own time. An open window with an attempt left comes first; then an open one already used; then the
// next to open; else the test is closed for them. The caller has handed in an attempt whose time ran out.
export function standing(
  windows: readonly TestWindow[],
  now: Date,
  attempts: readonly { chanceId: string | null }[],
  attemptsAllowed: number,
): Standing {
  const open = windows.filter((w) => ['open', 'late'].includes(windowState({ ...w, now })));
  const room = (w: TestWindow) =>
    attempts.filter((a) => a.chanceId === w.chanceId).length < (w.chanceId === null ? attemptsAllowed : 1);
  const free = open.find(room);
  if (free) return { state: 'open', window: free, attemptNo: attempts.length + 1 };
  if (open.length > 0) return { state: 'used', window: open[0] };
  const next = windows
    .filter((w) => now < w.opensAt)
    .sort((a, b) => a.opensAt.getTime() - b.opensAt.getTime())
    .at(0);
  return next ? { state: 'upcoming', window: next } : { state: 'closed' };
}

// What pressing Start would do for someone now. The caller hands in an expired attempt first, so `inProgress` means one
// that is still running: it is resumed, whatever the windows say.
export function startCheck(where: Standing, inProgress: boolean): StartCheck {
  if (inProgress) return 'resume';
  if (where.state === 'open') return 'start';
  if (where.state === 'used') return 'no_attempts_left';
  return where.state === 'upcoming' ? 'not_open' : 'closed';
}

// M20c (EXM-06): when a window was ended for everyone, or null. The teacher's End closes every window open at that
// moment, so one that closes later was still to come, or was opened again since.
export const endedIn = (closesAt: Date, endedAt: Date | null | undefined): Date | null =>
  endedAt && closesAt <= endedAt ? endedAt : null;

// When the last attempt at a test can end: the latest of its own end and every second chance's, with everyone's extra
// minutes and the longest extra time anyone has; one that was ended, when it was. Results that go out by themselves
// wait for it.
export function lastClose(test: {
  closesAt: Date;
  lateUntil?: Date | null;
  chances?: readonly { closesAt: Date }[];
  extraTime?: readonly { minutes: number }[];
  minutes?: number | null;
  endedAt?: Date | null;
}): Date {
  const extra = (test.minutes ?? 0) + Math.max(0, ...(test.extraTime ?? []).map((e) => e.minutes));
  const closes = [test.lateUntil ?? test.closesAt, ...(test.chances ?? []).map((c) => c.closesAt)];
  const ends = closes.map((at) => endedIn(at, test.endedAt)?.getTime() ?? at.getTime() + extra * 60_000);
  return new Date(Math.max(...ends));
}

// M20b (TST-08): at a deadline the answers are already saved, so each page waits before it sends its hand-in, up to
// 20 seconds by the attempt's id, and thousands of hand-ins do not arrive in one second.
export function handInDelay(attemptId: string): number {
  return Number.parseInt(attemptId.slice(-4), 16) % 20_001;
}
