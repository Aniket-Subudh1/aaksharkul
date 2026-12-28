import { Email } from '@/lib/schemas/auth';

// M20 (SMP-05): the people someone types, pastes or keeps in a spreadsheet, as e-mail addresses and IDs.

// "Patel, Riya" <riya@example.com>, from an e-mail's To line: only the address is wanted.
const QUOTED = /"[^"]*"/g;
const NAMED = /[^,;\n\t<>]*<([^<>\s]+@[^<>\s]*)>/g;
const clean = (word: string) => word.replace(/^[<("'[]+|[>)"'\].]+$/g, '');

// Splits what was pasted at commas, semicolons, tabs and new lines, and beside an address at spaces, where words without
// a digit are a name and are left out. An address in small letters, an ID in capitals, each once and in the order given.
export function splitPeople(text: string): string[] {
  const parts = text
    .replace(QUOTED, ' ')
    .replace(NAMED, ' $1\n')
    .split(/[\n\r\t,;]+/)
    .flatMap((part) =>
      part.includes('@') ? part.split(/\s+/).filter((word) => /[@\d]/.test(word)) : [part.replace(/\s+/g, '')],
    )
    .map(clean)
    .filter(Boolean)
    .map((one) => (one.includes('@') ? one.toLowerCase() : one.toUpperCase()));
  return [...new Set(parts)];
}

export const isAddress = (value: string) => Email.safeParse(value).success;

export const NOT_AN_ADDRESS = 'Not a full e-mail address. Remove it, or add it again written in full.';

// `lines`: one for each row of the spreadsheet, empty where it holds nobody, for a list whose rows are named later.
export type SheetPeople = { people: string[]; problems: string[]; lines: string[] };

const HEADING = /^\s*(e-?mail|id\b|roll)/i;
const text = (cell: unknown) => (cell === null || cell === undefined ? '' : String(cell).trim());

// The people of a sheet, one a row: the column headed E-mail (or ID, or Roll number), or without a heading the first
// column that holds an address. Rows are numbered as the spreadsheet numbers them. A repeated person counts once.
export function readPeopleSheet(rows: readonly (readonly unknown[])[], most: number): SheetPeople {
  const first = rows.findIndex((row) => row.some((cell) => text(cell)));
  const none = (problem: string) => ({ people: [], problems: [problem], lines: [] });
  if (first < 0) return none('The file is empty.');
  const headed = rows[first].findIndex((cell) => HEADING.test(text(cell)) && !text(cell).includes('@'));
  const holds = rows.map((row) => row.findIndex((cell) => text(cell).includes('@'))).find((at) => at >= 0);
  const column = headed >= 0 ? headed : (holds ?? 0);
  const from = headed >= 0 ? first + 1 : first;
  const last = rows.findLastIndex((row) => row.some((cell) => text(cell)));
  if (last < from) return none('The file has no rows under its heading.');
  if (last - from + 1 > most) {
    return none(`The file has more than ${most.toLocaleString('en-IN')} rows. Split it in two.`);
  }
  const people = new Set<string>();
  const problems: string[] = [];
  const lines = Array.from({ length: last + 1 }, () => '');
  for (let at = from; at <= last; at += 1) {
    const typed = text(rows[at][column]);
    if (!typed) {
      problems.push(
        rows[at].some((cell) => text(cell)) ? `Row ${at + 1} has no e-mail address.` : `Row ${at + 1} is empty.`,
      );
      continue;
    }
    const [one, ...more] = splitPeople(typed);
    if (more.length > 0) problems.push(`Row ${at + 1} has more than one person. Give each a row.`);
    else if (one.includes('@') && !isAddress(one))
      problems.push(`Row ${at + 1}: “${typed}” is not a full e-mail address.`);
    else {
      people.add(one);
      lines[at] = one;
    }
  }
  return { people: [...people], problems, lines };
}
