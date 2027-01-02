import { describe, expect, it } from 'vitest';
import { attemptTotal, autoGrade, type GivenAnswer, type GradableItem } from './grading';
import { countLate, lateRule, leaveLate, sameAnswer } from './late-answers';

const at = (time: string) => new Date(`2027-01-10T${time}:00+05:30`);

describe('whether late answers count by themselves', () => {
  it.each([
    ['ask', null, 'ask'],
    ['ask', '12:00', 'ask'],
    ['count', null, 'count'],
    ['count', '12:00', 'count'],
    ['count', '11:02', 'ask'],
    ['count', '11:07', 'ask'],
    ['count', '10:00', 'ask'],
  ] as const)('%s, right answers seen from %s: %s', (rule, from, then) => {
    expect(lateRule(rule, at('11:07'), from && at(from))).toBe(then);
  });
});

it('an answer is the same whatever the order of its fields', () => {
  expect(sameAnswer({ code: { language: 'c', source: 'x' } }, { code: { source: 'x', language: 'c' } })).toBe(true);
  expect(sameAnswer({ optionIds: ['a', 'b'] }, { optionIds: ['b', 'a'] })).toBe(false);
  expect(sameAnswer(null, undefined)).toBe(true);
});

type Score = { marks: number; by: string; comment?: string };
// Thirty questions of +4 and −1, the right answer always `a`; question 30 is a written one of 10 marks.
const question: GradableItem = { type: 'mcq', maxMarks: 4, negativeMarks: 1, answer: { optionId: 'a' } };
const written: GradableItem = { type: 'text', maxMarks: 10, answer: null };
const mark = (id: string, answer: GivenAnswer | null): Score | undefined => {
  const marks = autoGrade(id === 'w' ? written : question, answer);
  return marks === null ? undefined : { marks, by: 'auto' };
};
const ids = Array.from({ length: 30 }, (_, n) => `q${n + 1}`);
const right = { optionId: 'a' };
const wrong = { optionId: 'b' };
// Sixteen right (64), two wrong (−2, question 29 among them), the others left out: 62.
const answers: Record<string, GivenAnswer> = Object.fromEntries(ids.slice(0, 16).map((id) => [id, right]));
answers.q17 = wrong;
answers.q29 = wrong;
const scores = Object.fromEntries(ids.map((id) => [id, mark(id, answers[id] ?? null)])) as Record<string, Score>;
const totalOf = (kept: { scores: Record<string, Score> }, of = ids) => attemptTotal(of, kept.scores);

describe('counting late answers, and leaving them out', () => {
  const late = { answers: { q27: { answer: right }, q28: { answer: wrong }, q29: { answer: null } } };
  const kept = { answers, scores };

  it('takes 62 to 66 and back to 62, with every answer and mark as it was', () => {
    expect(totalOf(kept)).toBe(62);
    const counted = countLate(kept, late, mark);
    expect(totalOf(counted.kept)).toBe(66);
    expect(counted.kept.answers).not.toHaveProperty('q29');
    expect(counted.kept.scores).toMatchObject({ q27: { marks: 4 }, q28: { marks: -1 }, q29: { marks: 0 } });
    const left = leaveLate(counted.kept, counted.late);
    expect(left).toEqual({ kept, late });
  });

  it('gives the same twice, and after more came', () => {
    const once = countLate(kept, late, mark);
    expect(countLate(once.kept, once.late, mark)).toEqual(once);
    // Question 28 came again, now right, and 29 is no longer among them: +4, +4.
    const more = { ...once.late, answers: { q27: { answer: right }, q28: { answer: right } } };
    const again = countLate(once.kept, more, mark);
    expect(totalOf(again.kept)).toBe(70);
    expect(leaveLate(again.kept, again.late).kept).toEqual(kept);
  });

  it('leaves what was never counted as it is', () => {
    expect(leaveLate(kept, late)).toEqual({ kept, late });
  });

  const essay = (text: string) => ({ texts: [text] });
  const person: Score = { marks: 6, by: 'asha', comment: 'Half of it' };
  const withEssay = { answers: { ...answers, w: essay('Half') }, scores: { ...scores, w: person } };
  const lateEssay = { answers: { w: { answer: essay('All of it') } } };
  const all = [...ids, 'w'];

  it('lets a written answer wait for a person, and keeps both marks a person gave', () => {
    const counted = countLate(withEssay, lateEssay, mark);
    expect(totalOf(counted.kept, all)).toBeNull();
    const nine: Score = { marks: 9, by: 'asha' };
    const marked = { ...counted.kept, scores: { ...counted.kept.scores, w: nine } };
    const left = leaveLate(marked, counted.late);
    expect(left.kept).toEqual(withEssay);
    expect(totalOf(left.kept, all)).toBe(68);
    const back = countLate(left.kept, left.late, mark);
    expect(back.kept.scores.w).toEqual(nine);
    expect(totalOf(back.kept, all)).toBe(71);
  });

  it('does not give a newer late answer the marks of the one before it', () => {
    const counted = countLate(withEssay, lateEssay, mark);
    const marked = { ...counted.kept, scores: { ...counted.kept.scores, w: { marks: 9, by: 'asha' } } };
    const newer = { ...counted.late, answers: { w: { answer: essay('All of it, and more') } } };
    expect(totalOf(countLate(marked, newer, mark).kept, all)).toBeNull();
  });
});
