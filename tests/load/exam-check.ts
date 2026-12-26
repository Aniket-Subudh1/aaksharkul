import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { z } from 'zod';
import { db } from '@/lib/db';
import { Assessment } from '@/lib/models/assessment';
import { Submission } from '@/lib/models/submission';
import { withWorkspace } from '@/lib/tenancy';
import { answersOf } from './exam-answers.js';

// M20c T8: after exam-start.js, whether every answer its students were told was saved is in the database, once, and
// marked. Fails when one attempt is missing, late or different.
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
const tally = { asked: all.length, same: 0, answersDiffer: 0, marksDiffer: 0, missing: 0, twice: 0, late: 0 };
// Handed in by their deadline, not by the student.
let byDeadline = 0;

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
      const expected = answersOf(at + n, Number(values.saves));
      const answers = Object.entries(attempt.answers ?? {});
      const same =
        answers.length === expected.size &&
        [...expected].every(([question, option]) => {
          const { id: itemId, options } = questions[question];
          return String(attempt.answers?.[itemId]?.optionId) === options[option];
        });
      if (!same) return tally.answersDiffer++;
      // Four marks for a right answer, one off for a wrong one.
      const marks = [...expected.values()].reduce((sum, option) => sum + (option === 0 ? 4 : -1), 0);
      if (attempt.total !== Math.max(0, marks)) return tally.marksDiffer++;
      tally.same++;
    });
  }
  const test = await Assessment.findById(assessmentId, { 'pack.settledAt': 1 }).lean();
  console.log(JSON.stringify({ ...tally, byDeadline, settledAt: test?.pack?.settledAt ?? null }));
});
await mongoose.disconnect();
process.exitCode = tally.same === tally.asked && tally.twice + tally.late === 0 ? 0 : 1;
