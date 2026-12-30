// M19 T7b (LRN-07, §10.5): the ID a student without an e-mail signs in with, and what a list shows to reach a person.

const ID = /^[A-Z0-9](?:[A-Z0-9/.-]{0,28}[A-Z0-9])?$/;

// Upper case, spaces removed; null unless 2–30 of A–Z 0–9 / . - with a letter or digit at both ends.
export function cleanLoginId(typed: string): string | null {
  const id = typed.toUpperCase().replace(/\s+/g, '');
  return id.length >= 2 && ID.test(id) ? id : null;
}

// Roll numbers are kept in capitals. Of two that would then be one, the other is still as it was typed: so whoever has a
// number just as it is written comes first.
export const eitherWay = (numbers: readonly string[]): string[] => [
  ...new Set(numbers.flatMap((one) => [one, one.toUpperCase()])),
];
export const holderOf = <T>(holders: ReadonlyMap<string, T>, written: string): T | undefined =>
  holders.get(written) ?? holders.get(written.toUpperCase());

// How many students get their IDs and PINs at once.
export const ID_LINES = 200;

// The ID the workspace's n-th student without one of their own gets: S001 … S999, then S1000.
export function loginIdAt(n: number): string {
  return `S${String(n).padStart(3, '0')}`;
}

// A list shows a person's e-mail, or for a student without one the ID they sign in with.
export function contactOf(person: { email?: string | null; loginId?: string | null }): string {
  return person.email ?? (person.loginId ? `ID ${person.loginId}` : '');
}

// M24 (UNI-06): an APAAR id where someone may not see all of it, and in the activity log.
export function maskApaar(id: string): string {
  return `•••• •••• ${id.slice(-4)}`;
}
