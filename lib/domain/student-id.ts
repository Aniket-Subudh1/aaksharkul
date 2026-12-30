// M19 T7b (LRN-07, §10.5): the ID a student without an e-mail signs in with, and what a list shows to reach a person.

const ID = /^[A-Z0-9](?:[A-Z0-9/.-]{0,28}[A-Z0-9])?$/;

// Upper case, spaces removed; null unless 2–30 of A–Z 0–9 / . - with a letter or digit at both ends.
export function cleanLoginId(typed: string): string | null {
  const id = typed.toUpperCase().replace(/\s+/g, '');
  return id.length >= 2 && ID.test(id) ? id : null;
}

// J2 step 5: what a teacher types or pastes for students without an e-mail, one a line: a name, or their own ID, a comma
// (a tab, from a spreadsheet) and the name. The first line that is wrong is named. An ID of their own has a digit, which
// keeps "Kumar, Ravi" from becoming the ID KUMAR.
export const ID_LINES = 200;
export type IdLine = { name: string; ownId?: string };

export function parseIdLines(text: string): { rows: IdLine[] } | { error: string } {
  const lines = text.split(/\r?\n/).flatMap((line, i) => (line.trim() ? [{ at: i + 1, line }] : []));
  if (lines.length === 0) return { error: 'Type at least one name.' };
  if (lines.length > ID_LINES) return { error: `Add up to ${ID_LINES} at a time.` };
  const seen = new Map<string, number>();
  const rows: IdLine[] = [];
  for (const { at, line } of lines) {
    const cut = line.search(/[,\t]/);
    const typed = cut < 0 ? '' : line.slice(0, cut).trim();
    const name = line
      .slice(cut + 1)
      .trim()
      .replace(/\s+/g, ' ');
    if (!name) return { error: `Line ${at}: there is no name.` };
    if (name.length > 120) return { error: `Line ${at}: the name is longer than 120 characters.` };
    if (!typed) {
      rows.push({ name });
      continue;
    }
    if (!/\d/.test(typed)) return { error: `Line ${at}: put the ID first, then the name: 21CS045, Ravi Kumar.` };
    const ownId = cleanLoginId(typed);
    if (!ownId) return { error: `Line ${at}: '${typed}' cannot be an ID. Use 2 to 30 letters, digits, / . or -.` };
    const before = seen.get(ownId);
    if (before !== undefined) return { error: `Line ${at}: ${ownId} is on line ${before} too.` };
    seen.set(ownId, at);
    rows.push({ name, ownId });
  }
  return { rows };
}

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
