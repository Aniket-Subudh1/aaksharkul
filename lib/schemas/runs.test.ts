import { describe, expect, it } from 'vitest';
import { AddStudentList, RUN_INVITE } from './runs';

const offeringId = '64b000000000000000000001';
const read = (people: string) => AddStudentList.safeParse({ offeringId, people });
const refusal = (people: string) => read(people).error?.issues[0]?.message;

describe('AddStudentList (M23, INS-03)', () => {
  it('numbers the rows as the spreadsheet does, empty ones counted and passed over', () => {
    expect(read('\nAsha@Example.com\n\n  jee27-014 \r\nravi@example.com\n').data?.people).toEqual([
      { row: 2, person: 'asha@example.com' },
      { row: 4, person: 'JEE27-014' },
      { row: 5, person: 'ravi@example.com' },
    ]);
  });

  it('takes a repeated person once, at their first row', () => {
    expect(read('asha@example.com\nab1\nASHA@example.com\nAB1').data?.people).toEqual([
      { row: 1, person: 'asha@example.com' },
      { row: 2, person: 'AB1' },
    ]);
  });

  it('names the first row that is no address, and refuses an empty list', () => {
    expect(refusal('asha@example.com\n\nravi@gmail\nmeera@')).toBe('Row 3: “ravi@gmail” is not a full e-mail address.');
    expect(refusal('X'.repeat(255))).toMatch(/^Row 1: /);
    expect(refusal('\n \n')).toBe('Add at least one e-mail address.');
  });

  it('takes 10,000 people and no more', () => {
    const list = (n: number) => Array.from({ length: n }, (_, i) => `s${i}@example.com`).join('\n');
    expect(read(list(RUN_INVITE.rows)).data?.people).toHaveLength(10_000);
    expect(refusal(list(RUN_INVITE.rows + 1))).toBe('A list has at most 10,000 people. Split it in two.');
  });
});
