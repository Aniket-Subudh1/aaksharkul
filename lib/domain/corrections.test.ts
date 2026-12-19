import { describe, expect, it } from 'vitest';
import { withPenalty } from '@/lib/domain/proctoring';
import { correctionKinds, markWith, maxWithout, withCorrection, type Correction } from './corrections';
import { attemptTotal, autoGrade } from './grading';

// M20b §10.1, worked by hand.
const choice = { type: 'mcq' as const, maxMarks: 4, negativeMarks: 1, answer: { optionId: 'a' } };
const isB: Correction = { kind: 'answer', answer: { optionId: 'b' } };
const aOrB: Correction = { kind: 'answer', answer: { optionId: 'a' }, accept: ['b'] };
const full: Correction = { kind: 'full' };
const leftOut: Correction = { kind: 'leave_out' };

describe('markWith, a single choice worth 4, −1 when wrong, key A', () => {
  it.each([
    ['the answer is B', isB, 'a', 4, -1],
    ['the answer is B', isB, 'b', -1, 4],
    ['the answer is B', isB, null, 0, 0],
    ['A or B is right', aOrB, 'a', 4, 4],
    ['A or B is right', aOrB, 'b', -1, 4],
    ['A or B is right', aOrB, 'c', -1, -1],
    ['full marks', full, 'c', -1, 4],
    ['full marks', full, null, 0, 4],
    ['left out', leftOut, 'a', 4, 0],
  ])('%s, given %s: %d becomes %d', (_, correction, optionId, before, after) => {
    const given = optionId ? { optionId } : null;
    expect(autoGrade(choice, given)).toBe(before);
    expect(markWith(choice, correction, given, before)).toBe(after);
  });

  it('marks as before without a correction', () => {
    expect(markWith(choice, null, { optionId: 'a' }, null)).toBe(4);
    expect(markWith(choice, null, { optionId: 'c' }, null)).toBe(-1);
  });
});

describe('markWith, other kinds of question', () => {
  const number = { type: 'numeric' as const, maxMarks: 2, answer: { value: 9.8, tolerance: 0.1 } };
  const closer: Correction = { kind: 'answer', answer: { value: 9.81, tolerance: 0.05 } };
  it.each([
    [9.9, 2, 0],
    [9.85, 2, 2],
    [9.7, 2, 0],
  ])('a number worth 2, 9.8 ± 0.1 put right to 9.81 ± 0.05: given %d, %d becomes %d', (value, before, after) => {
    expect(autoGrade(number, { value })).toBe(before);
    expect(markWith(number, closer, { value }, before)).toBe(after);
  });

  const written = { type: 'text' as const, maxMarks: 5, answer: null };
  it('gives a written answer its full marks, and otherwise leaves what the teacher gave', () => {
    expect(markWith(written, full, null, 3)).toBe(5);
    expect(markWith(written, leftOut, null, 3)).toBe(0);
    expect(markWith(written, null, null, 3)).toBe(3);
    expect(markWith(written, null, null, null)).toBeNull();
  });

  it('takes new blanks and new pairs as the key', () => {
    const blank = { type: 'fill_blank' as const, maxMarks: 2, answer: null, blanks: [{ accepted: ['base'] }] };
    const given = { texts: ['Base case'] };
    expect(markWith(blank, null, given, null)).toBe(0);
    expect(markWith(blank, { kind: 'answer', blanks: [{ accepted: ['base', 'base case'] }] }, given, 0)).toBe(2);
    const match = { type: 'matching' as const, maxMarks: 2, answer: null, pairs: [{ id: 'l1', rightId: 'r1' }] };
    const chosen = { matches: [{ left: 'l1', right: 'r2' }] };
    expect(markWith(match, null, chosen, null)).toBe(0);
    expect(markWith(match, { kind: 'answer', pairs: [{ id: 'l1', rightId: 'r2' }] }, chosen, 0)).toBe(2);
  });

  it('changes nothing of the question but its key', () => {
    expect(withCorrection(choice, full)).toBe(choice);
    expect(withCorrection(choice, null)).toBe(choice);
    expect(withCorrection(choice, isB)).toEqual({ ...choice, answer: { optionId: 'b' }, accept: null });
  });
});

describe('totals after a correction on question 2, three questions of 4 marks', () => {
  const ids = ['q1', 'q2', 'q3'];
  const items = ids.map((id) => ({ id, maxMarks: 4 }));
  const total = (marks: number[], penalty = 0) =>
    withPenalty(attemptTotal(ids, Object.fromEntries(ids.map((id, i) => [id, { marks: marks[i] }]))), penalty);
  it.each([
    [[4, -1, 0], 0, 3, full, 8, 12],
    [[4, -1, 0], 0, 3, leftOut, 4, 8],
    [[-1, -1, 0], 0, 0, full, 3, 12],
    [[4, 4, 4], 2, 10, leftOut, 6, 8],
  ])('%j with a penalty of %d: %d of 12 becomes %d of %d', (marks, penalty, before, correction, after, max) => {
    expect(total(marks, penalty)).toBe(before);
    const item = { type: 'mcq' as const, maxMarks: 4, negativeMarks: 1, answer: { optionId: 'a' } };
    const marked = [marks[0], markWith(item, correction, null, marks[1]) ?? 0, marks[2]];
    expect(total(marked, penalty)).toBe(after);
    expect(maxWithout(items, new Set(correction.kind === 'leave_out' ? ['q2'] : []))).toBe(max);
  });
});

describe('correctionKinds', () => {
  it.each([
    ['mcq', false, ['answer', 'full', 'leave_out']],
    ['numeric', true, ['answer', 'full']],
    ['text', false, ['full', 'leave_out']],
    ['code', true, ['full']],
  ] as const)('%s, drawn %s', (type, drawn, kinds) => {
    expect(correctionKinds(type, drawn)).toEqual(kinds);
  });
});
