import { roundHalfUp } from '@/lib/domain/round';
import type { RunStatus } from '@/lib/schemas/assessment';

// The runner only runs code; we compare. Line endings become \n, each line loses its trailing spaces and the
// output its trailing newlines; spaces inside a line count.
export const normalizeOutput = (text: string) =>
  text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');

export const outputsMatch = (stdout: string, expected: string) => normalizeOutput(stdout) === normalizeOutput(expected);

// M20d: the rows of a SQL answer, one a line. Where the question says the order matters they are compared line by
// line, as any output is; where it does not, the same rows must be there the same number of times, in any order.
export function rowsMatch(stdout: string, expected: string, ordered: boolean): boolean {
  if (ordered) return outputsMatch(stdout, expected);
  const rows = (text: string) => normalizeOutput(text).split('\n').sort();
  const got = rows(stdout);
  const wanted = rows(expected);
  return got.length === wanted.length && got.every((row, i) => row === wanted[i]);
}

// A test passes when the runner accepted the run and the output matches; a run it accepted with another output is a
// wrong answer; otherwise what the runner said. `rows` is given for a SQL answer, with whether their order matters.
export function testStatus(run: RunStatus, stdout: string, expected: string, rows?: { ordered: boolean }): RunStatus {
  if (run !== 'accepted') return run;
  const same = rows ? rowsMatch(stdout, expected, rows.ordered) : outputsMatch(stdout, expected);
  return same ? 'accepted' : 'wrong_answer';
}

// The question's marks in proportion to the weight of the tests passed.
export function codeItemMarks(maxMarks: number, tests: readonly { weight: number; passed: boolean }[]): number {
  const total = tests.reduce((sum, test) => sum + test.weight, 0);
  if (total === 0) return 0;
  const passed = tests.reduce((sum, test) => sum + (test.passed ? test.weight : 0), 0);
  return roundHalfUp((maxMarks * passed) / total, 2);
}
