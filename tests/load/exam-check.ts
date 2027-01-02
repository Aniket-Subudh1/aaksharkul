import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { z } from 'zod';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { withWorkspace } from '@/lib/tenancy';
import { answersOf, AWAY, isAway } from './exam-answers.js';

// M20c T8: after exam-start.js, whether every answer its students were told was saved is in the database, once, and
// marked, and whether those who came back after their time have their last answers beside them, waiting for the teacher
// (M27). Fails when one attempt is missing, late or different.
const { values } = parseArgs({ options: { students: { type: 'string' }, saves: { type: 'string', default: '60' } } });
const Exam = z.object({
  workspaceId: z.string(),
  assessmentId: z.string(),
  questions: z.array(z.object({ id: z.string(), options: z.array(z.string()) })),
  students: z.array(z.object({ id: z.string() })),
});
const { workspaceId, assessmentId, questions, students } = Exam.parse(
  JSON.parse(readFileSync('tests/load/.exam.json', 'utf8')),
);
const all = students.slice(0, Number(values.students ?? students.length));
const tally = {
  asked: all.length,
  same: 0,
  answersDiffer: 0,
  lateDiffer: 0,
  marksDiffer: 0,
  missing: 0,
  twice: 0,
  late: 0,
};
// Handed in by their deadline, not by the student.
let byDeadline = 0;
let cameLate = 0;

type Stored = Record<string, { optionId?: unknown } | null | undefined>;
const holds = (answers: Stored, expected: Map<number, number>) =>
  Object.keys(answers).length === expected.size &&
  [...expected].every(([question, option]) => {
    const { id, options } = questions[question];
    return String(answers[id]?.optionId) === options[option];
  });

await db();
await withWorkspace(workspaceId, async () => {
  for (let at = 0; at < all.length; at += 500) {
    const some = all.slice(at, at + 500);
    const attempts = await Submission.find({ assessmentId, studentId: { $in: some.map(({ id }) => id) } }).lean();
    some.forEach(({ id }, n) => {
      const mine = attempts.filter((attempt) => String(attempt.studentId) === id);
      const [attempt] = mine;
      if (!attempt || attempt.status === 'in_progress') return tally.missing++;
      if (mine.length > 1) tally.twice++;
      if (attempt.late) tally.late++;
      if (attempt.autoSubmitted) byDeadline++;
      const saves = Number(values.saves);
      const heard = isAway(at + n) ? saves - AWAY : saves;
      const expected = answersOf(at + n, heard);
      if (!holds(attempt.answers ?? {}, expected)) return tally.answersDiffer++;
      const late = Object.entries(attempt.lateAnswers?.answers ?? {}).map(([id, { answer }]) => [id, answer] as const);
      if (late.length > 0 && attempt.lateAnswers?.open) cameLate++;
      if (!holds(Object.fromEntries(late), answersOf(at + n, saves, heard))) return tally.lateDiffer++;
      // Four marks for a right answer, one off for a wrong one.
      const marks = [...expected.values()].reduce((sum, option) => sum + (option === 0 ? 4 : -1), 0);
      if (attempt.total !== Math.max(0, marks)) return tally.marksDiffer++;
      tally.same++;
    });
  }
  const test = await Assessment.findById(assessmentId, { 'pack.settledAt': 1 }).lean();
  console.log(JSON.stringify({ ...tally, byDeadline, cameLate, settledAt: test?.pack?.settledAt ?? null }));
});
await mongoose.disconnect();
process.exitCode = tally.same === tally.asked && tally.twice + tally.late === 0 ? 0 : 1;
