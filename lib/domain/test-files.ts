// M04b (TP-12): the pure parts of the files made from a test's results.

// A certificate's verification code (/v/<code>): 10 characters from 32 that cannot be misread (no I, O, 0 or 1), in
// two groups of five — 50 bits, too many to guess. Each random byte's low 5 bits pick one, so each is equally likely.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function codeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 10) throw new Error('A certificate code takes 10 random bytes.');
  const chars = Array.from(bytes.subarray(0, 10), (byte) => CODE_CHARS.charAt(byte & 31)).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

// M27 (RES-05): a PDF prints Latin letters in the fonts every reader has built in, which hold Windows-1252 only, and
// nine Indian scripts in fonts of our own. In the order of their blocks in Unicode, 128 places each from U+0900.
const INDIAN = [
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
] as const;
export type Script = 'Latin' | (typeof INDIAN)[number];
export type ScriptRun = { script: Script; text: string };

// Symbols the LMS writes itself that Windows-1252 lacks.
const SPELLED = new Map([
  ['→', '->'],
  ['←', '<-'],
  ['−', '-'],
  ['≤', '<='],
  ['≥', '>='],
  ['≠', '!='],
  ['\u00a0', ' '],
  ['\t', ' '],
]);
const WINDOWS_1252 = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
// In the font of every Indian script: the two full stops and the rupee sign.
const SHARED = new Set('।॥₹');
const JOINERS = new Set('\u200c\u200d');

function printed(char: string, before: Script): ScriptRun {
  const code = char.codePointAt(0) ?? 0;
  if (SHARED.has(char)) return { script: before === 'Latin' ? 'Devanagari' : before, text: char };
  if (code >= 0x900 && code < 0x900 + 128 * INDIAN.length) return { script: INDIAN[(code - 0x900) >> 7], text: char };
  if (char === ' ' || char === '\n') return { script: before, text: char };
  if (JOINERS.has(char)) return { script: before, text: before === 'Latin' ? '' : char };
  const spelled = SPELLED.get(char);
  if (spelled !== undefined) return { script: 'Latin', text: spelled };
  if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return { script: 'Latin', text: '' };
  return { script: 'Latin', text: code < 0x100 || WINDOWS_1252.has(char) ? char : '?' };
}

// A text cut where its font changes. Control characters are dropped, and a letter that none of the fonts holds
// becomes "?".
export function scriptRuns(text: string): ScriptRun[] {
  const runs: ScriptRun[] = [];
  for (const char of text.normalize('NFC')) {
    const last = runs.at(-1);
    const next = printed(char, last?.script ?? 'Latin');
    if (next.text === '') continue;
    if (last?.script === next.script) last.text += next.text;
    else runs.push(next);
  }
  return runs;
}

// A certificate goes to a counted attempt at or above the test's threshold; a test without one gives none.
export function earnsCertificate(pct: number, fromPct: number | null): boolean {
  return fromPct !== null && pct >= fromPct;
}
