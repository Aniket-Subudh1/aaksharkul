import { OUTCOME_LIMITS, type OutcomeKind } from '@/lib/schemas/outcomes';

type Coded = { code: string; kind: OutcomeKind };
export type OutcomeColumn = { code: string; name: string; statement: string };

const placeOf = (code: string) => Number(/\d+$/.exec(code)?.[0] ?? 0);

// PO1 … PO15, then PSO1 … PSO5.
export const byOutcomeCode = (a: string, b: string) =>
  Number(a.startsWith('PSO')) - Number(b.startsWith('PSO')) || placeOf(a) - placeOf(b);

const lastPlace = (outcomes: readonly Coded[], kind: OutcomeKind) =>
  Math.max(0, ...outcomes.filter((one) => one.kind === kind).map((one) => placeOf(one.code)));

// The code the next outcome of a kind gets; null once a programme has all it may.
export function nextCode(outcomes: readonly Coded[], kind: OutcomeKind): string | null {
  const place = lastPlace(outcomes, kind) + 1;
  return place > OUTCOME_LIMITS[kind] ? null : `${kind.toUpperCase()}${place}`;
}

// Only the last of its kind goes, so that no other outcome takes a code some course’s map means something else by.
export const removable = (outcomes: readonly Coded[], code: string) =>
  outcomes.some((one) => one.code === code && placeOf(code) === lastPlace(outcomes, one.kind));

// The columns of a course’s map: the outcomes its programmes have, in the words that come first for a code, and what the
// map links to that none of them has, without words.
export function outcomeColumns(known: readonly OutcomeColumn[], mapped: readonly string[]): OutcomeColumn[] {
  const columns = new Map<string, OutcomeColumn>();
  for (const { code, name, statement } of known) {
    if (!columns.has(code)) columns.set(code, { code, name, statement });
  }
  for (const code of mapped) if (!columns.has(code)) columns.set(code, { code, name: '', statement: '' });
  return [...columns.values()].sort((a, b) => byOutcomeCode(a.code, b.code));
}
