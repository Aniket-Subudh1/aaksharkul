// What the rows of a list fill in by themselves, and how they read a list pasted into them (components/rows-input.tsx).

export type Values = Record<string, string>;
// `typed`: what a person put in; `taken`: what the row took over by itself when it was begun, kept from then on.
export type Row = { key: number; typed: Values; taken: Values };
// What a box fills in by itself and what it may hold (`RowBox` of the list says what each of these is).
export type RowRule = {
  key: string;
  kind?: string;
  options?: readonly { value: string; label: string; detail?: unknown }[];
  none?: string;
  max?: number;
  once?: boolean;
  start?: string;
  follows?: 'same' | 'next';
  letters?: string;
  from?: { box: string; as: (value: string) => string };
};

export const placeOf = (box: { key: string }, row: Row) => `${box.key}_${row.key}`;

const isEmpty = (values: Values) => Object.values(values).every((value) => value.trim() === '');
export const isBlank = (row: Row) => isEmpty(row.typed);

// What every row shows. A row nobody has begun shows only what it starts with.
export function valuesOf(rows: readonly Row[], boxes: readonly RowRule[]): Values[] {
  const all: Values[] = [];
  const codes = new Set<string>();
  for (const { typed, taken } of rows) {
    const above = all.at(-1);
    const values: Values = {};
    for (const { key, start = '', follows, once } of boxes) {
      // What is one record's alone starts one row, not each of them.
      const first = once && above ? '' : start;
      values[key] = typed[key] ?? taken[key] ?? ((follows === 'same' && above?.[key]) || first);
    }
    for (const { key, letters, from, max = 20 } of boxes) {
      const written = typed[key] !== undefined;
      if (from && !written && values[from.box]) values[key] = from.as(values[from.box]) || values[key];
      if (!letters) continue;
      if (!written) {
        const code = lettersOf(values[letters], max);
        // Two names may shorten to the same code, which only a person can tell apart.
        values[key] = codes.has(`${key} ${code}`) ? '' : code;
      }
      codes.add(`${key} ${values[key].toUpperCase()}`);
    }
    all.push(values);
  }
  return all;
}

// A row with something new typed in it. At the moment it is begun it takes over what it follows from the row above; one
// that is emptied again lets go of it, so that its number is free for another row.
export function filledIn(row: Row, above: readonly Row[], typed: Values, boxes: readonly RowRule[]): Row {
  const now = { ...row.typed, ...typed };
  if (isEmpty(now)) return { ...row, typed: now, taken: {} };
  if (!isBlank(row)) return { ...row, typed: now };
  const all = valuesOf([...above, row], boxes);
  const [before, own] = [all.at(-2), all[all.length - 1]];
  const taken = boxes
    .filter((box) => !box.letters && !box.from)
    .map(({ key, follows }) => [key, follows === 'next' ? nextInLine(before?.[key] ?? '') : own[key]]);
  return { ...row, typed, taken: Object.fromEntries(taken) };
}

// The boxes, by their place, that hold what a row above holds already, where it is one record's alone. A row that sends
// nothing repeats nothing.
export function repeatsOf(rows: readonly Row[], shown: readonly Values[], boxes: readonly RowRule[]): Set<string> {
  const repeats = new Set<string>();
  for (const box of boxes) {
    if (!box.once) continue;
    const above = new Set<string>();
    for (const [at, row] of rows.entries()) {
      const value = shown[at][box.key].trim().toLowerCase();
      if (!value || isBlank(row)) continue;
      if (above.has(value)) repeats.add(placeOf(box, row));
      above.add(value);
    }
  }
  return repeats;
}

// What a pasted value is in this box: one of its options by its label, by a part of it ("CSE" of "CSE · Computer
// Science") or by its line of explanation, or a day as one is written. A name that is none of the options stays as it is, for its row to say so.
function readValue({ kind, options, none }: RowRule, text: string): string {
  if (options) {
    const said = text.toLowerCase();
    if (none?.toLowerCase() === said) return '';
    const found = options.find(({ label, detail }) =>
      [label, ...label.split(' · '), detail].some((part) => typeof part === 'string' && part.toLowerCase() === said),
    );
    return found?.value ?? text;
  }
  return kind === 'date' ? (readDate(text) ?? '') : text;
}

// What a pasted line puts into these boxes. An empty cell empties its box: the list says that there is nothing. A box
// that follows the row above, or another box, goes on doing so.
export function readLine(line: readonly string[], boxes: readonly RowRule[]): Values {
  const values: Values = {};
  for (const [i, text] of line.slice(0, boxes.length).entries()) {
    const { key, follows, letters, from } = boxes[i];
    if (text || !(follows === 'same' || letters || from)) values[key] = readValue(boxes[i], text);
  }
  return values;
}

// A list as a spreadsheet or a table copies it: a record a line, its values between tabs. An empty line between two
// others keeps its place, or what stands below it would move up a row. A cell with line breaks in it comes in quote
// marks, and is one value.
export function linesOf(text: string): string[][] {
  const lines = text
    .replace(/(^|[\t\r\n])"((?:[^"]|"")*)"(?=[\t\r\n]|$)/g, (cell: string, before: string, inside: string) =>
      /[\r\n]/.test(inside) ? before + inside.replace(/\s*[\r\n]+\s*/g, ' ').replaceAll('""', '"') : cell,
    )
    .split(/\r\n?|\n/);
  return lines
    .slice(0, lines.findLastIndex((line) => line.trim() !== '') + 1)
    .map((line) => line.split('\t').map((value) => value.trim()));
}

// A day as India writes it (15-07-2026, 15/07/2026) or as computers do, as YYYY-MM-DD; null for anything else.
export function readDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const own = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text);
  if (!iso && !own) return null;
  const [year, month, day] = (iso ? iso.slice(1) : (own ?? []).slice(1).toReversed()).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

// A short code for a name: the first letters of its words, "Computer Science and Engineering" as CSE. A word in capitals
// stays whole ("MBA Finance" is MBAF), and a name of one word gives its first three letters. A name in another script
// gives none.
const SMALL = new Set(['and', 'of', 'the', 'in', 'for', 'with']);
export function lettersOf(name: string, most: number): string {
  const words = (name.match(/[A-Za-z0-9]+/g) ?? []).filter((word) => !SMALL.has(word.toLowerCase()));
  const short = words.map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word[0]));
  return (words.length === 1 ? words[0].slice(0, 3) : short.join('')).toUpperCase().slice(0, most);
}

// The number after this one, for a list numbered in order: 26CSE009 gives 26CSE010. One that ends in no number gives none.
export function nextInLine(code: string): string {
  const [, head = '', number = ''] = /^(.*?)(\d+)$/.exec(code.trim()) ?? [];
  return number && head + String(BigInt(number) + BigInt(1)).padStart(number.length, '0');
}
